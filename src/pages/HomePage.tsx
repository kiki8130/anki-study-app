import { BookOpen, Clock, Download, Flame, Play, Plus, Sparkles, CheckCircle2, RotateCcw } from 'lucide-react';
import type { Deck, DeckTreeNode } from '../types/models';
import type { TodaySummary } from '../services/studyQueue';
import { formatStudyDuration } from '../utils/format';
import { DeckTreeView } from '../components/DeckTreeView';

interface HomePageProps {
  summary: TodaySummary;
  deckTree: DeckTreeNode[];
  allDecks: Deck[];
  onStartStudy: (deckId: string | null) => void;
  onAddCard: (deckId?: string) => void;
  onNotify: (msg: string) => void;
}

export function HomePage({
  summary,
  deckTree,
  allDecks,
  onStartStudy,
  onAddCard,
  onNotify,
}: HomePageProps) {
  const totalDue = summary.newToday + summary.learningDueToday + summary.reviewToday;

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6">
      {/* ヘッダー */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[var(--text-primary)]">
            今日の学習
          </h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            忘れかけたタイミングで復習し、確実に長期記憶へ定着させましょう。
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onAddCard()}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] px-4 py-2.5 text-sm font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)]"
          >
            <Plus className="h-4 w-4" /> カード追加
          </button>
          <button
            type="button"
            onClick={() => onStartStudy(null)}
            disabled={totalDue === 0}
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 sm:flex-initial"
          >
            <Play className="h-4 w-4 fill-current" />
            {totalDue > 0 ? `学習を開始する（${totalDue}枚）` : '本日の学習完了'}
          </button>
          <a
            href={`${import.meta.env.BASE_URL}LEAP_音声なし.apkg`}
            download="LEAP_音声なし.apkg"
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2.5 text-xs font-semibold text-blue-700 transition hover:bg-blue-100 dark:border-blue-900/60 dark:bg-blue-950/30 dark:text-blue-300 dark:hover:bg-blue-950/50"
          >
            <Download className="h-3.5 w-3.5" /> LEAPをDL
          </a>
        </div>
      </div>

      {/* サマリーカード */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-surface)] p-4">
          <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-muted)]">
            <Sparkles className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
            今日の新規
          </div>
          <div className="mt-2 text-2xl font-bold tabular-nums text-blue-600 dark:text-blue-400">
            {summary.newToday}
          </div>
        </div>

        <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-surface)] p-4">
          <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-muted)]">
            <RotateCcw className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
            今日の復習
          </div>
          <div className="mt-2 text-2xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
            {summary.reviewToday + summary.learningDueToday}
          </div>
          {summary.learningDueToday > 0 && (
            <div className="mt-0.5 text-[11px] text-amber-600 dark:text-amber-400">
              うち学習中 {summary.learningDueToday}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-surface)] p-4">
          <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-muted)]">
            <CheckCircle2 className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
            学習済み
          </div>
          <div className="mt-2 text-2xl font-bold tabular-nums text-[var(--text-primary)]">
            {summary.studiedCardsToday}
          </div>
        </div>

        <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-surface)] p-4">
          <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-muted)]">
            <Clock className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
            学習時間
          </div>
          <div className="mt-2 text-xl font-bold tabular-nums text-[var(--text-primary)] sm:text-2xl">
            {formatStudyDuration(summary.studyTimeMsToday)}
          </div>
        </div>

        <div className="col-span-2 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-surface)] p-4 sm:col-span-1">
          <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-muted)]">
            <Flame className="h-3.5 w-3.5 text-orange-500" />
            連続学習
          </div>
          <div className="mt-2 text-2xl font-bold tabular-nums text-[var(--text-primary)]">
            {summary.streakDays}
            <span className="ml-1 text-sm font-medium text-[var(--text-muted)]">日</span>
          </div>
        </div>
      </div>

      {/* デッキ一覧 */}
      <section className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-surface)] p-3 sm:p-5">
        <div className="mb-3 flex items-center gap-2 px-2">
          <BookOpen className="h-4 w-4 text-blue-600 dark:text-blue-400" />
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">デッキ一覧</h2>
        </div>

        <DeckTreeView
          nodes={deckTree}
          allDecks={allDecks}
          onStartStudy={(deckId) => onStartStudy(deckId)}
          onAddCard={(deckId) => onAddCard(deckId)}
          onNotify={onNotify}
        />
      </section>
    </div>
  );
}
