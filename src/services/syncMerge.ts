/**
 * クラウド同期のマージロジック（純粋関数）。
 *
 * - デッキ / ノート / カード / 設定 / メディア: updatedAt による
 *   last-write-wins。削除は deletedAt（墓標）付きレコードとして同期される。
 * - 学習履歴 (revlog): 追記のみ。id の和集合を取る。
 *
 * 同じ入力に対して何度実行しても結果が変わらない（冪等）ようにしてある。
 */

export interface MergeResult<T> {
  /** マージ後の全レコード */
  merged: T[];
  /** ローカルに適用すべきレコード（リモートが新しい / ローカルに無い） */
  toApplyLocally: T[];
  /** リモートへ送るべきレコード（ローカルが新しい / リモートに無い） */
  toPush: T[];
}

export function mergeByUpdatedAt<T extends { id: string }>(
  local: T[],
  remote: T[],
  getUpdatedAt: (record: T) => number,
): MergeResult<T> {
  const localById = new Map(local.map((r) => [r.id, r]));
  const remoteById = new Map(remote.map((r) => [r.id, r]));
  const merged: T[] = [];
  const toApplyLocally: T[] = [];
  const toPush: T[] = [];

  const ids = new Set([...localById.keys(), ...remoteById.keys()]);
  for (const id of ids) {
    const l = localById.get(id);
    const r = remoteById.get(id);
    if (l && !r) {
      merged.push(l);
      toPush.push(l);
    } else if (r && !l) {
      merged.push(r);
      toApplyLocally.push(r);
    } else if (l && r) {
      const lt = getUpdatedAt(l);
      const rt = getUpdatedAt(r);
      if (rt > lt) {
        merged.push(r);
        toApplyLocally.push(r);
      } else if (lt > rt) {
        merged.push(l);
        toPush.push(l);
      } else {
        // 同時刻は同一内容とみなす（どちらも送らない＝冪等）
        merged.push(l);
      }
    }
  }
  return { merged, toApplyLocally, toPush };
}

/** 追記のみのレコード（学習履歴）のマージ。id の和集合。 */
export function mergeAppendOnly<T extends { id: string }>(
  local: T[],
  remote: T[],
): MergeResult<T> {
  const localById = new Map(local.map((r) => [r.id, r]));
  const remoteById = new Map(remote.map((r) => [r.id, r]));
  const merged: T[] = [];
  const toApplyLocally: T[] = [];
  const toPush: T[] = [];

  const ids = new Set([...localById.keys(), ...remoteById.keys()]);
  for (const id of ids) {
    const l = localById.get(id);
    const r = remoteById.get(id);
    if (l && r) {
      merged.push(l); // 不変レコードなのでどちらでも同じ
    } else if (l) {
      merged.push(l);
      toPush.push(l);
    } else if (r) {
      merged.push(r);
      toApplyLocally.push(r);
    }
  }
  return { merged, toApplyLocally, toPush };
}
