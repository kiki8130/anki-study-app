import type { User } from '@supabase/supabase-js';
import { db, getAppSettings } from '../db/database';
import type {
  AppSettings,
  Card,
  Deck,
  MediaAsset,
  Note,
  Revlog,
} from '../types/models';
import { getSupabase, isSupabaseConfigured } from './supabaseClient';
import { mergeAppendOnly, mergeByUpdatedAt } from './syncMerge';

/**
 * Supabase 同期サービス（ローカル優先）。
 *
 * - ログインしなくてもアプリは今まで通り IndexedDB のみで動作する。
 * - Google ログインすると、デッキ/ノート/カード/学習履歴/メディア/設定を
 *   Supabase と同期する。マージは syncMerge.ts の規則に従う。
 * - メディアのバイナリは Storage バケット 'media' の
 *   `<user_id>/<media_id>` に保存し、メタデータはテーブルで同期する。
 */

export type SyncStatus =
  | 'not-configured'
  | 'signed-out'
  | 'idle'
  | 'syncing'
  | 'blocked-account-switch'
  | 'error';

export interface SyncState {
  configured: boolean;
  user: User | null;
  status: SyncStatus;
  lastSyncedAt: number | null;
  errorMessage: string | null;
  /** 進行中・直近の同期の状況説明（画面に常時表示する） */
  statusMessage: string | null;
}

/** syncNow の結果。手動同期では必ずこの message を画面に出す。 */
export interface SyncResult {
  ok: boolean;
  message: string;
}

const LAST_USER_KEY = 'recallflow:lastSyncUserId';
const LAST_SYNC_KEY = 'recallflow:lastSyncedAt';
const MEDIA_BUCKET = 'media';
const PAGE_SIZE = 1000;
/** upsert 1回あたりの件数。大きいデッキでも進捗が見え、1リクエストが重くなりすぎない大きさ。 */
const PUSH_BATCH = 200;
/** 認証確認（getSession）の上限。トークン更新やロック競合で止まっても画面を固めない。 */
const AUTH_TIMEOUT_MS = 15_000;
/**
 * 「進捗が止まってから」の上限時間（無進捗ウォッチドッグ）。
 * 大きいデッキの初回同期は数分かかることがあるため、全体の上限ではなく
 * 進捗表示が更新されないまま止まった場合だけ失敗として知らせる。
 */
export const SYNC_INACTIVITY_TIMEOUT_MS = 75_000;
/** @deprecated 旧名。意味は無進捗タイムアウト。 */
export const SYNC_TIMEOUT_MS = SYNC_INACTIVITY_TIMEOUT_MS;

type ReportProgress = (label: string) => void;

/** 応答が返らない Promise を一定時間で失敗にする（裏の処理は世代チェックで捨てる）。 */
export function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_resolve, reject) => {
      setTimeout(() => reject(new Error(message)), ms);
    }),
  ]);
}

let state: SyncState = {
  configured: isSupabaseConfigured,
  user: null,
  status: isSupabaseConfigured ? 'signed-out' : 'not-configured',
  lastSyncedAt: readNumber(LAST_SYNC_KEY),
  errorMessage: null,
  statusMessage: null,
};

const listeners = new Set<(s: SyncState) => void>();

function readNumber(key: string): number | null {
  try {
    const v = localStorage.getItem(key);
    return v ? Number(v) || null : null;
  } catch {
    return null;
  }
}

function setState(patch: Partial<SyncState>) {
  state = { ...state, ...patch };
  for (const fn of listeners) fn(state);
}

export function getSyncState(): SyncState {
  return state;
}

export function subscribeSyncState(fn: (s: SyncState) => void): () => void {
  listeners.add(fn);
  fn(state);
  return () => listeners.delete(fn);
}

let initialized = false;
let syncInFlight: Promise<SyncResult> | null = null;
let syncGeneration = 0;
let applyingRemote = false;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;

