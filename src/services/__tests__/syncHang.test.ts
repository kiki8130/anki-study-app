import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../db/database';
import type { Deck } from '../../types/models';

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  from: vi.fn(),
  storageFrom: vi.fn(),
}));

vi.mock('../supabaseClient', () => ({
  isSupabaseConfigured: true,
  getSupabase: () => ({
    auth: {
      getSession: mocks.getSession,
      onAuthStateChange: vi.fn(),
    },
    from: mocks.from,
    storage: { from: mocks.storageFrom },
  }),
}));

import { getSyncState, subscribeSyncState, syncNow } from '../syncService';

const session = { data: { session: { user: { id: 'user-1', email: 'a@example.com' } } }, error: null };

function okFrom(upsertSizes?: number[]) {
  return () => ({
    select: () => ({
      range: async () => ({ data: [], error: null }),
    }),
    upsert: async (batch: unknown[]) => {
      upsertSizes?.push(batch.length);
      return { error: null };
    },
  });
}

beforeEach(async () => {
  vi.clearAllMocks();
  await Promise.all([
    db.decks.clear(),
    db.notes.clear(),
    db.cards.clear(),
    db.revlogs.clear(),
    db.media.clear(),
    db.settings.clear(),
  ]);
  mocks.storageFrom.mockReturnValue({
    download: async () => ({ data: null, error: new Error('not found') }),
    upload: async () => ({ error: null }),
  });
});

describe('syncNow のハング対策', () => {
  it('認証確認が返らなくてもタイムアウトして復旧し、再試行できる', async () => {
    mocks.getSession.mockReturnValue(new Promise(() => {}));
    mocks.from.mockImplementation(okFrom());

    const result = await syncNow(true, { authTimeoutMs: 50, inactivityTimeoutMs: 5_000 });
    expect(result.ok).toBe(false);
    expect(result.message).toContain('認証確認がタイムアウト');
    expect(getSyncState().status).toBe('error');
    expect(getSyncState().statusMessage).toContain('認証確認がタイムアウト');

    // in-flight が残っていないので、次は普通に同期できる
    mocks.getSession.mockResolvedValue(session);
    const retry = await syncNow(true, { authTimeoutMs: 1_000, inactivityTimeoutMs: 5_000 });
    expect(retry.ok).toBe(true);
    expect(retry.message).toContain('同期が完了しました');
  });

  it('リクエストが返らなければ無進捗ウォッチドッグで中断し、段階名を表示する', async () => {
    mocks.getSession.mockResolvedValue(session);
    mocks.from.mockImplementation(() => ({
      select: () => ({ range: () => new Promise(() => {}) }),
      upsert: async () => ({ error: null }),
    }));

    const result = await syncNow(true, { authTimeoutMs: 1_000, inactivityTimeoutMs: 80 });
    expect(result.ok).toBe(false);
    expect(result.message).toContain('止まってしまったため中断');
    expect(result.message).toContain('デッキを取得中');
    expect(getSyncState().status).toBe('error');

    mocks.from.mockImplementation(okFrom());
    const retry = await syncNow(true, { authTimeoutMs: 1_000, inactivityTimeoutMs: 5_000 });
    expect(retry.ok).toBe(true);
  });

  it('大きいデータは分割送信され、件数付き進捗が表示される', async () => {
    mocks.getSession.mockResolvedValue(session);
    const upsertSizes: number[] = [];
    mocks.from.mockImplementation(okFrom(upsertSizes));

    const decks: Deck[] = Array.from({ length: 450 }, (_, i) => ({
      id: `deck-${i}`,
      name: `Deck ${i}`,
      parentId: null,
      sortOrder: i,
      description: '',
      newLimitOverride: null,
      reviewLimitOverride: null,
      isCollapsed: false,
      createdAt: 1,
      updatedAt: 1,
      deletedAt: null,
    }));
    await db.decks.bulkPut(decks);

    const messages: string[] = [];
    const unsubscribe = subscribeSyncState((s) => {
      if (s.statusMessage) messages.push(s.statusMessage);
    });
    const result = await syncNow(true, { authTimeoutMs: 1_000, inactivityTimeoutMs: 5_000 });
    unsubscribe();

    expect(result.ok).toBe(true);
    expect(upsertSizes).toContain(200);
    expect(messages.some((m) => m.includes('認証確認中'))).toBe(true);
    expect(messages.some((m) => m.includes('デッキを送信中（200/450件）'))).toBe(true);
    expect(messages.some((m) => m.includes('デッキを送信中（450/450件）'))).toBe(true);
  });

  it('メディアの個別失敗で全体が止まらず、失敗件数が報告される', async () => {
    mocks.getSession.mockResolvedValue(session);
    mocks.from.mockImplementation(okFrom());
    mocks.storageFrom.mockReturnValue({
      download: async () => ({ data: null, error: new Error('not found') }),
      upload: async () => ({ error: new Error('storage down') }),
    });
    await db.media.put({
      id: 'media-1',
      filename: 'a.png',
      mimeType: 'image/png',
      blob: new Blob(['x']),
      size: 1,
      createdAt: 1,
    });

    const result = await syncNow(true, { authTimeoutMs: 1_000, inactivityTimeoutMs: 5_000 });
    expect(result.ok).toBe(false);
    expect(result.message).toContain('メディア 1 件は失敗');
    expect(getSyncState().status).toBe('error');
  });
});
