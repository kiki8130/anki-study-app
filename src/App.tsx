import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArrowLeftRight,
  BookOpen,
  CircleHelp,
  Home,
  Layers,
  MessageSquarePlus,
  Moon,
  PlusCircle,
  Settings,
  Sun,
} from 'lucide-react';
import { db, saveAppSettings } from './db/database';
import { DEFAULT_SETTINGS, type AppSettings } from './types/models';
import { buildDeckTree, computeTodaySummary } from './services/studyQueue';
import { clearSampleDataOnce } from './services/seedService';
import { initSync } from './services/syncService';
import { maybeCreateAutoBackup } from './services/backupService';
import { useTheme } from './hooks/useTheme';
import { HomePage } from './pages/HomePage';
import { StudyPage } from './pages/StudyPage';
import { CardEditorPage } from './pages/CardEditorPage';
import { CardBrowserPage } from './pages/CardBrowserPage';
import { ImportExportPage } from './pages/ImportExportPage';
import { SettingsPage } from './pages/SettingsPage';
import { HelpPage } from './pages/HelpPage';
import { FeedbackPage } from './pages/FeedbackPage';

type Route =
  | { page: 'home' }
  | { page: 'study'; deckId: string | null }
  | { page: 'editor'; noteId: string | null; defaultDeckId?: string | null; returnTo?: Route }
  | { page: 'cards' }
  | { page: 'io' }
  | { page: 'settings' }
  | { page: 'help' }
  | { page: 'feedback' };