async function mapConcurrent<T, R>(
  items: T[],
  limit: number,
  mapper: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const worker = async () => {
    while (true) {
      const index = nextIndex++;
      if (index >= items.length) return;
      results[index] = await mapper(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** アプリ起動時に一度だけ呼ぶ。セッション復元と自動同期の仕掛けを行う。 */
export function initSync() {
  if (initialized) return;
  initialized = true;
  const supabase = getSupabase();
  if (!supabase) return;

  supabase.auth.onAuthStateChange((event, session) => {
    const user = session?.user ?? null;
    // TOKEN_REFRESHED 等で同期中・エラー表示を上書きしない。
    // （上書きすると「同期中」が消え、止まった同期に手動ボタンが
    //   相乗りして無反応に見える原因になる）
    if (event === 'SIGNED_OUT' || !user) {
      setState({ user: null, status: 'signed-out', errorMessage: null, statusMessage: null });
      return;
    }
    if (state.status !== 'syncing' && state.status !== 'error') {
      setState({ user, status: 'idle' });
    } else {
      setState({ user });
    }
    if (event === 'SIGNED_IN' || event === 'INITIAL_SESSION') {
      // 認証コールバックの中から直接 Supabase を呼ぶとロック競合で
      // 止まることがあるため、コールバックの外に逃がしてから同期する。
      setTimeout(() => void syncNow(), 0);
    }
  });

  // ローカルの変更を検知して、ログイン中なら少し待ってから自動同期する。
  const schedule = () => {
    if (!state.user || applyingRemote) return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => void syncNow(), 3000);
  };
  for (const table of [db.decks, db.notes, db.cards, db.revlogs, db.media, db.settings]) {
    table.hook('creating', schedule);
    table.hook('updating', schedule);
    table.hook('deleting', schedule);
  }
}

export async function signInWithGoogle(): Promise<void> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('クラウド同期は未設定です。');
  const redirectTo = `${window.location.origin}${import.meta.env.BASE_URL}`;
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo },
  });
  if (error) throw error;
}

export async function signOut(): Promise<void> {
  const supabase = getSupabase();
  if (!supabase) return;
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
  setState({ user: null, status: 'signed-out', errorMessage: null, statusMessage: null });
}

interface RemoteRow<T> {
  id: string;
  data: T;
  updated_at: number;
}

async function pullAll<T>(table: string, label: string, report: ReportProgress): Promise<T[]> {
  const supabase = getSupabase();
  if (!supabase) return [];
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    report(`${label}を取得中${rows.length > 0 ? `（${rows.length}件取得済み）` : ''}`);
    const { data, error } = await supabase
      .from(table)
      .select('id, data, updated_at')
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(`${label}の取得に失敗: ${error.message}`);
    const page = (data ?? []) as RemoteRow<T>[];
    rows.push(...page.map((r) => r.data));
    if (page.length < PAGE_SIZE) break;
  }
  return rows;
}

async function pushAll<T extends { id: string }>(
  table: string,
  userId: string,
  records: T[],
  getUpdatedAt: (r: T) => number,
  label: string,
  report: ReportProgress,
): Promise<void> {
  const supabase = getSupabase();
  if (!supabase || records.length === 0) return;
  for (let i = 0; i < records.length; i += PUSH_BATCH) {
    report(`${label}を送信中（${i}/${records.length}件）`);
    const batch = records.slice(i, i + PUSH_BATCH).map((r) => ({
      user_id: userId,
      id: r.id,
      data: r,
      updated_at: getUpdatedAt(r),
    }));
    const { error } = await supabase
      .from(table)
      .upsert(batch, { onConflict: 'user_id,id' });
    if (error) throw new Error(`${label}の送信に失敗: ${error.message}`);
  }
  report(`${label}を送信中（${records.length}/${records.length}件）`);
}

type MediaMeta = Omit<MediaAsset, 'blob'> & { updatedAt: number };

interface SyncCounts {
  pushed: number;
  pulled: number;
  /** メディアなど、個別に失敗してスキップした件数 */
  failed: number;
}

