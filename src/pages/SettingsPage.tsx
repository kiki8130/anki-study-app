import { useRef, useState } from 'react';
import { AlertTriangle, CircleHelp, Download, MessageSquarePlus, Moon, Sun, Monitor, Upload, ShieldCheck } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, saveAppSettings } from '../db/database';
import type { AppSettings, ThemeMode } from '../types/models';
import { downloadBackupFile, importDataFromJson } from '../services/backupService';
import { SyncSettingsSection } from '../components/SyncSettingsSection';
import { formatDateTime } from '../utils/format';
import { resetLocalData } from '../services/seedService';

interface SettingsPageProps {
  settings: AppSettings;
  onNotify: (msg: string) => void;
  onNavigate: (page: 'help' | 'feedback') => void;
}

export function SettingsPage({ settings, onNotify, onNavigate }: SettingsPageProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importBusy, setImportBusy] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);

  const backups = useLiveQuery(
    () => db.backups.orderBy('createdAt').reverse().toArray(),
    [],
    [],
  );

  const update = async (patch: Partial<AppSettings>) => {
    await saveAppSettings(patch);
  };

  const handleResetLocalData = async () => {
    const confirmed = window.confirm(
      '端末内のデッキ、カード、学習履歴、メディア、バックアップをすべて削除します。\n\nこの操作は取り消せません。続行しますか？',
    );
    if (!confirmed) return;
    setResetBusy(true);
    try {
      await resetLocalData();
      onNotify('端末内の学習データを初期化しました');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '初期化に失敗しました');
    } finally {
      setResetBusy(false);
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportBusy(true);
    try {
      const text = await file.text();
      const res = await importDataFromJson(text, 'replace');
      onNotify(
        `復元しました（デッキ ${res.decks} / ノート ${res.notes} / カード ${res.cards}）`,
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '復元に失敗しました');
    } finally {
      setImportBusy(false);
      e.target.value = '';
    }
  };

  const themes: { value: ThemeMode; label: string; icon: React.ReactNode }[] = [
    { value: 'light', label: 'ライト', icon: <Sun className="h-4 w-4" /> },
    { value: 'dark', label: 'ダーク', icon: <Moon className="h-4 w-4" /> },
    { value: 'system', label: '自動', icon: <Monitor className="h-4 w-4" /> },
  ];

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[var(--text-primary)]">
          設定
        </h1>
        <p className="mt-1 text-sm text-[var(--text-muted)]">
          FSRS間隔反復パラメータ、表示テーマ、データバックアップを設定します。
        </p>
      </div>

      {/* クラウド同期 */}
      <SyncSettingsSection onNotify={onNotify} />

      {/* 外観 */}
      <section className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-surface)] p-5">
        <h2 className="text-sm font-semibold text-[var(--text-primary)]">表示テーマ</h2>
        <div className="mt-3 grid grid-cols-3 gap-2">
          {themes.map((t) => (
            <button
              key={t.value}
              type="button"
              onClick={() => void update({ theme: t.value })}
              className={`flex items-center justify-center gap-2 rounded-xl border py-2.5 text-sm font-medium transition ${
                settings.theme === t.value
                  ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/40 dark:text-blue-300'
                  : 'border-[var(--border-color)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </div>
      </section>

      {/* FSRS設定 */}
      <section className="space-y-5 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-surface)] p-5">
        <div>
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            FSRS 間隔反復アルゴリズム設定
          </h2>
          <p className="mt-0.5 text-xs text-[var(--text-muted)]">
            Anki互換の ts-fsrs ライブラリを使用しています。
          </p>
        </div>

        {/* 目標記憶保持率 */}
        <div>
          <div className="flex items-center justify-between">
            <label className="text-sm font-medium text-[var(--text-primary)]">
              目標記憶保持率
            </label>
            <span className="rounded-lg bg-blue-50 px-2.5 py-0.5 text-sm font-bold tabular-nums text-blue-700 dark:bg-blue-950/50 dark:text-blue-300">
              {Math.round(settings.requestRetention * 100)}%
            </span>
          </div>
          <input
            type="range"
            min={0.75}
            max={0.97}
            step={0.01}
            value={settings.requestRetention}
            onChange={(e) => void update({ requestRetention: Number(e.target.value) })}
            className="mt-2 w-full accent-blue-600"
          />
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            初期値 90%。値を上げるほど忘れにくくなりますが、毎日の復習枚数が増えます。
          </p>
        </div>

        {/* 上限設定 */}
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
              1日の新規カード上限
            </label>
            <input
              type="number"
              min={0}
              max={999}
              value={settings.dailyNewLimit}
              onChange={(e) =>
                void update({ dailyNewLimit: Math.max(0, Number(e.target.value) || 0) })
              }
              className="w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-base)] px-3 py-2 text-sm outline-none focus:border-blue-500"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
              1日の復習カード上限
            </label>
            <input
              type="number"
              min={0}
              max={9999}
              value={settings.dailyReviewLimit}
              onChange={(e) =>
                void update({ dailyReviewLimit: Math.max(0, Number(e.target.value) || 0) })
              }
              className="w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-base)] px-3 py-2 text-sm outline-none focus:border-blue-500"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
              1日の開始時刻（時）
            </label>
            <input
              type="number"
              min={0}
              max={12}
              value={settings.dayStartHour}
              onChange={(e) =>
                void update({
                  dayStartHour: Math.min(12, Math.max(0, Number(e.target.value) || 0)),
                })
              }
              className="w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-base)] px-3 py-2 text-sm outline-none focus:border-blue-500"
            />
          </div>
        </div>

        {/* トグル */}
        <div className="space-y-3 border-t border-[var(--border-color)] pt-4">
          <label className="flex cursor-pointer items-center justify-between gap-4">
            <div>
              <div className="text-sm font-medium text-[var(--text-primary)]">
                苦手カードの優先出題
              </div>
              <div className="text-xs text-[var(--text-muted)]">
                忘却回数が多い・難易度が高いカードを復習時に先に出題します。
              </div>
            </div>
            <input
              type="checkbox"
              checked={settings.prioritizeHardCards}
              onChange={(e) => void update({ prioritizeHardCards: e.target.checked })}
              className="h-5 w-5 accent-blue-600"
            />
          </label>
          <label className="flex cursor-pointer items-center justify-between gap-4">
            <div>
              <div className="text-sm font-medium text-[var(--text-primary)]">
                復習間隔のランダム分散（Fuzz）
              </div>
              <div className="text-xs text-[var(--text-muted)]">
                同じ日に復習が集中しすぎないよう間隔をわずかに分散します。
              </div>
            </div>
            <input
              type="checkbox"
              checked={settings.enableFuzz}
              onChange={(e) => void update({ enableFuzz: e.target.checked })}
              className="h-5 w-5 accent-blue-600"
            />
          </label>
        </div>
      </section>

      {/* バックアップ・復元 */}
      <section className="space-y-4 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-surface)] p-5">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-blue-600 dark:text-blue-400" />
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            データ管理・バックアップ
          </h2>
        </div>

        <p className="text-xs text-[var(--text-muted)]">
          学習データはすべてお使いの端末（IndexedDB）に自動保存されます。
          {settings.lastBackupAt && ` 最終バックアップ: ${formatDateTime(settings.lastBackupAt)}`}
        </p>

        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            onClick={async () => {
              await downloadBackupFile();
              onNotify('バックアップファイルをダウンロードしました');
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-700"
          >
            <Download className="h-4 w-4" /> JSONバックアップを書き出し
          </button>

          <button
            type="button"
            disabled={importBusy}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-color)] px-4 py-2.5 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
          >
            <Upload className="h-4 w-4" /> バックアップから復元
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleImportFile}
            className="hidden"
          />
        </div>

        {backups.length > 0 && (
          <div className="border-t border-[var(--border-color)] pt-4">
            <div className="mb-2 text-xs font-semibold text-[var(--text-secondary)]">
              自動スナップショット（最新7件）
            </div>
            <div className="space-y-1.5">
              {backups.map((b) => (
                <div
                  key={b.id}
                  className="flex items-center justify-between rounded-xl border border-[var(--border-color)] px-3 py-2 text-xs"
                >
                  <div>
                    <div className="font-medium text-[var(--text-primary)]">
                      {formatDateTime(b.createdAt)}
                    </div>
                    <div className="text-[var(--text-muted)]">{b.summary}</div>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await importDataFromJson(b.json, 'replace');
                      onNotify('スナップショットから復元しました');
                    }}
                    className="rounded-lg bg-[var(--bg-subtle)] px-2.5 py-1 font-medium text-[var(--text-primary)] hover:bg-blue-50 hover:text-blue-700"
                  >
                    復元
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="border-t border-red-200 pt-4 dark:border-red-900/50">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
            <div>
              <div className="text-sm font-semibold text-red-700 dark:text-red-300">端末内データを初期化</div>
              <p className="mt-1 text-xs leading-5 text-[var(--text-muted)]">
                このブラウザに保存されたデッキ、カード、学習履歴、メディア、バックアップを削除します。クラウド上のデータは削除されません。
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={resetBusy}
            onClick={() => void handleResetLocalData()}
            className="mt-3 rounded-xl border border-red-300 px-3 py-2 text-sm font-medium text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-red-800 dark:text-red-300 dark:hover:bg-red-950/30"
          >
            {resetBusy ? '初期化中…' : '端末内データを初期化'}
          </button>
        </div>
      </section>

      {/* サポート */}
      <section className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-surface)] p-5">
        <h2 className="text-sm font-semibold text-[var(--text-primary)]">サポート</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => onNavigate('help')}
            className="flex items-center gap-3 rounded-xl border border-[var(--border-color)] p-3 text-left transition hover:bg-[var(--bg-subtle)]"
          >
            <CircleHelp className="h-5 w-5 shrink-0 text-blue-600 dark:text-blue-400" />
            <span>
              <span className="block text-sm font-medium text-[var(--text-primary)]">使い方・ヘルプ</span>
              <span className="mt-0.5 block text-xs text-[var(--text-muted)]">学習やカード作成の基本操作を確認</span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('feedback')}
            className="flex items-center gap-3 rounded-xl border border-[var(--border-color)] p-3 text-left transition hover:bg-[var(--bg-subtle)]"
          >
            <MessageSquarePlus className="h-5 w-5 shrink-0 text-blue-600 dark:text-blue-400" />
            <span>
              <span className="block text-sm font-medium text-[var(--text-primary)]">フィードバックを送る</span>
              <span className="mt-0.5 block text-xs text-[var(--text-muted)]">要望や不具合を知らせる</span>
            </span>
          </button>
        </div>
      </section>
    </div>
  );
}