export function App() {
  const [route, setRoute] = useState<Route>({ page: 'home' });
  const [toast, setToast] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  const settingsRow = useLiveQuery(() => db.settings.get('app'));
  const settings: AppSettings = useMemo(
    () => (settingsRow ? { ...DEFAULT_SETTINGS, ...settingsRow.value } : DEFAULT_SETTINGS),
    [settingsRow],
  );

  useTheme(settings.theme);

  const allDecks = useLiveQuery(() => db.decks.toArray(), [], []);
  const allNotes = useLiveQuery(() => db.notes.toArray(), [], []);
  const allCards = useLiveQuery(() => db.cards.toArray(), [], []);
  const revlogs = useLiveQuery(() => db.revlogs.toArray(), [], []);

  useEffect(() => {
    let mounted = true;
    (async () => {
      await clearSampleDataOnce();
      await maybeCreateAutoBackup();
      initSync();
      if (mounted) setReady(true);
    })();
    return () => {
      mounted = false;
    };
  }, []);

  const notify = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 2800);
  };

  const activeDecks = useMemo(() => allDecks.filter((d) => d.deletedAt === null), [allDecks]);
  const activeNotes = useMemo(() => allNotes.filter((n) => n.deletedAt === null), [allNotes]);
  const activeCards = useMemo(() => allCards.filter((c) => c.deletedAt === null), [allCards]);

  const summary = useMemo(
    () => computeTodaySummary(activeDecks, activeCards, revlogs, settings),
    [activeDecks, activeCards, revlogs, settings],
  );

  const deckTree = useMemo(
    () => buildDeckTree(activeDecks, activeCards, revlogs, settings),
    [activeDecks, activeCards, revlogs, settings],
  );

  if (!ready) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[var(--bg-base)] text-sm text-[var(--text-muted)]">
        読み込み中...
      </div>
    );
  }

  // 学習画面はフルスクリーン集中モード
  if (route.page === 'study') {
    return (
      <>
        <StudyPage
          decks={activeDecks}
          notes={activeNotes}
          cards={activeCards}
          revlogs={revlogs}
          settings={settings}
          targetDeckId={route.deckId}
          onExit={() => setRoute({ page: 'home' })}
          onEditNote={(noteId) =>
            setRoute({ page: 'editor', noteId, returnTo: route })
          }
          onNotify={notify}
        />
        {toast && (
          <div className="fixed left-1/2 top-16 z-50 -translate-x-1/2 rounded-full bg-slate-900 px-4 py-2 text-xs font-medium text-white shadow-lg dark:bg-white dark:text-slate-900">
            {toast}
          </div>
        )}
      </>
    );
  }

  const navItems: { id: Route['page']; label: string; icon: React.ReactNode }[] = [
    { id: 'home', label: 'ホーム', icon: <Home className="h-5 w-5" /> },
    { id: 'editor', label: 'カード追加', icon: <PlusCircle className="h-5 w-5" /> },
    { id: 'cards', label: 'カード管理', icon: <Layers className="h-5 w-5" /> },
    { id: 'io', label: 'Anki互換', icon: <ArrowLeftRight className="h-5 w-5" /> },
    { id: 'settings', label: '設定', icon: <Settings className="h-5 w-5" /> },
    { id: 'help', label: '使い方・ヘルプ', icon: <CircleHelp className="h-5 w-5" /> },
    { id: 'feedback', label: 'フィードバック', icon: <MessageSquarePlus className="h-5 w-5" /> },
  ];

  const navigate = (page: Route['page']) => {
    if (page === 'home') setRoute({ page: 'home' });
    else if (page === 'editor') setRoute({ page: 'editor', noteId: null });
    else if (page === 'cards') setRoute({ page: 'cards' });
    else if (page === 'io') setRoute({ page: 'io' });
    else if (page === 'settings') setRoute({ page: 'settings' });
    else if (page === 'help') setRoute({ page: 'help' });
    else if (page === 'feedback') setRoute({ page: 'feedback' });
  };

  const isCurrentlyDark =
    settings.theme === 'dark' ||
    (settings.theme === 'system' &&
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches);

  const handleToggleDark = async () => {
    await saveAppSettings({ theme: isCurrentlyDark ? 'light' : 'dark' });
  };

  const editingNote =
    route.page === 'editor' && route.noteId
      ? allNotes.find((n) => n.id === route.noteId) ?? null
      : null;

  return (
    <div className="flex min-h-dvh bg-[var(--bg-base)]">
      {/* PC サイドバー */}
      <aside className="sticky top-0 hidden h-dvh w-56 shrink-0 flex-col border-r border-[var(--border-color)] bg-[var(--bg-surface)] p-4 md:flex">
        <div className="mb-6 flex items-center gap-2.5 px-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-blue-600 text-white">
            <BookOpen className="h-4 w-4" />
          </div>
          <div>
            <div className="text-sm font-bold leading-none text-[var(--text-primary)]">
              RecallFlow
            </div>
            <div className="mt-0.5 text-[10px] text-[var(--text-muted)]">
              FSRS 暗記学習
            </div>
          </div>
        </div>

        <nav className="flex-1 space-y-1">
          {navItems.map((item) => {
            const active = route.page === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigate(item.id)}
                className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                  active
                    ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]'
                }`}
              >
                {item.icon}
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="space-y-2">
          <button
            type="button"
            onClick={() => void handleToggleDark()}
            className="flex w-full items-center justify-between rounded-xl border border-[var(--border-color)] bg-[var(--bg-base)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
            aria-label="テーマを切り替え"
          >
            <span className="flex items-center gap-2">
              {isCurrentlyDark ? <Moon className="h-3.5 w-3.5 text-blue-400" /> : <Sun className="h-3.5 w-3.5 text-amber-500" />}
              {isCurrentlyDark ? 'ダークモード' : 'ライトモード'}
            </span>
            <span className="text-[10px] text-[var(--text-muted)]">切替</span>
          </button>
          <div className="rounded-xl bg-[var(--bg-subtle)]/70 p-3 text-[11px] text-[var(--text-muted)]">
            目標記憶保持率:{' '}
            <strong className="text-[var(--text-primary)]">
              {Math.round(settings.requestRetention * 100)}%
            </strong>
          </div>
        </div>
      </aside>

      {/* メインコンテンツ */}
      <main className="min-w-0 flex-1 px-4 pb-24 pt-5 sm:px-6 md:pb-10 md:pt-8">
        {route.page === 'home' && (
          <HomePage
            summary={summary}
            deckTree={deckTree}
            allDecks={activeDecks}
            onStartStudy={(deckId) => setRoute({ page: 'study', deckId })}
            onAddCard={(deckId) =>
              setRoute({
                page: 'editor',
                noteId: null,
                defaultDeckId: deckId ?? null,
                returnTo: { page: 'home' },
              })
            }
            onNotify={notify}
          />
        )}

        {route.page === 'editor' && (
          <CardEditorPage
            decks={activeDecks}
            editingNote={editingNote}
            defaultDeckId={route.defaultDeckId}
            onDone={() => setRoute(route.returnTo ?? { page: 'home' })}
            onNotify={notify}
          />
        )}

        {route.page === 'cards' && (
          <CardBrowserPage
            allDecks={allDecks}
            allNotes={allNotes}
            allCards={allCards}
            onAddCard={() =>
              setRoute({ page: 'editor', noteId: null, returnTo: { page: 'cards' } })
            }
            onEditNote={(noteId) =>
              setRoute({ page: 'editor', noteId, returnTo: { page: 'cards' } })
            }
            onNotify={notify}
          />
        )}

        {route.page === 'io' && (
          <ImportExportPage
            decks={activeDecks}
            notes={activeNotes}
            onNotify={notify}
          />
        )}

        {route.page === 'settings' && (
          <SettingsPage
            settings={settings}
            onNotify={notify}
            onNavigate={navigate}
          />
        )}

        {route.page === 'help' && <HelpPage />}

        {route.page === 'feedback' && <FeedbackPage />}
      </main>

      {/* モバイル下部ナビゲーション */}
      <nav className="pb-safe fixed inset-x-0 bottom-0 z-20 flex items-center justify-around border-t border-[var(--border-color)] bg-[var(--bg-surface)]/95 px-2 pt-1.5 backdrop-blur-sm md:hidden">
        {navItems.slice(0, 5).map((item) => {
          const active = route.page === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => navigate(item.id)}
              className={`flex flex-1 flex-col items-center gap-0.5 rounded-xl py-1.5 text-[10px] font-medium transition ${
                active ? 'text-blue-600 dark:text-blue-400' : 'text-[var(--text-muted)]'
              }`}
            >
              {item.icon}
              {item.label}
            </button>
          );
        })}
      </nav>

      {/* トースト通知 */}
      {toast && (
        <div className="fixed bottom-20 left-1/2 z-50 -translate-x-1/2 rounded-full bg-slate-900 px-4 py-2 text-xs font-medium text-white shadow-lg md:bottom-6 dark:bg-white dark:text-slate-900">
          {toast}
        </div>
      )}
    </div>
  );
}

export default App;
