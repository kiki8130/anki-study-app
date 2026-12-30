import { db, generateId } from '../db/database';
import type { Card, Deck, Note, NoteType } from '../types/models';
import { canMoveDeck, getDescendantDeckIds } from './deckTree';
import { createNewFSRSState } from './fsrsService';
import { extractClozeOrdinals } from './clozeHelper';

export async function createDeck(params: {
  name: string;
  parentId?: string | null;
  description?: string;
}): Promise<Deck> {
  const now = Date.now();
  const parentId = params.parentId ?? null;
  const siblings = await db.decks
    .filter((d) => d.deletedAt === null && d.parentId === parentId)
    .toArray();
  const maxOrder = siblings.reduce((m, d) => Math.max(m, d.sortOrder), -1);

  const deck: Deck = {
    id: generateId(),
    name: params.name.trim(),
    parentId,
    sortOrder: maxOrder + 1,
    description: params.description?.trim() ?? '',
    newLimitOverride: null,
    reviewLimitOverride: null,
    isCollapsed: false,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };
  await db.decks.add(deck);
  return deck;
}

export async function updateDeck(
  id: string,
  patch: Partial<Pick<Deck, 'name' | 'description' | 'isCollapsed' | 'newLimitOverride' | 'reviewLimitOverride'>>,
): Promise<void> {
  await db.decks.update(id, {
    ...patch,
    ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
    updatedAt: Date.now(),
  });
}

export async function moveDeck(deckId: string, newParentId: string | null): Promise<boolean> {
  const all = await db.decks.toArray();
  if (!canMoveDeck(all, deckId, newParentId)) {
    return false;
  }
  const siblings = all.filter(
    (d) => d.deletedAt === null && d.parentId === newParentId && d.id !== deckId,
  );
  const maxOrder = siblings.reduce((m, d) => Math.max(m, d.sortOrder), -1);
  await db.decks.update(deckId, {
    parentId: newParentId,
    sortOrder: maxOrder + 1,
    updatedAt: Date.now(),
  });
  return true;
}

export async function reorderDeck(deckId: string, direction: 'up' | 'down'): Promise<void> {
  const target = await db.decks.get(deckId);
  if (!target || target.deletedAt !== null) return;
  const siblings = (
    await db.decks
      .filter((d) => d.deletedAt === null && d.parentId === target.parentId)
      .toArray()
  ).sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'ja'));

  const idx = siblings.findIndex((d) => d.id === deckId);
  if (idx === -1) return;
  const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (swapIdx < 0 || swapIdx >= siblings.length) return;

  const swapped = [...siblings];
  [swapped[idx], swapped[swapIdx]] = [swapped[swapIdx], swapped[idx]];
  const now = Date.now();
  await db.transaction('rw', db.decks, async () => {
    for (let i = 0; i < swapped.length; i++) {
      await db.decks.update(swapped[i].id, { sortOrder: i, updatedAt: now });
    }
  });
}

/**
 * 論理削除（子孫デッキ・配下ノート・カードも同時にゴミ箱へ）
 */
export async function softDeleteDeck(deckId: string): Promise<number> {
  const now = Date.now();
  const allDecks = await db.decks.toArray();
  const ids = getDescendantDeckIds(allDecks, deckId);

  let affectedCards = 0;
  await db.transaction('rw', [db.decks, db.notes, db.cards], async () => {
    for (const id of ids) {
      await db.decks.update(id, { deletedAt: now, updatedAt: now });
    }
    const notesToDel = await db.notes
      .filter((n) => n.deletedAt === null && ids.has(n.deckId))
      .toArray();
    for (const n of notesToDel) {
      await db.notes.update(n.id, { deletedAt: now, updatedAt: now });
    }
    const cardsToDel = await db.cards
      .filter((c) => c.deletedAt === null && ids.has(c.deckId))
      .toArray();
    affectedCards = cardsToDel.length;
    for (const c of cardsToDel) {
      await db.cards.update(c.id, { deletedAt: now, updatedAt: now });
    }
  });
  return affectedCards;
}

