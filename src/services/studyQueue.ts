import type {
  AppSettings,
  Card,
  Deck,
  DeckStats,
  DeckTreeNode,
  Note,
  Revlog,
  StudyCardItem,
} from '../types/models';
import { getActiveDecks, getDeckMap, getDeckPath, getDescendantDeckIds } from './deckTree';
import { getRetrievability, isLearningState, isNewState, isReviewState } from './fsrsService';

/**
 * 学習日の開始時刻（dayStartHour 時）を返す
 */
export function getStudyDayStart(nowMs: number, dayStartHour = 4): number {
  const d = new Date(nowMs);
  if (d.getHours() < dayStartHour) {
    d.setDate(d.getDate() - 1);
  }
  d.setHours(dayStartHour, 0, 0, 0);
  return d.getTime();
}

/**
 * 学習日の終了時刻（翌日の dayStartHour 時）を返す
 */
export function getStudyDayEnd(nowMs: number, dayStartHour = 4): number {
  return getStudyDayStart(nowMs, dayStartHour) + 86_400_000;
}

export function getStudyDayKey(timestampMs: number, dayStartHour = 4): string {
  const d = new Date(getStudyDayStart(timestampMs, dayStartHour));
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * 連続学習日数（ストリーク）を計算
 */
export function calculateStreakDays(
  revlogs: Revlog[],
  nowMs: number,
  dayStartHour = 4,
): number {
  if (revlogs.length === 0) return 0;
  const studiedDays = new Set<string>();
  for (const r of revlogs) {
    studiedDays.add(getStudyDayKey(r.reviewedAt, dayStartHour));
  }

  let streak = 0;
  const todayStart = getStudyDayStart(nowMs, dayStartHour);
  const todayKey = getStudyDayKey(todayStart, dayStartHour);
  // 今日まだ学習していない場合でも昨日まで続いていれば維持表示
  let cursor = studiedDays.has(todayKey) ? todayStart : todayStart - 86_400_000;

  while (studiedDays.has(getStudyDayKey(cursor, dayStartHour))) {
    streak += 1;
    cursor -= 86_400_000;
  }
  return streak;
}

/**
 * 今日のサマリー統計を計算
 */
export interface TodaySummary {
  newToday: number;
  reviewToday: number;
  learningDueToday: number;
  studiedCardsToday: number;
  studyTimeMsToday: number;
  streakDays: number;
}

export function computeTodaySummary(
  decks: Deck[],
  cards: Card[],
  revlogs: Revlog[],
  settings: AppSettings,
  nowMs: number = Date.now(),
): TodaySummary {
  const dayStart = getStudyDayStart(nowMs, settings.dayStartHour);
  const dayEnd = getStudyDayEnd(nowMs, settings.dayStartHour);

  const todayLogs = revlogs.filter((r) => r.reviewedAt >= dayStart && r.reviewedAt < dayEnd);
  const newReviewedCardIdsToday = new Set<string>();
  const reviewReviewedCardIdsToday = new Set<string>();
  let studyTimeMsToday = 0;

  for (const log of todayLogs) {
    studyTimeMsToday += Math.min(log.durationMs, 120_000); // 放置対策で1問上限2分換算
    if (log.state === 0) {
      newReviewedCardIdsToday.add(log.cardId);
    } else if (log.state === 2) {
      reviewReviewedCardIdsToday.add(log.cardId);
    }
  }

  const activeDeckIds = new Set(getActiveDecks(decks).map((d) => d.id));
  const activeCards = cards.filter(
    (c) => c.deletedAt === null && !c.suspended && activeDeckIds.has(c.deckId),
  );

  let rawNew = 0;
  let learningDue = 0;
  let rawReviewDue = 0;

  for (const c of activeCards) {
    if (isNewState(c.fsrs.state)) {
      rawNew += 1;
    } else if (isLearningState(c.fsrs.state)) {
      if (c.fsrs.due <= dayEnd) learningDue += 1;
    } else if (isReviewState(c.fsrs.state)) {
      if (c.fsrs.due <= dayEnd) rawReviewDue += 1;
    }
  }

  const newRemaining = Math.max(0, settings.dailyNewLimit - newReviewedCardIdsToday.size);
  const reviewRemaining = Math.max(0, settings.dailyReviewLimit - reviewReviewedCardIdsToday.size);

  return {
    newToday: Math.min(rawNew, newRemaining),
    reviewToday: Math.min(rawReviewDue, reviewRemaining),
    learningDueToday: learningDue,
    studiedCardsToday: todayLogs.length,
    studyTimeMsToday,
    streakDays: calculateStreakDays(revlogs, nowMs, settings.dayStartHour),
  };
}

/**
 * 階層デッキツリーと各デッキの進捗統計を構築
 */
export function buildDeckTree(
  decks: Deck[],
  cards: Card[],
  revlogs: Revlog[],
  settings: AppSettings,
  nowMs: number = Date.now(),
): DeckTreeNode[] {
  const activeDecks = getActiveDecks(decks);
  const deckMap = getDeckMap(activeDecks);
  const dayStart = getStudyDayStart(nowMs, settings.dayStartHour);
  const dayEnd = getStudyDayEnd(nowMs, settings.dayStartHour);

  // 今日のログをデッキ別に集計
  const todayReviewedCountByDeck = new Map<string, number>();
  const todayNewCountByDeck = new Map<string, Set<string>>();
  const todayReviewCountByDeck = new Map<string, Set<string>>();

  for (const r of revlogs) {
    if (r.reviewedAt < dayStart || r.reviewedAt >= dayEnd) continue;
    todayReviewedCountByDeck.set(r.deckId, (todayReviewedCountByDeck.get(r.deckId) ?? 0) + 1);
    if (r.state === 0) {
      const s = todayNewCountByDeck.get(r.deckId) ?? new Set<string>();
      s.add(r.cardId);
      todayNewCountByDeck.set(r.deckId, s);
    } else if (r.state === 2) {
      const s = todayReviewCountByDeck.get(r.deckId) ?? new Set<string>();
      s.add(r.cardId);
      todayReviewCountByDeck.set(r.deckId, s);
    }
  }

  // 直接所属するカード集計
  const cardsByDeck = new Map<string, Card[]>();
  for (const c of cards) {
    if (c.deletedAt !== null) continue;
    const list = cardsByDeck.get(c.deckId) ?? [];
    list.push(c);
    cardsByDeck.set(c.deckId, list);
  }

  const childrenByParent = new Map<string | null, Deck[]>();
  for (const d of activeDecks) {
    const key = d.parentId && deckMap.has(d.parentId) ? d.parentId : null;
    const list = childrenByParent.get(key) ?? [];
    list.push(d);
    childrenByParent.set(key, list);
  }

  const buildNode = (deck: Deck, depth: number): DeckTreeNode => {
    const childDecks = childrenByParent.get(deck.id) ?? [];
    const children = childDecks.map((cd) => buildNode(cd, depth + 1));

    const ownCards = cardsByDeck.get(deck.id) ?? [];
    let totalCards = 0;
    let suspendedCards = 0;
    let newTotal = 0;
    let dueLearning = 0;
    let rawDueReview = 0;
    let masteredCards = 0;
    let startedCards = 0;

    for (const c of ownCards) {
      if (c.suspended) {
        suspendedCards += 1;
        continue;
      }
      totalCards += 1;
      if (isNewState(c.fsrs.state)) {
        newTotal += 1;
      } else {
        startedCards += 1;
        if (isLearningState(c.fsrs.state)) {
          if (c.fsrs.due <= dayEnd) dueLearning += 1;
        } else if (isReviewState(c.fsrs.state)) {
          if (c.fsrs.due <= dayEnd) rawDueReview += 1;
          if (c.fsrs.scheduled_days >= 21) masteredCards += 1;
        }
      }
    }

    let reviewedToday = todayReviewedCountByDeck.get(deck.id) ?? 0;
    let newDoneToday = todayNewCountByDeck.get(deck.id)?.size ?? 0;
    let reviewDoneToday = todayReviewCountByDeck.get(deck.id)?.size ?? 0;

    for (const child of children) {
      totalCards += child.stats.totalCards;
      suspendedCards += child.stats.suspendedCards;
      newTotal += child.stats.newTotal;
      dueLearning += child.stats.dueLearning;
      rawDueReview += child.stats.dueReview;
      masteredCards += child.stats.masteredCards;
      reviewedToday += child.stats.reviewedToday;
      startedCards += Math.max(0, child.stats.totalCards - child.stats.newTotal);
      // 子で消化された分も反映
      const subIds = getDescendantDeckIds(activeDecks, child.deck.id);
      for (const sid of subIds) {
        newDoneToday += todayNewCountByDeck.get(sid)?.size ?? 0;
        reviewDoneToday += todayReviewCountByDeck.get(sid)?.size ?? 0;
      }
    }

    const newLimit = deck.newLimitOverride ?? settings.dailyNewLimit;
    const reviewLimit = deck.reviewLimitOverride ?? settings.dailyReviewLimit;

    const newToday = Math.min(newTotal, Math.max(0, newLimit - newDoneToday));
    const dueReview = Math.min(rawDueReview, Math.max(0, reviewLimit - reviewDoneToday));
    const progressPercent =
      totalCards === 0 ? 0 : Math.round((startedCards / totalCards) * 100);

    const stats: DeckStats = {
      totalCards,
      suspendedCards,
      newTotal,
      newToday,
      dueLearning,
      dueReview,
      reviewedToday,
      masteredCards,
      progressPercent,
    };

    return {
      deck,
      children,
      depth,
      path: getDeckPath(deck.id, deckMap),
      stats,
    };
  };

  return (childrenByParent.get(null) ?? []).map((d) => buildNode(d, 0));
}

/**
 * 学習キューを生成（親デッキ指定時は配下すべてを集約）
 */
export function buildStudyQueue(
  decks: Deck[],
  notes: Note[],
  cards: Card[],
  revlogs: Revlog[],
  settings: AppSettings,
  targetDeckId: string | null, // null なら全デッキ
  nowMs: number = Date.now(),
): StudyCardItem[] {
  const activeDecks = getActiveDecks(decks);
  const deckMap = getDeckMap(activeDecks);
  const allowedDeckIds = targetDeckId
    ? getDescendantDeckIds(activeDecks, targetDeckId)
    : new Set(activeDecks.map((d) => d.id));

  const targetDeck = targetDeckId ? deckMap.get(targetDeckId) : undefined;
  const newLimit = targetDeck?.newLimitOverride ?? settings.dailyNewLimit;
  const reviewLimit = targetDeck?.reviewLimitOverride ?? settings.dailyReviewLimit;

  const dayStart = getStudyDayStart(nowMs, settings.dayStartHour);
  const dayEnd = getStudyDayEnd(nowMs, settings.dayStartHour);

  const todayNewDone = new Set<string>();
  const todayReviewDone = new Set<string>();
  for (const r of revlogs) {
    if (r.reviewedAt < dayStart || r.reviewedAt >= dayEnd) continue;
    if (!allowedDeckIds.has(r.deckId)) continue;
    if (r.state === 0) todayNewDone.add(r.cardId);
    if (r.state === 2) todayReviewDone.add(r.cardId);
  }

  const remainingNew = Math.max(0, newLimit - todayNewDone.size);
  const remainingReview = Math.max(0, reviewLimit - todayReviewDone.size);

  const noteMap = new Map<string, Note>();
  for (const n of notes) {
    if (n.deletedAt === null) noteMap.set(n.id, n);
  }

  const learningItems: StudyCardItem[] = [];
  const reviewItems: StudyCardItem[] = [];
  const newItems: StudyCardItem[] = [];

  for (const card of cards) {
    if (card.deletedAt !== null || card.suspended) continue;
    if (!allowedDeckIds.has(card.deckId)) continue;
    const note = noteMap.get(card.noteId);
    if (!note) continue;

    const item: StudyCardItem = {
      card,
      note,
      deckPath: getDeckPath(card.deckId, deckMap),
      queueType: isNewState(card.fsrs.state)
        ? 'new'
        : isLearningState(card.fsrs.state)
          ? 'learning'
          : 'review',
      retrievability: getRetrievability(card.fsrs, settings, nowMs),
    };

    if (item.queueType === 'learning') {
      if (card.fsrs.due <= dayEnd) {
        learningItems.push(item);
      }
    } else if (item.queueType === 'review') {
      if (card.fsrs.due <= dayEnd) {
        reviewItems.push(item);
      }
    } else {
      newItems.push(item);
    }
  }

  // 学習中: due が早い順
  learningItems.sort((a, b) => a.card.fsrs.due - b.card.fsrs.due);

  // 復習: 苦手優先オプションが有効なら lapses / difficulty / 期限超過を優先
  if (settings.prioritizeHardCards) {
    reviewItems.sort((a, b) => {
      const aLapses = a.card.fsrs.lapses;
      const bLapses = b.card.fsrs.lapses;
      if (aLapses !== bLapses) return bLapses - aLapses;
      const aDiff = a.card.fsrs.difficulty;
      const bDiff = b.card.fsrs.difficulty;
      if (Math.abs(aDiff - bDiff) > 0.5) return bDiff - aDiff;
      return a.card.fsrs.due - b.card.fsrs.due;
    });
  } else {
    reviewItems.sort((a, b) => a.card.fsrs.due - b.card.fsrs.due);
  }

  // 新規: 作成順
  newItems.sort((a, b) => a.card.createdAt - b.card.createdAt || a.card.ordinal - b.card.ordinal);

  const selectedReview = reviewItems.slice(0, remainingReview);
  const selectedNew = newItems.slice(0, remainingNew);

  // 優先順: 期限到来中の学習ステップ → 復習 → 新規 → まだ今日中の学習ステップ
  const dueNowLearning = learningItems.filter((i) => i.card.fsrs.due <= nowMs);
  const upcomingLearning = learningItems.filter((i) => i.card.fsrs.due > nowMs);

  return [...dueNowLearning, ...selectedReview, ...selectedNew, ...upcomingLearning];
}
