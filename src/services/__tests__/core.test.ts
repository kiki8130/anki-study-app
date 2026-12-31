import { describe, expect, it, beforeEach } from 'vitest';
import { db } from '../../db/database';
import {
  applyRating,
  createNewFSRSState,
  getRetrievability,
  previewRatings,
} from '../fsrsService';
import {
  canMoveDeck,
  getDeckMap,
  getDeckPath,
  getDescendantDeckIds,
} from '../deckTree';
import {
  buildDeckTree,
  buildStudyQueue,
  calculateStreakDays,
  computeTodaySummary,
} from '../studyQueue';
import {
  createDeck,
  createNoteWithCards,
  permanentlyDeleteNotes,
  restoreNotes,
  softDeleteNotes,
} from '../dataService';
import { DEFAULT_SETTINGS, type Revlog } from '../../types/models';

describe('FSRSスケジューラ (ts-fsrs)', () => {
  it('新規カードに対して4段階の評価プレビューと次回日時を返す', () => {
    const now = new Date('2026-12-30T10:00:00+09:00').getTime();
    const state = createNewFSRSState(now);
    const previews = previewRatings(state, { requestRetention: 0.9, enableFuzz: false }, now);

    expect(previews).toHaveLength(4);
    expect(previews.map((p) => p.rating)).toEqual([1, 2, 3, 4]);
    expect(previews.map((p) => p.label)).toEqual(['もう一度', '難しい', '普通', '簡単']);
    // 簡単(4)の次回日時は もう一度(1) より後
    expect(previews[3].nextDue).toBeGreaterThan(previews[0].nextDue);
  });

  it('目標記憶保持率が高いほど復習間隔が短くなる', () => {
    const now = new Date('2026-12-30T10:00:00+09:00').getTime();
    const base = createNewFSRSState(now);
    const rLow = applyRating(base, 4, { requestRetention: 0.8, enableFuzz: false }, now);
    const rHigh = applyRating(base, 4, { requestRetention: 0.95, enableFuzz: false }, now);

    expect(rHigh.nextState.due).toBeLessThanOrEqual(rLow.nextState.due);
    expect(rHigh.nextState.stability).toBeGreaterThan(0);
    expect(rHigh.nextState.difficulty).toBeGreaterThan(0);
    const ret = getRetrievability(rHigh.nextState, { requestRetention: 0.95, enableFuzz: false }, now + 86_400_000);
    expect(ret).not.toBeNull();
    expect(ret!).toBeGreaterThan(0);
    expect(ret!).toBeLessThanOrEqual(1);
  });

  it('日単位の復習予定を学習日境界にそろえる', () => {
    const now = new Date('2026-12-30T10:00:00+09:00').getTime();
    const state = {
      ...createNewFSRSState(now),
      state: 2 as const,
      due: now,
      stability: 1,
      difficulty: 5,
      elapsed_days: 1,
      scheduled_days: 1,
      reps: 1,
      last_review: now - 86_400_000,
    };

    const result = applyRating(
      state,
      3,
      { requestRetention: 0.9, enableFuzz: false, dayStartHour: 4 },
      now,
    );
    const studyDayStart = new Date('2026-12-30T04:00:00+09:00').getTime();

    expect(result.scheduledDays).toBeGreaterThanOrEqual(1);
    expect(result.nextState.due).toBe(
      studyDayStart + result.scheduledDays * 86_400_000,
    );
  });

  it('分単位の学習ステップは実時間の予定を維持する', () => {
    const now = new Date('2026-12-30T10:00:00+09:00').getTime();
    const previews = previewRatings(
      createNewFSRSState(now),
      { requestRetention: 0.9, enableFuzz: false, dayStartHour: 4 },
      now,
    );

    expect(previews[2].nextDue - now).toBe(10 * 60 * 1000);
    expect(previews[2].intervalText).toBe('10分');
  });
});

