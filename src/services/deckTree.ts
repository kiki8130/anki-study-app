import type { Deck } from '../types/models';

export function getActiveDecks(decks: Deck[]): Deck[] {
  return decks
    .filter((d) => d.deletedAt === null)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'ja'));
}

export function getDeckMap(decks: Deck[]): Map<string, Deck> {
  const map = new Map<string, Deck>();
  for (const d of decks) {
    map.set(d.id, d);
  }
  return map;
}

export function getDeckPath(deckId: string, deckMap: Map<string, Deck>, separator = ' › '): string {
  const parts: string[] = [];
  let current = deckMap.get(deckId);
  const visited = new Set<string>();
  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    parts.unshift(current.name);
    current = current.parentId ? deckMap.get(current.parentId) : undefined;
  }
  return parts.join(separator);
}

/**
 * 指定デッキとそのすべての子孫デッキIDを返す（自身を含む）
 */
export function getDescendantDeckIds(decks: Deck[], rootDeckId: string): Set<string> {
  const active = decks.filter((d) => d.deletedAt === null);
  const childrenByParent = new Map<string | null, string[]>();
  for (const d of active) {
    const list = childrenByParent.get(d.parentId) ?? [];
    list.push(d.id);
    childrenByParent.set(d.parentId, list);
  }

  const result = new Set<string>();
  const stack = [rootDeckId];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (result.has(id)) continue;
    result.add(id);
    const children = childrenByParent.get(id);
    if (children) {
      for (const childId of children) {
        stack.push(childId);
      }
    }
  }
  return result;
}

/**
 * 移動先が自身または自身の子孫でないかを検証（循環参照防止）
 */
export function canMoveDeck(decks: Deck[], deckId: string, newParentId: string | null): boolean {
  if (newParentId === null) return true;
  if (deckId === newParentId) return false;
  const descendants = getDescendantDeckIds(decks, deckId);
  return !descendants.has(newParentId);
}

/**
 * 階層表示用のフラットな順序付き配列（プルダウン等で利用）
 */
export interface FlatDeckOption {
  deck: Deck;
  depth: number;
  label: string;
  fullPath: string;
}

export function flattenDecks(decks: Deck[]): FlatDeckOption[] {
  const active = getActiveDecks(decks);
  const deckMap = getDeckMap(active);
  const childrenByParent = new Map<string | null, Deck[]>();
  for (const d of active) {
    const key = d.parentId && deckMap.has(d.parentId) ? d.parentId : null;
    const list = childrenByParent.get(key) ?? [];
    list.push(d);
    childrenByParent.set(key, list);
  }

  const out: FlatDeckOption[] = [];
  const visit = (parentId: string | null, depth: number) => {
    const children = childrenByParent.get(parentId) ?? [];
    for (const child of children) {
      const prefix = depth > 0 ? `${'　'.repeat(depth)}└ ` : '';
      out.push({
        deck: child,
        depth,
        label: `${prefix}${child.name}`,
        fullPath: getDeckPath(child.id, deckMap),
      });
      visit(child.id, depth + 1);
    }
  };
  visit(null, 0);
  return out;
}
