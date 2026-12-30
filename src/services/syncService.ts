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
// 1回のリクエストを小さくして、PCで大量データを初回送信するときに
// ブラウザやSupabase側のリクエストが長時間固まるのを避ける。
const PUSH_BATCH = 100;
/** 同期全体の上限時間。これを超えたら失敗として画面に知らせ、再試行できるようにする。 */
export const SYNC_TIMEOUT_MS = 90_000;
/** メディアは任意データなので、ここを超えたら他の同期を完了させる。 */
const MEDIA_SYNC_TIMEOUT_MS = 20_000;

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
let autoSyncTimer: ReturnType<typeof setTimeout> | null = null;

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
      // 認証イベント直後はSupabase Auth内部のセッション復元処理がまだ
      // 終わっていないことがある。直後に同期を始めるとPC Chromeで
      // 認証リクエストとデータリクエストが競合し、同期が固まる場合が
      // あるため、コールバック完了後に少し待ってから開始する。
      if (autoSyncTimer) clearTimeout(autoSyncTimer);
      autoSyncTimer = setTimeout(() => {
        autoSyncTimer = null;
        if (state.user && !syncInFlight) void syncNow();
      }, 1000);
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

async function pullAll<T>(table: string, userId: string): Promise<T[]> {
  const supabase = getSupabase();
  if (!supabase) return [];
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from(table)
      .select('id, data, updated_at')
      .eq('user_id', userId)
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(`${table} の取得に失敗: ${error.message}`);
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
): Promise<void> {
  const supabase = getSupabase();
  if (!supabase || records.length === 0) return;
  for (let i = 0; i < records.length; i += PUSH_BATCH) {
    const batch = records.slice(i, i + PUSH_BATCH).map((r) => ({
      user_id: userId,
      id: r.id,
      data: r,
      updated_at: getUpdatedAt(r),
    }));
    const { error } = await supabase
      .from(table)
      .upsert(batch, { onConflict: 'user_id,id' });
    if (error) throw new Error(`${table} の送信に失敗: ${error.message}`);
  }
}

type MediaMeta = Omit<MediaAsset, 'blob'> & { updatedAt: number };

interface SyncCounts {
  pushed: number;
  pulled: number;
  skipped: number;
}

let mediaSyncInFlight: Promise<SyncCounts> | null = null;

async function syncMediaInternal(userId: string): Promise<SyncCounts> {
  const supabase = getSupabase();
  if (!supabase) return { pushed: 0, pulled: 0, skipped: 0 };
  const [localAssets, remoteMetas] = await Promise.all([
    db.media.toArray(),
    pullAll<MediaMeta>('recallflow_media', userId),
  ]);
  const localMetas: MediaMeta[] = localAssets.map(({ blob: _blob, ...rest }) => ({
    ...rest,
    updatedAt: rest.createdAt,
  }));
  const { toApplyLocally, toPush } = mergeByUpdatedAt(
    localMetas,
    remoteMetas,
    (m) => m.updatedAt ?? m.createdAt,
  );

  // リモートにしかないメディアは Storage からダウンロードする
  let pulled = 0;
  let skipped = 0;
  for (const meta of toApplyLocally) {
    const { data, error } = await supabase.storage
      .from(MEDIA_BUCKET)
      .download(`${userId}/${meta.id}`);
    if (error || !data) {
      // 1ファイルの欠損・通信失敗で、カードや他のメディアまで同期不能に
      // しない。次回同期で再試行できるようメタデータは残す。
      skipped += 1;
      continue;
    }
    applyingRemote = true;
    try {
      await db.media.put({
        id: meta.id,
        filename: meta.filename,
        mimeType: meta.mimeType,
        blob: data,
        size: meta.size,
        createdAt: meta.createdAt,
      });
    } finally {
      applyingRemote = false;
    }
    pulled += 1;
  }

  // ローカルにしかないメディアは Storage へアップロードしてからメタデータを送る
  const uploaded: MediaMeta[] = [];
  for (const meta of toPush) {
    const asset = localAssets.find((a) => a.id === meta.id);
    if (!asset) continue;
    const { error } = await supabase.storage
      .from(MEDIA_BUCKET)
      .upload(`${userId}/${meta.id}`, asset.blob, {
        contentType: asset.mimeType,
        upsert: true,
      });
    if (error) {
      skipped += 1;
      continue;
    }
    uploaded.push(meta);
  }
  await pushAll('recallflow_media', userId, uploaded, (m) => m.updatedAt ?? m.createdAt);
  return { pushed: uploaded.length, pulled, skipped };
}

/**
 * メディア処理が応答しない場合でも、カード等の同期を巻き込まない。
 * Promise自体を強制停止できないブラウザAPIもあるため、同じ処理を二重に
 * 起動しないよう、タイムアウト後も元のPromiseを保持する。
 */
