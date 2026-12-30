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
}

const LAST_USER_KEY = 'recallflow:lastSyncUserId';
const LAST_SYNC_KEY = 'recallflow:lastSyncedAt';
const MEDIA_BUCKET = 'media';
const PAGE_SIZE = 1000;
const PUSH_BATCH = 500;

let state: SyncState = {
  configured: isSupabaseConfigured,
  user: null,
  status: isSupabaseConfigured ? 'signed-out' : 'not-configured',
  lastSyncedAt: readNumber(LAST_SYNC_KEY),
  errorMessage: null,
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
let syncInFlight: Promise<void> | null = null;
let applyingRemote = false;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;

/** アプリ起動時に一度だけ呼ぶ。セッション復元と自動同期の仕掛けを行う。 */
export function initSync() {
  if (initialized) return;
  initialized = true;
  const supabase = getSupabase();
  if (!supabase) return;

  supabase.auth.onAuthStateChange((event, session) => {
    const user = session?.user ?? null;
    setState({
      user,
      status: user ? 'idle' : 'signed-out',
      errorMessage: null,
    });
    if (user && (event === 'SIGNED_IN' || event === 'INITIAL_SESSION')) {
      void syncNow();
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
  setState({ user: null, status: 'signed-out', errorMessage: null });
}

interface RemoteRow<T> {
  id: string;
  data: T;
  updated_at: number;
}

async function pullAll<T>(table: string): Promise<T[]> {
  const supabase = getSupabase();
  if (!supabase) return [];
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from(table)
      .select('id, data, updated_at')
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

async function syncMedia(userId: string): Promise<void> {
  const supabase = getSupabase();
  if (!supabase) return;
  const [localAssets, remoteMetas] = await Promise.all([
    db.media.toArray(),
    pullAll<MediaMeta>('recallflow_media'),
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
  for (const meta of toApplyLocally) {
    const { data, error } = await supabase.storage
      .from(MEDIA_BUCKET)
      .download(`${userId}/${meta.id}`);
    if (error || !data) continue; // バイナリが無ければメタデータだけでは使えないのでスキップ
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
    if (error) throw new Error(`メディアのアップロードに失敗: ${error.message}`);
    uploaded.push(meta);
  }
  await pushAll('recallflow_media', userId, uploaded, (m) => m.updatedAt ?? m.createdAt);
}

async function syncTable<T extends { id: string }>(
  table: string,
  userId: string,
  local: T[],
  getUpdatedAt: (r: T) => number,
  applyLocally: (records: T[]) => Promise<void>,
  appendOnly = false,
): Promise<void> {
  const remote = await pullAll<T>(table);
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
}

/**
 * 同期を実行する。ログインしていない / 未設定なら何もしない。
 * 別アカウントでログインし直した場合は、端末内データが別人のアカウントへ
 * 混ざらないよう自動同期を止める（force=true の手動同期でのみ進める）。
 */
export function syncNow(force = false): Promise<void> {
  if (syncInFlight) return syncInFlight;
  syncInFlight = (async () => {
    const supabase = getSupabase();
    const user = state.user;
    if (!supabase || !user) return;

    let lastUserId: string | null = null;
    try {
      lastUserId = localStorage.getItem(LAST_USER_KEY);
    } catch {
      /* localStorage が使えない環境ではそのまま進める */
    }
    if (lastUserId && lastUserId !== user.id && !force) {
      setState({
        status: 'blocked-account-switch',
        errorMessage:
          'この端末は別のアカウントで同期されていました。端末内のデータを今のアカウントに同期する場合は「今すぐ同期」を押してください。',
      });
      return;
    }

    setState({ status: 'syncing', errorMessage: null });
    try {
      const [decks, notes, cards, revlogs, settings] = await Promise.all([
        db.decks.toArray(),
        db.notes.toArray(),
        db.cards.toArray(),
        db.revlogs.toArray(),
        getAppSettings(),
      ]);

      await syncTable<Deck>('recallflow_decks', user.id, decks, (d) => d.updatedAt, async (rs) => {
        await db.decks.bulkPut(rs);
      });
      await syncTable<Note>('recallflow_notes', user.id, notes, (n) => n.updatedAt, async (rs) => {
        await db.notes.bulkPut(rs);
      });
      await syncTable<Card>('recallflow_cards', user.id, cards, (c) => c.updatedAt, async (rs) => {
        await db.cards.bulkPut(rs);
      });
      await syncTable<Revlog>(
        'recallflow_revlogs',
        user.id,
        revlogs,
        (r) => r.reviewedAt,
        async (rs) => {
          await db.revlogs.bulkPut(rs);
        },
        true,
      );
      await syncMedia(user.id);

      // 設定は id='app' の1レコードとして同期する
      const localSettings = { ...settings, id: 'app' } as AppSettings & { id: string };
      await syncTable<AppSettings & { id: string }>(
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
      );

      const now = Date.now();
      try {
        localStorage.setItem(LAST_USER_KEY, user.id);
        localStorage.setItem(LAST_SYNC_KEY, String(now));
      } catch {
        /* 保存できなくても同期自体は成功 */
      }
      setState({ status: 'idle', lastSyncedAt: now, errorMessage: null });
    } catch (err) {
      setState({
        status: 'error',
        errorMessage: err instanceof Error ? err.message : '同期に失敗しました。',
      });
    }
  })().finally(() => {
    syncInFlight = null;
  });
  return syncInFlight;
}
