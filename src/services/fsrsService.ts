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

export function createScheduler(settings: Pick<AppSettings, 'requestRetention' | 'enableFuzz'>) {
  const retention = Math.min(0.99, Math.max(0.7, settings.requestRetention || 0.9));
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

export function formatInterval(targetMs: number, nowMs: number): string {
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
  settings: Pick<AppSettings, 'requestRetention' | 'enableFuzz'>,
  nowMs: number = Date.now(),
): RatingPreview[] {
  const scheduler = createScheduler(settings);
  const now = new Date(nowMs);
  const scheduling = scheduler.repeat(toTsFsrsCard(state), now);

  return ([1, 2, 3, 4] as ReviewRating[]).map((rating) => {
    const result = scheduling[RATING_MAP[rating]];
    const nextDue = result.card.due.getTime();
    return {
      rating,
      label: RATING_LABELS[rating],
      intervalText: formatInterval(nextDue, nowMs),
      nextDue,
    };
  });
}

export function applyRating(
  state: FSRSCardState,
  rating: ReviewRating,
  settings: Pick<AppSettings, 'requestRetention' | 'enableFuzz'>,
  nowMs: number = Date.now(),
): {
  nextState: FSRSCardState;
  elapsedDays: number;
  scheduledDays: number;
} {
  const scheduler = createScheduler(settings);
  const now = new Date(nowMs);
  const result = scheduler.next(toTsFsrsCard(state), now, RATING_MAP[rating]);
  return {
    nextState: fromTsFsrsCard(result.card),
    elapsedDays: result.log.elapsed_days,
    scheduledDays: result.log.scheduled_days,
  };
}

export function getRetrievability(
  state: FSRSCardState,
  settings: Pick<AppSettings, 'requestRetention' | 'enableFuzz'>,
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