export async function restoreDeck(deckId: string): Promise<void> {
  const now = Date.now();
  await db.transaction('rw', [db.decks, db.notes, db.cards], async () => {
    const deck = await db.decks.get(deckId);
    if (!deck) return;
    // 親が削除されていたらルートへ戻す
    let parentId = deck.parentId;
    if (parentId) {
      const parent = await db.decks.get(parentId);
      if (!parent || parent.deletedAt !== null) parentId = null;
    }
    await db.decks.update(deckId, { deletedAt: null, parentId, updatedAt: now });
    const notes = await db.notes
      .filter((n) => n.deckId === deckId && n.deletedAt !== null)
      .toArray();
    for (const n of notes) {
      await db.notes.update(n.id, { deletedAt: null, updatedAt: now });
    }
    const cards = await db.cards
      .filter((c) => c.deckId === deckId && c.deletedAt !== null)
      .toArray();
    for (const c of cards) {
      await db.cards.update(c.id, { deletedAt: null, updatedAt: now });
    }
  });
}

/**
 * ノートと対応カードを作成（双方向なら自動で2枚生成、各カードは独立FSRS状態）
 */
export async function createNoteWithCards(params: {
  deckId: string;
  noteType: NoteType;
  front: string;
  back: string;
  extra?: string;
  tags?: string[];
  payload?: Record<string, unknown>;
}): Promise<{ note: Note; cards: Card[] }> {
  const now = Date.now();
  const noteId = generateId();
  const tags = (params.tags ?? [])
    .map((t) => t.trim())
    .filter((t, i, arr) => t.length > 0 && arr.indexOf(t) === i);

  const note: Note = {
    id: noteId,
    deckId: params.deckId,
    noteType: params.noteType,
    front: params.front,
    back: params.back,
    extra: params.extra ?? '',
    tags,
    payload: params.payload,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };

  let ordinals: number[];
  if (params.noteType === 'bidirectional') {
    ordinals = [0, 1];
  } else if (params.noteType === 'cloze') {
    const nums = extractClozeOrdinals(params.front);
    ordinals = nums.length > 0 ? nums.map((n) => n - 1) : [0];
  } else {
    ordinals = [0];
  }
  const cards: Card[] = ordinals.map((ordinal) => ({
    id: generateId(),
    noteId,
    deckId: params.deckId,
    ordinal,
    suspended: false,
    fsrs: createNewFSRSState(now),
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  }));

  await db.transaction('rw', [db.notes, db.cards], async () => {
    await db.notes.add(note);
    await db.cards.bulkAdd(cards);
  });

  return { note, cards };
}

export async function updateNoteWithCards(
  noteId: string,
  patch: {
    deckId?: string;
    noteType?: NoteType;
    front?: string;
    back?: string;
    extra?: string;
    tags?: string[];
    payload?: Record<string, unknown>;
  },
): Promise<void> {
  const now = Date.now();
  await db.transaction('rw', [db.notes, db.cards], async () => {
    const existing = await db.notes.get(noteId);
    if (!existing) return;

    const nextDeckId = patch.deckId ?? existing.deckId;
    const nextType = patch.noteType ?? existing.noteType;
    const nextTags = patch.tags
      ? patch.tags
          .map((t) => t.trim())
          .filter((t, i, arr) => t.length > 0 && arr.indexOf(t) === i)
      : existing.tags;

    await db.notes.update(noteId, {
      deckId: nextDeckId,
      noteType: nextType,
      front: patch.front ?? existing.front,
      back: patch.back ?? existing.back,
      extra: patch.extra ?? existing.extra,
      tags: nextTags,
      payload: patch.payload ?? existing.payload,
      updatedAt: now,
    });

    const existingCards = await db.cards.where('noteId').equals(noteId).toArray();
    for (const c of existingCards) {
      if (c.deckId !== nextDeckId) {
        await db.cards.update(c.id, { deckId: nextDeckId, updatedAt: now });
      }
    }

    // 基本 → 双方向への変更時は ordinal:1 を追加
    if (nextType === 'bidirectional') {
      const hasReverse = existingCards.some((c) => c.ordinal === 1 && c.deletedAt === null);
      if (!hasReverse) {
        await db.cards.add({
          id: generateId(),
          noteId,
          deckId: nextDeckId,
          ordinal: 1,
          suspended: false,
          fsrs: createNewFSRSState(now),
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        });
      }
    }
    // 双方向 → 基本への変更時は ordinal:1 を論理削除
    if (nextType === 'basic') {
      for (const c of existingCards) {
        if (c.ordinal === 1 && c.deletedAt === null) {
          await db.cards.update(c.id, { deletedAt: now, updatedAt: now });
        }
      }
    }
  });
}