async function syncMedia(userId: string, report: ReportProgress): Promise<SyncCounts> {
  const supabase = getSupabase();
  if (!supabase) return { pushed: 0, pulled: 0, failed: 0 };
  report('メディアを確認中');
  const [localAssets, remoteMetas] = await Promise.all([
    db.media.toArray(),
    pullAll<MediaMeta>('recallflow_media', 'メディア情報', report),
  ]);
  const localById = new Map(localAssets.map((a) => [a.id, a]));
  const localMetas: MediaMeta[] = localAssets.map(({ blob: _blob, ...rest }) => ({
    ...rest,
    updatedAt: rest.createdAt,
  }));
  const { toApplyLocally, toPush } = mergeByUpdatedAt(
    localMetas,
    remoteMetas,
    (m) => m.updatedAt ?? m.createdAt,
  );

  // 個別のメディア失敗で同期全体を止めない（件数を数えて最後に知らせる）。
  let pulled = 0;
  let failed = 0;
  let completedDownloads = 0;
  const downloaded = await mapConcurrent(toApplyLocally, 6, async (meta) => {
    try {
      const { data, error } = await supabase.storage
        .from(MEDIA_BUCKET)
        .download(`${userId}/${meta.id}`);
      completedDownloads += 1;
      report(`メディアをダウンロード中（${completedDownloads}/${toApplyLocally.length}件）`);
      if (error || !data) {
        failed += 1;
        return null;
      }
      return {
        id: meta.id,
        filename: meta.filename,
        mimeType: meta.mimeType,
        blob: data,
        size: meta.size,
        createdAt: meta.createdAt,
      } satisfies MediaAsset;
    } catch {
      completedDownloads += 1;
      failed += 1;
      report(`メディアをダウンロード中（${completedDownloads}/${toApplyLocally.length}件）`);
      return null;
    }
  });
  const mediaToPut = downloaded.filter((asset): asset is MediaAsset => asset !== null);
  if (mediaToPut.length > 0) {
    applyingRemote = true;
    try {
      for (let i = 0; i < mediaToPut.length; i += 100) {
        await db.media.bulkPut(mediaToPut.slice(i, i + 100));
      }
    } finally {
      applyingRemote = false;
    }
    pulled = mediaToPut.length;
  }

  const uploaded: MediaMeta[] = [];
  let completedUploads = 0;
  const uploadResults = await mapConcurrent(toPush, 4, async (meta) => {
    const asset = localById.get(meta.id);
    if (!asset) {
      failed += 1;
      return null;
    }
    try {
      const { error } = await supabase.storage
        .from(MEDIA_BUCKET)
        .upload(`${userId}/${meta.id}`, asset.blob, {
          contentType: asset.mimeType,
          upsert: true,
        });
      completedUploads += 1;
      report(`メディアをアップロード中（${completedUploads}/${toPush.length}件）`);
      if (error) {
        failed += 1;
        return null;
      }
      return meta;
    } catch {
      completedUploads += 1;
      failed += 1;
      report(`メディアをアップロード中（${completedUploads}/${toPush.length}件）`);
      return null;
    }
  });
  uploaded.push(...uploadResults.filter((meta): meta is MediaMeta => meta !== null));
  if (toPush.length > 0) {
    report(`メディアをアップロード中（${toPush.length}/${toPush.length}件）`);
  }
  await pushAll('recallflow_media', userId, uploaded, (m) => m.updatedAt ?? m.createdAt, 'メディア情報', report);
  return { pushed: uploaded.length, pulled, failed };
}

async function syncTable<T extends { id: string }>(
  table: string,
  userId: string,
  local: T[],
  getUpdatedAt: (r: T) => number,
  applyLocally: (records: T[]) => Promise<void>,
  label: string,
  report: ReportProgress,
  appendOnly = false,
): Promise<SyncCounts> {
  const remote = await pullAll<T>(table, label, report);
  const { toApplyLocally, toPush } = appendOnly
    ? mergeAppendOnly(local, remote)
    : mergeByUpdatedAt(local, remote, getUpdatedAt);
  if (toApplyLocally.length > 0) {
    report(`${label}を端末に反映中（${toApplyLocally.length}件）`);
    applyingRemote = true;
    try {
      await applyLocally(toApplyLocally);
    } finally {
      applyingRemote = false;
    }
  }
  await pushAll(table, userId, toPush, getUpdatedAt, label, report);
  return { pushed: toPush.length, pulled: toApplyLocally.length, failed: 0 };
}