describe('階層デッキ・双方向カード・学習キュー', () => {
  beforeEach(async () => {
    await db.decks.clear();
    await db.notes.clear();
    await db.cards.clear();
    await db.revlogs.clear();
    await db.settings.clear();
  });

  it('親子孫デッキのパス構築・子孫収集・循環移動防止が機能する', async () => {
    const chem = await createDeck({ name: '化学' });
    const organic = await createDeck({ name: '有機化合物', parentId: chem.id });
    const alkane = await createDeck({ name: 'アルカン', parentId: organic.id });

    const all = await db.decks.toArray();
    const map = getDeckMap(all);
    expect(getDeckPath(alkane.id, map)).toBe('化学 › 有機化合物 › アルカン');

    const desc = getDescendantDeckIds(all, chem.id);
    expect(desc.has(chem.id)).toBe(true);
    expect(desc.has(organic.id)).toBe(true);
    expect(desc.has(alkane.id)).toBe(true);

    // 自分や子孫への移動は禁止
    expect(canMoveDeck(all, chem.id, alkane.id)).toBe(false);
    expect(canMoveDeck(all, chem.id, chem.id)).toBe(false);
    expect(canMoveDeck(all, alkane.id, chem.id)).toBe(true);
    expect(canMoveDeck(all, alkane.id, null)).toBe(true);
  });

  it('双方向カードは2枚自動生成され、個別のFSRS状態を持つ', async () => {
    const amino = await createDeck({ name: 'アミノ酸' });
    const { cards } = await createNoteWithCards({
      deckId: amino.id,
      noteType: 'bidirectional',
      front: 'グリシン',
      back: 'H₂N-CH₂-COOH',
    });

    expect(cards).toHaveLength(2);
    expect(cards.map((c) => c.ordinal)).toEqual([0, 1]);

    // 片方だけ評価してももう片方は新規のまま
    const now = Date.now();
    const { nextState } = applyRating(cards[0].fsrs, 3, DEFAULT_SETTINGS, now);
    await db.cards.update(cards[0].id, { fsrs: nextState });

    const fresh0 = await db.cards.get(cards[0].id);
    const fresh1 = await db.cards.get(cards[1].id);
    expect(fresh0!.fsrs.reps).toBe(1);
    expect(fresh1!.fsrs.reps).toBe(0);
    expect(fresh1!.fsrs.state).toBe(0);
  });

  it('親デッキ選択時に配下すべてのカードが集約されて出題される', async () => {
    const chem = await createDeck({ name: '化学' });
    const organic = await createDeck({ name: '有機化合物', parentId: chem.id });
    const amino = await createDeck({ name: 'アミノ酸', parentId: organic.id });

    await createNoteWithCards({ deckId: organic.id, noteType: 'basic', front: 'Q1', back: 'A1' });
    await createNoteWithCards({ deckId: amino.id, noteType: 'bidirectional', front: 'Q2', back: 'A2' });

    const [decks, notes, cards, revlogs] = await Promise.all([
      db.decks.toArray(),
      db.notes.toArray(),
      db.cards.toArray(),
      db.revlogs.toArray(),
    ]);

    const queue = buildStudyQueue(decks, notes, cards, revlogs, DEFAULT_SETTINGS, chem.id);
    expect(queue).toHaveLength(3);

    const tree = buildDeckTree(decks, cards, revlogs, DEFAULT_SETTINGS);
    expect(tree[0].stats.totalCards).toBe(3);

    const summary = computeTodaySummary(decks, cards, revlogs, DEFAULT_SETTINGS);
    expect(summary.newToday).toBe(3);
  });

  it('未来の学習予定カードを同じセッションに再表示しない', async () => {
    const deck = await createDeck({ name: '確認用' });
    const { cards } = await createNoteWithCards({
      deckId: deck.id,
      noteType: 'basic',
      front: 'future',
      back: '未来の予定',
    });
    const now = new Date('2026-12-30T10:00:00+09:00').getTime();
    await db.cards.update(cards[0].id, {
      fsrs: {
        ...createNewFSRSState(now),
        state: 1,
        due: now + 86_400_000,
        reps: 1,
        last_review: now,
      },
    });

    const queue = buildStudyQueue(
      [deck],
      await db.notes.toArray(),
      await db.cards.toArray(),
      [],
      DEFAULT_SETTINGS,
      deck.id,
      now,
    );
    expect(queue).toHaveLength(0);
  });

  it('カード管理の一括削除・復元・完全削除がまとめて処理される', async () => {
    const deck = await createDeck({ name: '一括操作テスト' });
    const first = await createNoteWithCards({ deckId: deck.id, noteType: 'basic', front: 'Q1', back: 'A1' });
    const second = await createNoteWithCards({ deckId: deck.id, noteType: 'basic', front: 'Q2', back: 'A2' });
    const noteIds = [first.note.id, second.note.id];

    await softDeleteNotes(noteIds);
    expect((await db.notes.bulkGet(noteIds)).every((note) => note?.deletedAt !== null)).toBe(true);
    expect((await db.cards.where('noteId').anyOf(noteIds).toArray()).every((card) => card.deletedAt !== null)).toBe(true);

    await restoreNotes(noteIds);
    expect((await db.notes.bulkGet(noteIds)).every((note) => note?.deletedAt === null)).toBe(true);

    await permanentlyDeleteNotes(noteIds);
    expect((await db.notes.bulkGet(noteIds)).every((note) => note === undefined)).toBe(true);
    expect(await db.cards.where('noteId').anyOf(noteIds).count()).toBe(0);
  });

  it('連続学習日数を日付切替時刻(4時)基準で計算する', () => {
    const base = new Date('2026-12-30T10:00:00+09:00').getTime();
    const makeLog = (iso: string): Revlog => ({
      id: iso,
      cardId: 'c1',
      deckId: 'd1',
      rating: 3,
      state: 0,
      due: 0,
      stability: 1,
      difficulty: 5,
      elapsedDays: 0,
      scheduledDays: 1,
      durationMs: 3000,
      reviewedAt: new Date(iso).getTime(),
    });

    const logs = [
      makeLog('2026-12-30T08:00:00+09:00'),
      makeLog('2026-12-29T23:00:00+09:00'),
      makeLog('2026-12-29T01:30:00+09:00'), // 4時前なので 12/28 扱い
    ];
    expect(calculateStreakDays(logs, base, 4)).toBe(3);
  });
});
