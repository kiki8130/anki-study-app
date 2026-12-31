import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Eye,
  Info,
  Pencil,
  Undo2,
} from 'lucide-react';
import { db, generateId } from '../db/database';
import type {
  AppSettings,
  Card,
  Deck,
  FSRSCardState,
  Note,
  ReviewRating,
  Revlog,
} from '../types/models';
import { buildStudyQueue } from '../services/studyQueue';
import {
  applyRating,
  previewRatings,
  RATING_SHORT_EN,
} from '../services/fsrsService';
import { getDeckMap, getDeckPath } from '../services/deckTree';
import { RichContent } from '../components/RichContent';

interface StudyPageProps {
  decks: Deck[];
  notes: Note[];
  cards: Card[];
  revlogs: Revlog[];
  settings: AppSettings;
  targetDeckId: string | null;
  onExit: () => void;
  onEditNote: (noteId: string) => void;
  onNotify: (msg: string) => void;
}

interface UndoEntry {
  cardId: string;
  prevFsrs: FSRSCardState;
  revlogId: string;
}

const RATING_STYLES: Record<ReviewRating, string> = {
  1: 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300 dark:hover:bg-red-950/70',
  2: 'border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300 dark:hover:bg-amber-950/70',
  3: 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300 dark:hover:bg-emerald-950/70',
  4: 'border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-300 dark:hover:bg-blue-950/70',
};