export async function softDeleteNote(noteId: string): Promise<void> {
  await softDeleteNotes([noteId]);
}

export async function softDeleteNotes(noteIds: string[]): Promise<void> {
  if (noteIds.length === 0) return;
  const now = Date.now();
  await db.transaction('rw', [db.notes, db.cards], async () => {
    const notes = await db.notes.where('id').anyOf(noteIds).toArray();
    const cards = await db.cards.where('noteId').anyOf(noteIds).toArray();
    await db.notes.bulkPut(notes.map((note) => ({ ...note, deletedAt: now, updatedAt: now })));
    await db.cards.bulkPut(cards.map((card) => ({ ...card, deletedAt: now, updatedAt: now })));
  });
}

export async function restoreNote(noteId: string): Promise<void> {
  await restoreNotes([noteId]);
}

export async function restoreNotes(noteIds: string[]): Promise<void> {
  if (noteIds.length === 0) return;
  const now = Date.now();
  await db.transaction('rw', [db.notes, db.cards], async () => {
    const notes = await db.notes.where('id').anyOf(noteIds).toArray();
    const cards = await db.cards.where('noteId').anyOf(noteIds).toArray();
    await db.notes.bulkPut(notes.map((note) => ({ ...note, deletedAt: null, updatedAt: now })));
    await db.cards.bulkPut(cards.map((card) => ({ ...card, deletedAt: null, updatedAt: now })));
  });
}

export async function permanentlyDeleteNote(noteId: string): Promise<void> {
  await permanentlyDeleteNotes([noteId]);
}

export async function permanentlyDeleteNotes(noteIds: string[]): Promise<void> {
  if (noteIds.length === 0) return;
  await db.transaction('rw', [db.notes, db.cards, db.revlogs], async () => {
    const cards = await db.cards.where('noteId').anyOf(noteIds).toArray();
    const cardIds = cards.map((card) => card.id);
    if (cardIds.length > 0) await db.revlogs.where('cardId').anyOf(cardIds).delete();
    await db.cards.bulkDelete(cardIds);
    await db.notes.bulkDelete(noteIds);
  });
}

export async function resetCardProgress(cardId: string): Promise<void> {
  await resetCardsProgress([cardId]);
}

export async function resetCardsProgress(cardIds: string[]): Promise<void> {
  if (cardIds.length === 0) return;
  const now = Date.now();
  await db.transaction('rw', db.cards, async () => {
    const cards = await db.cards.bulkGet(cardIds);
    const updates = cards
      .filter((card): card is Card => Boolean(card))
      .map((card) => ({ ...card, fsrs: createNewFSRSState(now), updatedAt: now }));
    await db.cards.bulkPut(updates);
  });
}

export async function duplicateNote(noteId: string): Promise<void> {
  const existing = await db.notes.get(noteId);
  if (!existing) return;
  await createNoteWithCards({
    deckId: existing.deckId,
    noteType: existing.noteType,
    front: existing.front,
    back: existing.back,
    extra: existing.extra,
    tags: [...existing.tags],
    payload: existing.payload ? JSON.parse(JSON.stringify(existing.payload)) : undefined,
  });
}

export async function toggleCardSuspended(cardId: string): Promise<void> {
  const card = await db.cards.get(cardId);
  if (!card) return;
  await db.cards.update(cardId, { suspended: !card.suspended, updatedAt: Date.now() });
}

export async function setCardsSuspended(cardIds: string[], suspended: boolean): Promise<void> {
  if (cardIds.length === 0) return;
  const now = Date.now();
  await db.transaction('rw', db.cards, async () => {
    const cards = await db.cards.bulkGet(cardIds);
    await db.cards.bulkPut(
      cards
        .filter((card): card is Card => Boolean(card))
        .map((card) => ({ ...card, suspended, updatedAt: now })),
    );
  });
}
