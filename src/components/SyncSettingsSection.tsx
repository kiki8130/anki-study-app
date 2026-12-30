import { useEffect, useState } from 'react';
import { Cloud, CloudOff, LogOut, RefreshCw } from 'lucide-react';
import {
  getSyncState,
  signInWithGoogle,
  signOut,
  subscribeSyncState,
  syncNow,
  type SyncState,
} from '../services/syncService';
import { formatDateTime } from '../utils/format';

/**
 * 設定画面のクラウド同期セクション。
 * ログインしなくてもアプリは使える（ゲスト利用）。Google ログインすると
 * デッキ・カード・学習履歴が Supabase 経由で端末間同期される。
 */
export function SyncSettingsSection({ onNotify }: { onNotify: (msg: string) => void }) {
  const [sync, setSync] = useState<SyncState>(getSyncState());
  const [busy, setBusy] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [resultMessage, setResultMessage] = useState<string | null>(null);

  useEffect(() => subscribeSyncState(setSync), []);

  const handleSignIn = async () => {
    setBusy(true);
    try {
      await signInWithGoogle(); // Google へリダイレクトする
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'ログインに失敗しました');
      setBusy(false);
    }
  };

  const handleSignOut = async () => {
    setBusy(true);
    try {
      await signOut();
      onNotify('ログアウトしました（端末内のデータはそのまま残ります）');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'ログアウトに失敗しました');
    } finally {
      setBusy(false);
    }
  };

  const handleSync = async () => {
    // 押した直後から必ず何か表示する（無反応に見せない）
    setSyncBusy(true);
    setResultMessage('同期を開始しました...');
    try {
      const result = await syncNow(true);
      setResultMessage(result.message);
      onNotify(result.message);
    } catch (err) {
      const message = `同期に失敗しました: ${err instanceof Error ? err.message : String(err)}`;
      setResultMessage(message);
      onNotify(message);
    } finally {
      setSyncBusy(false);
    }
  };

  return (
    <section className="space-y-4 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-surface)] p-5">
      <div className="flex items-center gap-2">
        {sync.user ? (
          <Cloud className="h-4 w-4 text-blue-600 dark:text-blue-400" />
        ) : (
          <CloudOff className="h-4 w-4 text-[var(--text-muted)]" />
        )}
        <h2 className="text-sm font-semibold text-[var(--text-primary)]">
          クラウド同期（任意）
        </h2>
      </div>

      {!sync.configured && (
        <p className="text-xs text-[var(--text-muted)]">
          このビルドではクラウド同期が未設定です。データはこの端末内（IndexedDB）にのみ保存されます。
        </p>
      )}

      {sync.configured && !sync.user && (
        <>
          <p className="text-xs text-[var(--text-muted)]">
            ログインしなくてもこの端末だけで使えます。Google
            アカウントでログインすると、デッキ・カード・学習履歴がクラウドに保存され、スマホとPCなど複数端末で同期できます。
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleSignIn()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {busy ? 'Googleログイン画面へ移動中...' : 'Googleでログインして同期を有効化'}
          </button>
        </>
      )}

      {sync.configured && sync.user && (
        <>
          <div className="text-xs text-[var(--text-muted)]">
            <div>
              ログイン中:{' '}
              <span className="font-medium text-[var(--text-primary)]">
                {sync.user.email ?? sync.user.id}
              </span>
            </div>
            <div className="mt-0.5">
              {sync.status === 'syncing'
                ? (sync.statusMessage ?? '同期中...')
                : sync.lastSyncedAt
                  ? `最終同期: ${formatDateTime(sync.lastSyncedAt)}`
                  : 'まだ同期していません'}
            </div>
            {sync.status !== 'syncing' && sync.statusMessage && !sync.errorMessage && (
              <div className="mt-1">{sync.statusMessage}</div>
            )}
            {sync.errorMessage && (
              <div className="mt-1 text-red-600 dark:text-red-400">{sync.errorMessage}</div>
            )}
          </div>
          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              disabled={syncBusy || sync.status === 'syncing'}
              onClick={() => void handleSync()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            >
              <RefreshCw
                className={`h-4 w-4 ${syncBusy || sync.status === 'syncing' ? 'animate-spin' : ''}`}
              />
              {syncBusy || sync.status === 'syncing'
                ? (sync.statusMessage ?? '同期中...')
                : '今すぐ同期'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSignOut()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-color)] px-4 py-2.5 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-50"
            >
              <LogOut className="h-4 w-4" /> ログアウト
            </button>
          </div>
          {resultMessage && (
            <p className="text-xs text-[var(--text-muted)]" role="status">
              {resultMessage}
            </p>
          )}
        </>
      )}
    </section>
  );
}