export function StudyPage({
  decks,
  notes,
  cards,
  revlogs,
  settings,
  targetDeckId,
  onExit,
  onEditNote,
  onNotify,
}: StudyPageProps) {
  const [showAnswer, setShowAnswer] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const [sessionCount, setSessionCount] = useState(0);
  const [undoStack, setUndoStack] = useState<UndoEntry[]>([]);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const cardShownAtRef = useRef<number>(Date.now());
  const ratingLockRef = useRef(false);
  const undoLockRef = useRef(false);

  const deckMap = useMemo(() => getDeckMap(decks), [decks]);
  const targetDeckTitle = targetDeckId
    ? getDeckPath(targetDeckId, deckMap)
    : 'すべてのデッキ';

  const queue = useMemo(
    () => buildStudyQueue(decks, notes, cards, revlogs, settings, targetDeckId, nowTick),
    [decks, notes, cards, revlogs, settings, targetDeckId, nowTick],
  );

  const current = queue[0] ?? null;

  // カード切替時に表面表示・タイマーリセット
  useEffect(() => {
    setShowAnswer(false);
    cardShownAtRef.current = Date.now();
    ratingLockRef.current = false;
  }, [current?.card.id]);

  // 学習中ステップの待機カードがある場合、定期的に時計更新
  useEffect(() => {
    if (current) return;
    const timer = window.setInterval(() => setNowTick(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, [current]);

  const previews = useMemo(() => {
    if (!current) return [];
    return previewRatings(current.card.fsrs, settings, Date.now());
  }, [current, settings, showAnswer]);

  const handleReveal = useCallback(() => {
    if (!current || showAnswer) return;
    setShowAnswer(true);
  }, [current, showAnswer]);

  const handleRate = useCallback(
    async (rating: ReviewRating) => {
      if (!current || !showAnswer || ratingLockRef.current) return;
      ratingLockRef.current = true;
      const now = Date.now();
      const durationMs = Math.max(200, Math.min(300_000, now - cardShownAtRef.current));
      const prevFsrs = { ...current.card.fsrs };

      const { nextState, elapsedDays, scheduledDays } = applyRating(
        current.card.fsrs,
        rating,
        settings,
        now,
      );

      const revlog: Revlog = {
        id: generateId(),
        cardId: current.card.id,
        deckId: current.card.deckId,
        rating,
        state: prevFsrs.state,
        due: prevFsrs.due,
        stability: nextState.stability,
        difficulty: nextState.difficulty,
        elapsedDays,
        scheduledDays,
        durationMs,
        reviewedAt: now,
      };

      try {
        await db.transaction('rw', [db.cards, db.revlogs], async () => {
          await db.cards.update(current.card.id, {
            fsrs: nextState,
            updatedAt: now,
          });
          await db.revlogs.add(revlog);
        });

        setUndoStack((prev) => [
          ...prev.slice(-19),
          { cardId: current.card.id, prevFsrs, revlogId: revlog.id },
        ]);
        setSessionCount((c) => c + 1);
        setNowTick(now);
        setShowAnswer(false);
      } catch (err) {
        onNotify(err instanceof Error ? `回答の保存に失敗しました: ${err.message}` : '回答の保存に失敗しました');
      } finally {
        // DB保存に失敗した場合も、再試行できるよう必ず解除する。
        ratingLockRef.current = false;
      }
    },
    [current, showAnswer, settings, onNotify],
  );

  const handleUndo = useCallback(async () => {
    if (undoLockRef.current) return;
    const last = undoStack[undoStack.length - 1];
    if (!last) return;
    undoLockRef.current = true;
    try {
      await db.transaction('rw', [db.cards, db.revlogs], async () => {
        await db.cards.update(last.cardId, {
          fsrs: last.prevFsrs,
          updatedAt: Date.now(),
        });
        await db.revlogs.delete(last.revlogId);
      });
      setUndoStack((prev) => prev.slice(0, -1));
      setSessionCount((c) => Math.max(0, c - 1));
      setNowTick(Date.now());
      setShowAnswer(false);
      onNotify('直前の回答を取り消しました');
    } catch (err) {
      onNotify(err instanceof Error ? `回答の取り消しに失敗しました: ${err.message}` : '回答の取り消しに失敗しました');
    } finally {
      undoLockRef.current = false;
    }
  }, [undoStack, onNotify]);

  // キーボード操作（Space/Enterで表示、1〜4で評価、Ctrl+Zで取り消し）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        void handleUndo();
        return;
      }

      if (!current) return;

      if (!showAnswer && (e.code === 'Space' || e.key === 'Enter')) {
        e.preventDefault();
        handleReveal();
        return;
      }

      if (showAnswer && ['1', '2', '3', '4'].includes(e.key)) {
        e.preventDefault();
        void handleRate(Number(e.key) as ReviewRating);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [current, showAnswer, handleReveal, handleRate, handleUndo]);

  // 双方向・穴埋めカードの表示面決定
  const isCloze = current?.note.noteType === 'cloze';
  const isReversed = current?.note.noteType === 'bidirectional' && current.card.ordinal === 1;
  const frontText = current ? (isReversed ? current.note.back : current.note.front) : '';
  const backText = current
    ? isCloze
      ? current.note.back
      : isReversed
        ? current.note.front
        : current.note.back
    : '';

  const counts = useMemo(() => {
    let n = 0;
    let l = 0;
    let r = 0;
    for (const item of queue) {
      if (item.queueType === 'new') n++;
      else if (item.queueType === 'learning') l++;
      else r++;
    }
    return { n, l, r };
  }, [queue]);

  return (
    <div className="flex min-h-dvh flex-col bg-[var(--bg-base)]">
      {/* ミニマルヘッダー */}
      <header className="sticky top-0 z-10 flex items-center justify-between border-b border-[var(--border-color)] bg-[var(--bg-surface)]/95 px-3 py-2.5 backdrop-blur-sm sm:px-6">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={onExit}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[var(--text-secondary)] transition hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
            aria-label="ホームへ戻る"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold text-[var(--text-primary)]">
              {targetDeckTitle}
            </div>
            <div className="flex items-center gap-2.5 text-[11px] font-semibold tabular-nums">
              <span className="text-blue-600 dark:text-blue-400">新規 {counts.n}</span>
              <span className="text-amber-600 dark:text-amber-400">学習 {counts.l}</span>
              <span className="text-emerald-600 dark:text-emerald-400">復習 {counts.r}</span>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <span className="mr-1 hidden text-xs text-[var(--text-muted)] sm:inline">
            セッション {sessionCount} 枚
          </span>
          <button
            type="button"
            onClick={handleUndo}
            disabled={undoStack.length === 0}
            className="flex h-9 w-9 items-center justify-center rounded-xl text-[var(--text-secondary)] transition hover:bg-[var(--bg-subtle)] disabled:opacity-30"
            title="1つ前の回答を取り消し (Ctrl+Z)"
            aria-label="取り消し"
          >
            <Undo2 className="h-4 w-4" />
          </button>
          {current && (
            <>
              <button
                type="button"
                onClick={() => setShowInfo((v) => !v)}
                className={`flex h-9 w-9 items-center justify-center rounded-xl transition ${
                  showInfo
                    ? 'bg-blue-50 text-blue-600 dark:bg-blue-950/50 dark:text-blue-400'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                }`}
                title="FSRSカード情報を表示"
                aria-label="カード情報"
              >
                <Info className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => onEditNote(current.note.id)}
                className="flex h-9 w-9 items-center justify-center rounded-xl text-[var(--text-secondary)] transition hover:bg-[var(--bg-subtle)]"
                title="このカードを編集"
                aria-label="カード編集"
              >
                <Pencil className="h-4 w-4" />
              </button>
            </>
          )}
        </div>
      </header>

      {/* メイン学習領域 */}
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center px-4 py-6">
        {!current ? (
          <div className="rounded-3xl border border-[var(--border-color)] bg-[var(--bg-surface)] p-10 text-center shadow-xs">
            <CheckCircle2 className="mx-auto h-14 w-14 text-emerald-500" />
            <h2 className="mt-4 text-xl font-bold text-[var(--text-primary)]">
              本日の学習は完了しました
            </h2>
            <p className="mt-2 text-sm text-[var(--text-muted)]">
              このセッションで {sessionCount} 枚学習しました。お疲れさまでした！
            </p>
            <button
              type="button"
              onClick={onExit}
              className="mt-6 rounded-xl bg-blue-600 px-6 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-700"
            >
              ホームへ戻る
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {/* FSRSメタ情報（任意トグル） */}
            {showInfo && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] px-4 py-2.5 text-xs text-[var(--text-secondary)]">
                <span>
                  安定性: <strong className="text-[var(--text-primary)]">{current.card.fsrs.stability.toFixed(1)}日</strong>
                </span>
                <span>
                  難易度: <strong className="text-[var(--text-primary)]">{current.card.fsrs.difficulty.toFixed(2)}</strong>
                </span>
                <span>
                  想起確率:{' '}
                  <strong className="text-[var(--text-primary)]">
                    {current.retrievability !== null
                      ? `${Math.round(current.retrievability * 100)}%`
                      : '新規'}
                  </strong>
                </span>
                <span>
                  復習回数: <strong className="text-[var(--text-primary)]">{current.card.fsrs.reps}</strong>
                </span>
                <span>
                  忘却: <strong className="text-[var(--text-primary)]">{current.card.fsrs.lapses}</strong>
                </span>
              </div>
            )}

            {/* カード本体（タップで裏面表示） */}
            <div
              onClick={() => !showAnswer && handleReveal()}
              className={`min-h-[300px] rounded-3xl border border-[var(--border-color)] bg-[var(--bg-surface)] p-6 shadow-sm transition sm:min-h-[360px] sm:p-10 ${
                !showAnswer ? 'cursor-pointer hover:border-blue-300 dark:hover:border-blue-800' : ''
              }`}
            >
              {/* カード上部バッジ */}
              <div className="mb-6 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
                <span className="truncate">{current.deckPath}</span>
                <div className="flex items-center gap-1.5">
                  {current.note.noteType === 'bidirectional' && (
                    <span className="rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-medium">
                      {isReversed ? '裏 → 表' : '表 → 裏'}
                    </span>
                  )}
                  {current.card.fsrs.lapses > 0 && (
                    <span className="rounded-md bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-600 dark:bg-red-950/50 dark:text-red-400">
                      苦手（忘却{current.card.fsrs.lapses}）
                    </span>
                  )}
                </div>
              </div>

              {/* 表面 */}
              <div className="text-center text-xl font-medium text-[var(--text-primary)] sm:text-2xl">
                {isCloze && current ? (
                  <RichContent
                    html={current.note.front}
                    clozeMode={showAnswer ? 'back' : 'front'}
                    clozeOrdinal={current.card.ordinal}
                  />
                ) : (
                  <RichContent html={frontText} />
                )}
              </div>

              {/* 裏面 */}
              {showAnswer ? (
                <div className="mt-8 border-t border-[var(--border-color)] pt-8">
                  {(!isCloze || backText) && (
                    <div className="text-center text-xl font-semibold text-blue-700 dark:text-blue-300 sm:text-2xl">
                      <RichContent html={backText} />
                    </div>
                  )}
                  {current.note.extra && (
                    <div className="mt-6 rounded-2xl bg-[var(--bg-subtle)]/70 p-4 text-sm leading-relaxed text-[var(--text-secondary)]">
                      <RichContent html={current.note.extra} />
                    </div>
                  )}
                  {current.note.tags.length > 0 && (
                    <div className="mt-5 flex flex-wrap justify-center gap-1.5">
                      {current.note.tags.map((tag) => (
                        <span
                          key={tag}
                          className="rounded-full border border-[var(--border-color)] px-2.5 py-0.5 text-[11px] text-[var(--text-muted)]"
                        >
                          #{tag}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="mt-12 text-center text-xs text-[var(--text-muted)]">
                  タップ / クリック または <kbd className="rounded border border-[var(--border-color)] bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[11px]">Space</kbd> で解答を表示
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      {/* 下部固定アクションバー（片手操作しやすい高さ） */}
      {current && (
        <footer className="pb-safe sticky bottom-0 border-t border-[var(--border-color)] bg-[var(--bg-surface)]/95 px-4 pt-3 backdrop-blur-sm">
          <div className="mx-auto max-w-3xl">
            {!showAnswer ? (
              <button
                type="button"
                onClick={handleReveal}
                className="flex w-full items-center justify-center gap-2 rounded-2xl bg-blue-600 py-4 text-base font-semibold text-white shadow-sm transition hover:bg-blue-700 active:scale-[0.99]"
              >
                <Eye className="h-5 w-5" />
                答えを表示
              </button>
            ) : (
              <div className="grid grid-cols-4 gap-2 sm:gap-3">
                {previews.map((p) => (
                  <button
                    key={p.rating}
                    type="button"
                    onClick={() => handleRate(p.rating)}
                    className={`flex flex-col items-center justify-center rounded-2xl border px-1 py-3 transition active:scale-[0.97] ${RATING_STYLES[p.rating]}`}
                  >
                    <span className="text-[11px] font-medium opacity-80">
                      {p.intervalText}
                    </span>
                    <span className="mt-0.5 text-sm font-bold sm:text-base">
                      {p.label}
                    </span>
                    <span className="mt-0.5 hidden text-[10px] opacity-65 sm:inline">
                      {RATING_SHORT_EN[p.rating]} ({p.rating})
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </footer>
      )}
    </div>
  );
}
