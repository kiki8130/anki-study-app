import { beforeEach, describe, expect, it } from 'vitest';
import { db, getAppSettings, saveAppSettings } from '../../db/database';
import { createDeck, createNoteWithCards } from '../dataService';
import { clearSampleDataOnce } from '../seedService';

describe('サンプルデータの一度だけの全削除', () => {
  beforeEach(async () => {
    await Promise.all([
      db.decks.clear(),
      db.notes.clear(),
      db.cards.clear(),
      db.revlogs.clear(),
      db.media.clear(),
      db.settings.clear(),
    ]);
  });

  it('既存のデッキ・カード等を消し、設定は保持してフラグを立てる', async () => {
    await saveAppSettings({ theme: 'dark', dailyNewLimit: 30 });
    const deck = await createDeck({ name: '化学' });
    await createNoteWithCards({
      deckId: deck.id,
      noteType: 'basic',
      front: 'アルカンの一般式は？',
      back: 'CₙH₂ₙ₊₂',
    });

    expect(await clearSampleDataOnce()).toBe(true);

    expect(await db.decks.count()).toBe(0);
    expect(await db.notes.count()).toBe(0);
    expect(await db.cards.count()).toBe(0);
    expect(await db.revlogs.count()).toBe(0);
    expect(await db.media.count()).toBe(0);

    const settings = await getAppSettings();
    expect(settings.sampleDataCleared).toBe(true);
    expect(settings.theme).toBe('dark');
    expect(settings.dailyNewLimit).toBe(30);
  });

  it('フラグが立った後はユーザーが作ったカードを消さない', async () => {
    expect(await clearSampleDataOnce()).toBe(true);

    const deck = await createDeck({ name: '英語' });
    await createNoteWithCards({
      deckId: deck.id,
      noteType: 'basic',
      front: 'inevitable',
      back: '避けられない',
    });

    expect(await clearSampleDataOnce()).toBe(false);
    expect(await db.decks.count()).toBe(1);
    expect(await db.notes.count()).toBe(1);
    expect(await db.cards.count()).toBe(1);
  });
});
