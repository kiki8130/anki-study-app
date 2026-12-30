import {
  createEmptyCard,
  fsrs,
  generatorParameters,
  Rating,
  State,
  type Card as TsFsrsCard,
  type Grade,
} from 'ts-fsrs';
import type {
  AppSettings,
  CardState,
  FSRSCardState,
  RatingPreview,
  ReviewRating,
} from '../types/models';

type SchedulerSettings = Pick<AppSettings, 'requestRetention' | 'enableFuzz'> &
  Partial<Pick<AppSettings, 'dayStartHour'>>;

/**
 * Ankiの復習カードは「評価時刻から24時間後」ではなく、学習日境界を
 * 基準に日単位で期限を持つ。学習中の分・時間単位のステップはそのままにし、
 * 日数が付いた予定だけを同じ日付基準へそろえる。
 */
function getStudyDayStart(nowMs: number, dayStartHour = 4): number {
  const d = new Date(nowMs);
  const hour = Math.min(23, Math.max(0, dayStartHour));
  if (d.getHours() < hour) {
    d.setDate(d.getDate() - 1);
  }
  d.setHours(hour, 0, 0, 0);
  return d.getTime();
}

function normalizeDailyDue(
  nowMs: number,
  originalDueMs: number,
  scheduledDays: number,
  dayStartHour = 4,
): number {
  if (!Number.isFinite(scheduledDays) || scheduledDays < 1) return originalDueMs;
  const due = new Date(getStudyDayStart(nowMs, dayStartHour));
  due.setDate(due.getDate() + Math.round(scheduledDays));
  return due.getTime();
}

export const RATING_LABELS: Record<ReviewRating, string> = {
  1: 'もう一度',
  2: '難しい',
  3: '普通',
  4: '簡単',
};

export const RATING_SHORT_EN: Record<ReviewRating, string> = {
  1: 'Again',
  2: 'Hard',
  3: 'Good',
  4: 'Easy',
};

export function createScheduler(settings: SchedulerSettings) {
  // UIでは100%まで選べる。FSRS計算では1.0による極端な値を避けるため、内部値のみ0.999に丸める。
  const retention = Math.min(0.999, Math.max(0.7, settings.requestRetention || 0.9));
  const params = generatorParameters({
    request_retention: retention,
    enable_fuzz: settings.enableFuzz ?? true,
    enable_short_term: true,
    maximum_interval: 36500,
  });
  return fsrs(params);
}

export function toTsFsrsCard(state: FSRSCardState): TsFsrsCard {
  return {
    due: new Date(state.due),
    stability: state.stability,
    difficulty: state.difficulty,
    elapsed_days: state.elapsed_days,
    scheduled_days: state.scheduled_days,
    learning_steps: state.learning_steps,
    reps: state.reps,
    lapses: state.lapses,
    state: state.state as State,
    last_review: state.last_review ? new Date(state.last_review) : undefined,
  };
}

export function fromTsFsrsCard(card: TsFsrsCard): FSRSCardState {
  return {
    due: card.due.getTime(),
    stability: card.stability,
    difficulty: card.difficulty,
    elapsed_days: card.elapsed_days,
    scheduled_days: card.scheduled_days,
    learning_steps: card.learning_steps,
    reps: card.reps,
    lapses: card.lapses,
    state: card.state as CardState,
    last_review: card.last_review ? card.last_review.getTime() : undefined,
  };
}

export function createNewFSRSState(nowMs: number = Date.now()): FSRSCardState {
  return fromTsFsrsCard(createEmptyCard(new Date(nowMs)));
}

function formatDayInterval(diffDay: number): string {
  if (diffDay < 30) {
    return `${Math.max(1, Math.round(diffDay))}日`;
  }
  const diffMonth = diffDay / 30.4375;
  if (diffMonth < 12) {
    return `${diffMonth < 10 ? diffMonth.toFixed(1) : Math.round(diffMonth)}か月`;
  }
  const diffYear = diffDay / 365.25;
  return `${diffYear < 10 ? diffYear.toFixed(1) : Math.round(diffYear)}年`;
}