/**
 * 同期を実行する。結果は必ず SyncResult で返し、画面に表示できるようにする
 * （未設定・未ログイン・アカウント切替ブロック・タイムアウトも無言で終わらない）。
 * 別アカウントでログインし直した場合は、端末内データが別人のアカウントへ
 * 混ざらないよう自動同期を止める（force=true の手動同期でのみ進める）。
 */
export interface SyncNowOptions {
  /** テスト用: 無進捗タイムアウトを短くする */
  inactivityTimeoutMs?: number;
  /** テスト用: 認証確認タイムアウトを短くする */
  authTimeoutMs?: number;
}

export function syncNow(force = false, options: SyncNowOptions = {}): Promise<SyncResult> {
  if (syncInFlight) {
    // 実行中の同期に合流する場合も、画面が「同期中」であることを保証する。
    if (state.status !== 'syncing') {
      setState({ status: 'syncing', statusMessage: state.statusMessage ?? '同期中: 実行中の同期を待っています' });
    }
    return syncInFlight;
  }
  const generation = ++syncGeneration;
  const isCurrent = () => generation === syncGeneration;
  const inactivityMs = options.inactivityTimeoutMs ?? SYNC_INACTIVITY_TIMEOUT_MS;
  const authMs = options.authTimeoutMs ?? AUTH_TIMEOUT_MS;

  // 無進捗ウォッチドッグ: 進捗表示が更新されるたびに期限を延ばし、
  // 一定時間まったく進まなければ失敗として知らせてボタンを復旧させる。
  // （大きいデッキの初回同期が全体上限で打ち切られる問題もこれで避ける）
  let lastLabel = '開始';
  let watchdogTimer: ReturnType<typeof setTimeout> | null = null;
  let resolveWatchdog: ((r: SyncResult) => void) | null = null;
  const watchdog = new Promise<SyncResult>((resolve) => {
    resolveWatchdog = resolve;
  });
  const armWatchdog = () => {
    if (watchdogTimer) clearTimeout(watchdogTimer);
    watchdogTimer = setTimeout(() => {
      const message =
        `同期が止まってしまったため中断しました（「${lastLabel}」で応答がありません）。` +
        '通信環境を確認して、もう一度「今すぐ同期」を押してください。';
      if (isCurrent()) {
        syncGeneration += 1; // 遅れて終わった旧処理に状態を上書きさせない
        setState({ status: 'error', errorMessage: message, statusMessage: message });
      }
      resolveWatchdog?.({ ok: false, message });
    }, inactivityMs);
  };
  const progress: ReportProgress = (label) => {
    lastLabel = label;
    armWatchdog();
    if (isCurrent()) {
      setState({ status: 'syncing', errorMessage: null, statusMessage: `同期中: ${label}` });
    }
  };

  const run = async (): Promise<SyncResult> => {
    const supabase = getSupabase();
    if (!supabase) {
      const message = 'クラウド同期は未設定のため同期できません。';
      setState({ status: 'not-configured', errorMessage: message, statusMessage: message });
      return { ok: false, message };
    }

    // 最初に必ず認証確認の段階を表示する。getSession はトークン更新や
    // ロック競合で応答が返らないことがあるため、タイムアウト付きで呼ぶ。
    progress('認証確認中');
    let user: User;
    try {
      const { data, error } = await withTimeout(
        supabase.auth.getSession(),
        authMs,
        '認証確認がタイムアウトしました。通信環境を確認して、もう一度「今すぐ同期」を押してください。',
      );
      if (error) throw new Error(`認証確認に失敗: ${error.message}`);
      if (!data.session?.user) {
        const message = 'ログインセッションが切れています。もう一度Googleでログインしてください。';
        if (isCurrent()) {
          setState({ user: null, status: 'signed-out', errorMessage: message, statusMessage: message });
        }
        return { ok: false, message };
      }
      user = data.session.user;
      if (isCurrent() && state.user?.id !== user.id) setState({ user });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      const message = detail.includes('タイムアウト') || detail.includes('認証確認')
        ? detail
        : `同期に失敗しました: ${detail}`;
      if (isCurrent()) {
        setState({ status: 'error', errorMessage: message, statusMessage: message });
      }
      return { ok: false, message };
    }

    let lastUserId: string | null = null;
    try {
      lastUserId = localStorage.getItem(LAST_USER_KEY);
    } catch {
      /* localStorage が使えない環境ではそのまま進める */
    }
    if (lastUserId && lastUserId !== user.id && !force) {
      const message =
        'この端末は別のアカウントで同期されていました。端末内のデータを今のアカウントに同期する場合は「今すぐ同期」を押してください。';
      setState({ status: 'blocked-account-switch', errorMessage: message, statusMessage: message });
      return { ok: false, message };
    }

    try {
      progress('端末内データを読み込み中');
      const [decks, notes, cards, revlogs, settings] = await Promise.all([
        db.decks.toArray(),
        db.notes.toArray(),
        db.cards.toArray(),
        db.revlogs.toArray(),
        getAppSettings(),
      ]);

      const totals: SyncCounts = { pushed: 0, pulled: 0, failed: 0 };
      const add = (c: SyncCounts) => {
        totals.pushed += c.pushed;
        totals.pulled += c.pulled;
        totals.failed += c.failed;
      };

      add(await syncTable<Deck>('recallflow_decks', user.id, decks, (d) => d.updatedAt, async (rs) => {
        await db.decks.bulkPut(rs);
      }, 'デッキ', progress));
      add(await syncTable<Note>('recallflow_notes', user.id, notes, (n) => n.updatedAt, async (rs) => {
        await db.notes.bulkPut(rs);
      }, 'ノート', progress));
      add(await syncTable<Card>('recallflow_cards', user.id, cards, (c) => c.updatedAt, async (rs) => {
        await db.cards.bulkPut(rs);
      }, 'カード', progress));
      add(await syncTable<Revlog>(
        'recallflow_revlogs',
        user.id,
        revlogs,
        (r) => r.reviewedAt,
        async (rs) => {
          await db.revlogs.bulkPut(rs);
        },
        '学習履歴',
        progress,
        true,
      ));
      add(await syncMedia(user.id, progress));

      // 設定は id='app' の1レコードとして同期する
      const localSettings = { ...settings, id: 'app' } as AppSettings & { id: string };
      add(await syncTable<AppSettings & { id: string }>(
        'recallflow_settings',
        user.id,
        [localSettings],
        (s) => s.updatedAt ?? 0,
        async (rs) => {
          const remote = rs[0];
          if (!remote) return;
          const { id: _id, ...value } = remote;
          await db.settings.put({ key: 'app', value: value as AppSettings });
        },
        '設定',
        progress,
      ));

      const now = Date.now();
      try {
        localStorage.setItem(LAST_USER_KEY, user.id);
        localStorage.setItem(LAST_SYNC_KEY, String(now));
      } catch {
        /* 保存できなくても同期自体は成功 */
      }
      const base = `同期が完了しました（送信 ${totals.pushed} 件・受信 ${totals.pulled} 件）`;
      const message = totals.failed > 0
        ? `${base}。ただしメディア ${totals.failed} 件は失敗しました。もう一度同期すると再試行します。`
        : base;
      if (isCurrent()) {
        setState({
          status: totals.failed > 0 ? 'error' : 'idle',
          lastSyncedAt: now,
          errorMessage: totals.failed > 0 ? message : null,
          statusMessage: message,
        });
      }
      return { ok: totals.failed === 0, message };
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      const message = `同期に失敗しました: ${detail}`;
      if (isCurrent()) {
        setState({ status: 'error', errorMessage: message, statusMessage: message });
      }
      return { ok: false, message };
    }
  };

  armWatchdog();
  const promise = Promise.race([run(), watchdog]).finally(() => {
    if (watchdogTimer) clearTimeout(watchdogTimer);
    if (syncInFlight === promise) syncInFlight = null;
  });
  syncInFlight = promise;
  return promise;
}
