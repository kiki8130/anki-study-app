import { db, generateId } from '../db/database';
import { exportAllDataAsJson, importDataFromJson } from './backupService';

const LAST_IMPORT_BACKUP_KEY = 'recallflow_last_import_backup_id';

export async function createPreImportBackup(label: string): Promise<string> {
  const now = Date.now();
  const [deckCount, noteCount, cardCount] = await Promise.all([
    db.decks.count(),
    db.notes.count(),
    db.cards.count(),
  ]);
  const json = await exportAllDataAsJson();
  const id = generateId();

  await db.backups.add({
    id,
    createdAt: now,
    summary: `[インポート前] ${label}（デッキ ${deckCount} / ノート ${noteCount} / カード ${cardCount}）`,
    json,
  });

  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(LAST_IMPORT_BACKUP_KEY, id);
  }

  // 古いバックアップが多すぎないよう最新15件を維持
  const all = await db.backups.orderBy('createdAt').toArray();
  if (all.length > 15) {
    const toDelete = all.slice(0, all.length - 15).map((b) => b.id);
    await db.backups.bulkDelete(toDelete);
  }
  return id;
}

export async function rollbackBackupById(backupId: string): Promise<{
  decks: number;
  notes: number;
  cards: number;
  revlogs: number;
}> {
  const snapshot = await db.backups.get(backupId);
  if (!snapshot) {
    throw new Error('指定されたインポート前バックアップが見つかりませんでした。');
  }
  return importDataFromJson(snapshot.json, 'replace');
}

export function getLastImportBackupId(): string | null {
  if (typeof localStorage === 'undefined') return null;
  return localStorage.getItem(LAST_IMPORT_BACKUP_KEY);
}