function syncMedia(userId: string): Promise<SyncCounts> {
  if (!mediaSyncInFlight) {
    mediaSyncInFlight = syncMediaInternal(userId).finally(() => {
      mediaSyncInFlight = null;
    });
  }
  return mediaSyncInFlight;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    promise.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

async function syncTable<T extends { id: string }>(
  table: string,
  userId: string,
  local: T[],
  getUpdatedAt: (r: T) => number,
  applyLocally: (records: T[]) => Promise<void>,
  appendOnly = false,
): Promise<SyncCounts> {
  const remote = await pullAll<T>(table, userId);
  const { toApplyLocally, toPush } = appendOnly
    ? mergeAppendOnly(local, remote)
    : mergeByUpdatedAt(local, remote, getUpdatedAt);
  if (toApplyLocally.length > 0) {
    applyingRemote = true;
    try {
      await applyLocally(toApplyLocally);
    } finally {
      applyingRemote = false;
    }
  }
  await pushAll(table, userId, toPush, getUpdatedAt);
  return { pushed: toPush.length, pulled: toApplyLocally.length, skipped: 0 };
}

/**
 * 同期を実行する。結果は必ず SyncResult で返し、画面に表示できるようにする
 * （未設定・未ログイン・アカウント切替ブロック・タイムアウトも無言で終わらない）。
 * 別アカウントでログインし直した場合は、端末内データが別人のアカウントへ
 * 混ざらないよう自動同期を止める（force=true の手動同期でのみ進める）。
 */
export function syncNow(force = false): Promise<SyncResult> {
  if (syncInFlight) return syncInFlight;
  const generation = ++syncGeneration;
  const isCurrent = () => generation === syncGeneration;

  const run = async (): Promise<SyncResult> => {
    const supabase = getSupabase();
    const user = state.user;
    if (!supabase) {
      const message = 'クラウド同期は未設定のため同期できません。';
      setState({ status: 'not-configured', errorMessage: message, statusMessage: message });
      return { ok: false, message };
    }
    if (!user) {
      const message = 'ログインしていないため同期できません。先にGoogleでログインしてください。';
      setState({ status: 'signed-out', errorMessage: message, statusMessage: message });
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

    const progress = (label: string) => {
      if (isCurrent()) {
        setState({ status: 'syncing', errorMessage: null, statusMessage: `同期中: ${label}` });
      }
    };
    progress('開始しています');
    try {
      const [decks, notes, cards, revlogs, settings] = await Promise.all([
        db.decks.toArray(),
        db.notes.toArray(),
        db.cards.toArray(),
        db.revlogs.toArray(),
        getAppSettings(),
      ]);

      const totals: SyncCounts = { pushed: 0, pulled: 0, skipped: 0 };
      const add = (c: SyncCounts) => {
        totals.pushed += c.pushed;
        totals.pulled += c.pulled;
        totals.skipped += c.skipped;
      };

      progress('デッキ');
      add(await syncTable<Deck>('recallflow_decks', user.id, decks, (d) => d.updatedAt, async (rs) => {
        await db.decks.bulkPut(rs);
      }));
      progress('ノート');
      add(await syncTable<Note>('recallflow_notes', user.id, notes, (n) => n.updatedAt, async (rs) => {
        await db.notes.bulkPut(rs);
      }));
      progress('カード');
      add(await syncTable<Card>('recallflow_cards', user.id, cards, (c) => c.updatedAt, async (rs) => {
        await db.cards.bulkPut(rs);
      }));
      progress('学習履歴');
      add(await syncTable<Revlog>(
        'recallflow_revlogs',
        user.id,
        revlogs,
        (r) => r.reviewedAt,
        async (rs) => {
          await db.revlogs.bulkPut(rs);
        },
        true,
      ));
      progress('メディア（最大20秒）');
      try {
        add(await withTimeout(
          syncMedia(user.id),
          MEDIA_SYNC_TIMEOUT_MS,
          'メディア同期が時間内に完了しなかったため保留しました',
        ));
      } catch {
        // メディアはカード本文とは別の任意データ。通信環境やStorageの
        // 一時障害で全体同期を失敗扱いにせず、次回同期で再試行する。
        totals.skipped += 1;
      }

      // 設定は id='app' の1レコードとして同期する
      progress('設定');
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
      ));

      const now = Date.now();
      try {
        localStorage.setItem(LAST_USER_KEY, user.id);
        localStorage.setItem(LAST_SYNC_KEY, String(now));
      } catch {
        /* 保存できなくても同期自体は成功 */
      }
      const skippedMessage = totals.skipped > 0 ? `・保留 ${totals.skipped} 件（次回再試行）` : '';
      const message = `同期が完了しました（送信 ${totals.pushed} 件・受信 ${totals.pulled} 件${skippedMessage}）`;
      if (isCurrent()) {
        setState({ status: 'idle', lastSyncedAt: now, errorMessage: null, statusMessage: message });
      }
      return { ok: true, message };
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      const message = `同期に失敗しました: ${detail}`;
      if (isCurrent()) {
        setState({ status: 'error', errorMessage: message, statusMessage: message });
      }
      return { ok: false, message };
    }
  };

  // 応答が返らないまま止まっても、一定時間で失敗として知らせて
  // ボタンを再び押せるようにする（裏で続く処理の結果は世代チェックで捨てる）。
  let timer: ReturnType<typeof setTimeout> | null = null;
  syncInFlight = Promise.race([
    run(),
    new Promise<SyncResult>((resolve) => {
      timer = setTimeout(() => {
        if (isCurrent()) {
          syncGeneration += 1; // 遅れて終わった旧処理に状態を上書きさせない
          const message =
            '同期がタイムアウトしました。通信環境を確認して、もう一度「今すぐ同期」を押してください。';
          setState({ status: 'error', errorMessage: message, statusMessage: message });
          resolve({ ok: false, message });
        }
      }, SYNC_TIMEOUT_MS);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
    syncInFlight = null;
  });
  return syncInFlight;
}
