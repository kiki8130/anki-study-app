export type NoteType =
  | 'basic'
  | 'bidirectional'
  | 'cloze'
  | 'image_occlusion'
  | 'multiple_choice'
  | 'typing';

export type ReviewRating = 1 | 2 | 3 | 4; // 1: Again, 2: Hard, 3: Good, 4: Easy

export type CardState = 0 | 1 | 2 | 3; // 0: New, 1: Learning, 2: Review, 3: Relearning

export interface FSRSCardState {
  due: number; // epoch ms
  stability: number;
  difficulty: number;
  elapsed_days: number;
  scheduled_days: number;
  learning_steps: number;
  reps: number;
  lapses: number;
  state: CardState;
  last_review?: number; // epoch ms
}

export interface Deck {
  id: string;
  name: string;
  parentId: string | null;
  sortOrder: number;
  description: string;
  newLimitOverride: number | null;
  reviewLimitOverride: number | null;
  isCollapsed: boolean;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface Note {
  id: string;
  deckId: string;
  noteType: NoteType;
  front: string;
  back: string;
  extra: string;
  tags: string[];
  payload?: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface Card {
  id: string;
  noteId: string;
  deckId: string;
  ordinal: number; // 0: 表→裏 / 基本, 1: 裏→表 (双方向)
  suspended: boolean;
  fsrs: FSRSCardState;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface Revlog {
  id: string;
  cardId: string;
  deckId: string;
  rating: ReviewRating;
  state: CardState;
  due: number;
  stability: number;
  difficulty: number;
  elapsedDays: number;
  scheduledDays: number;
  durationMs: number;
  reviewedAt: number;
}

export interface MediaAsset {
  id: string;
  filename: string;
  mimeType: string;
  blob: Blob;
  size: number;
  createdAt: number;
}

export type ThemeMode = 'system' | 'light' | 'dark';

export interface AppSettings {
  requestRetention: number; // 0.70 - 0.99 (初期値 0.90)
  dailyNewLimit: number; // 初期値 20
  dailyReviewLimit: number; // 初期値 200
  dayStartHour: number; // 0 - 12 (初期値 4)
  theme: ThemeMode;
  prioritizeHardCards: boolean;
  enableFuzz: boolean;
  autoBackupEnabled: boolean;
  lastBackupAt: number | null;
  sampleDataCleared: boolean; // サンプルデータ削除済み（一度だけ全削除するためのフラグ）
  initialDataResetVersion: number; // 初期データ全消去マイグレーションのバージョン
  updatedAt: number; // クラウド同期の last-write-wins 用
}

export const DEFAULT_SETTINGS: AppSettings = {
  requestRetention: 0.9,
  dailyNewLimit: 20,
  dailyReviewLimit: 200,
  dayStartHour: 4,
  theme: 'system',
  prioritizeHardCards: true,
  enableFuzz: true,
  autoBackupEnabled: true,
  lastBackupAt: null,
  sampleDataCleared: false,
  initialDataResetVersion: 0,
  updatedAt: 0,
};

export interface DeckTreeNode {
  deck: Deck;
  children: DeckTreeNode[];
  depth: number;
  path: string; // 例: "化学 › 有機化合物 › 炭化水素"
  stats: DeckStats;
}

export interface DeckStats {
  totalCards: number; // 配下含む総カード数（削除済み・停止除く）
  suspendedCards: number;
  newTotal: number;
  newToday: number; // 今日の上限考慮後の残り新規数
  dueLearning: number; // 学習中・再学習中で今すぐ出題対象
  dueReview: number; // 復習期限到来数（上限考慮後）
  reviewedToday: number;
  masteredCards: number; // Reviewかつscheduled_days >= 21
  progressPercent: number; // 学習着手済み割合 or 定着割合
}

export interface StudyCardItem {
  card: Card;
  note: Note;
  deckPath: string;
  queueType: 'learning' | 'review' | 'new';
  retrievability: number | null;
}

export interface RatingPreview {
  rating: ReviewRating;
  label: string;
  intervalText: string;
  nextDue: number;
}