export function formatInterval(
  targetMs: number,
  nowMs: number,
  scheduledDays?: number,
): string {
  // 日単位の予定は、実時間の差ではなくAnkiと同じscheduled_daysを表示する。
  if (Number.isFinite(scheduledDays) && scheduledDays! >= 1) {
    return formatDayInterval(scheduledDays!);
  }

  const diffSec = Math.max(0, Math.round((targetMs - nowMs) / 1000));
  if (diffSec < 60) {
    return `${Math.max(1, diffSec)}秒`;
  }
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) {
    return `${diffMin}分`;
  }
  const diffHour = diffSec / 3600;
  if (diffHour < 24) {
    return `${Math.round(diffHour)}時間`;
  }
  const diffDay = diffSec / 86400;
  if (diffDay < 30) {
    return `${Math.round(diffDay)}日`;
  }
  const diffMonth = diffDay / 30.4375;
  if (diffMonth < 12) {
    return `${diffMonth < 10 ? diffMonth.toFixed(1) : Math.round(diffMonth)}か月`;
  }
  const diffYear = diffDay / 365.25;
  return `${diffYear < 10 ? diffYear.toFixed(1) : Math.round(diffYear)}年`;
}

const RATING_MAP: Record<ReviewRating, Grade> = {
  1: Rating.Again,
  2: Rating.Hard,
  3: Rating.Good,
  4: Rating.Easy,
};

export function previewRatings(
  state: FSRSCardState,
  settings: SchedulerSettings,
  nowMs: number = Date.now(),
): RatingPreview[] {
  const scheduler = createScheduler(settings);
  const now = new Date(nowMs);
  const scheduling = scheduler.repeat(toTsFsrsCard(state), now);

  return ([1, 2, 3, 4] as ReviewRating[]).map((rating) => {
    const result = scheduling[RATING_MAP[rating]];
    const scheduledDays = result.card.scheduled_days;
    const nextDue = normalizeDailyDue(
      nowMs,
      result.card.due.getTime(),
      scheduledDays,
      settings.dayStartHour,
    );
    return {
      rating,
      label: RATING_LABELS[rating],
      intervalText: formatInterval(nextDue, nowMs, scheduledDays),
      nextDue,
    };
  });
}

export function applyRating(
  state: FSRSCardState,
  rating: ReviewRating,
  settings: SchedulerSettings,
  nowMs: number = Date.now(),
): {
  nextState: FSRSCardState;
  elapsedDays: number;
  scheduledDays: number;
} {
  const scheduler = createScheduler(settings);
  const now = new Date(nowMs);
  const result = scheduler.next(toTsFsrsCard(state), now, RATING_MAP[rating]);
  const scheduledDays = result.card.scheduled_days;
  const nextState = fromTsFsrsCard(result.card);
  if (scheduledDays >= 1) {
    nextState.due = normalizeDailyDue(
      nowMs,
      nextState.due,
      scheduledDays,
      settings.dayStartHour,
    );
  }
  return {
    nextState,
    elapsedDays: result.log.elapsed_days,
    scheduledDays,
  };
}

export function getRetrievability(
  state: FSRSCardState,
  settings: SchedulerSettings,
  nowMs: number = Date.now(),
): number | null {
  if (state.state === State.New || !state.last_review) return null;
  const scheduler = createScheduler(settings);
  const val = scheduler.get_retrievability(toTsFsrsCard(state), new Date(nowMs), false);
  return typeof val === 'number' && Number.isFinite(val) ? val : null;
}

export function isNewState(state: CardState): boolean {
  return state === State.New;
}

export function isLearningState(state: CardState): boolean {
  return state === State.Learning || state === State.Relearning;
}

export function isReviewState(state: CardState): boolean {
  return state === State.Review;
}
