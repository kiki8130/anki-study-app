import { describe, expect, it } from 'vitest';
import { mergeAppendOnly, mergeByUpdatedAt } from '../syncMerge';

interface Rec {
  id: string;
  updatedAt: number;
  deletedAt: number | null;
  value: string;
}

const rec = (id: string, updatedAt: number, value = id, deletedAt: number | null = null): Rec => ({
  id,
  updatedAt,
  deletedAt,
  value,
});

describe('mergeByUpdatedAt', () => {
  it('ローカルにしかないレコードは push 対象になる', () => {
    const { merged, toApplyLocally, toPush } = mergeByUpdatedAt([rec('a', 1)], [], (r) => r.updatedAt);
    expect(merged.map((r) => r.id)).toEqual(['a']);
    expect(toPush.map((r) => r.id)).toEqual(['a']);
    expect(toApplyLocally).toEqual([]);
  });

  it('リモートにしかないレコードはローカル適用対象になる', () => {
    const { merged, toApplyLocally, toPush } = mergeByUpdatedAt([], [rec('a', 1)], (r) => r.updatedAt);
    expect(merged.map((r) => r.id)).toEqual(['a']);
    expect(toApplyLocally.map((r) => r.id)).toEqual(['a']);
    expect(toPush).toEqual([]);
  });

  it('新しい方が勝つ（リモートが新しい場合）', () => {
    const { merged, toApplyLocally, toPush } = mergeByUpdatedAt(
      [rec('a', 1, 'old')],
      [rec('a', 2, 'new')],
      (r) => r.updatedAt,
    );
    expect(merged[0].value).toBe('new');
    expect(toApplyLocally[0].value).toBe('new');
    expect(toPush).toEqual([]);
  });

  it('新しい方が勝つ（ローカルが新しい場合）', () => {
    const { merged, toApplyLocally, toPush } = mergeByUpdatedAt(
      [rec('a', 3, 'new')],
      [rec('a', 2, 'old')],
      (r) => r.updatedAt,
    );
    expect(merged[0].value).toBe('new');
    expect(toPush[0].value).toBe('new');
    expect(toApplyLocally).toEqual([]);
  });

  it('削除（墓標）も新しい方として伝播する', () => {
    const { merged, toApplyLocally } = mergeByUpdatedAt(
      [rec('a', 1)],
      [rec('a', 2, 'a', 2)],
      (r) => r.updatedAt,
    );
    expect(merged[0].deletedAt).toBe(2);
    expect(toApplyLocally).toHaveLength(1);
  });

  it('同時刻はどちらも送らない（冪等）', () => {
    const local = [rec('a', 5), rec('b', 5)];
    const remote = [rec('a', 5), rec('b', 5)];
    const { toApplyLocally, toPush } = mergeByUpdatedAt(local, remote, (r) => r.updatedAt);
    expect(toApplyLocally).toEqual([]);
    expect(toPush).toEqual([]);
  });

  it('マージ結果同士を再マージしても差分が出ない', () => {
    const local = [rec('a', 1, 'la'), rec('b', 10, 'lb')];
    const remote = [rec('a', 2, 'ra'), rec('c', 1, 'rc')];
    const first = mergeByUpdatedAt(local, remote, (r) => r.updatedAt);
    const second = mergeByUpdatedAt(first.merged, first.merged, (r) => r.updatedAt);
    expect(second.toApplyLocally).toEqual([]);
    expect(second.toPush).toEqual([]);
    expect(first.merged.map((r) => r.id).sort()).toEqual(['a', 'b', 'c']);
  });
});

describe('mergeAppendOnly', () => {
  it('id の和集合を取り、不足分だけを送受信する', () => {
    const local = [rec('a', 1), rec('b', 2)];
    const remote = [rec('b', 2), rec('c', 3)];
    const { merged, toApplyLocally, toPush } = mergeAppendOnly(local, remote);
    expect(merged.map((r) => r.id).sort()).toEqual(['a', 'b', 'c']);
    expect(toPush.map((r) => r.id)).toEqual(['a']);
    expect(toApplyLocally.map((r) => r.id)).toEqual(['c']);
  });

  it('同一集合では差分なし', () => {
    const rows = [rec('a', 1), rec('b', 2)];
    const { toApplyLocally, toPush } = mergeAppendOnly(rows, rows);
    expect(toApplyLocally).toEqual([]);
    expect(toPush).toEqual([]);
  });
});
