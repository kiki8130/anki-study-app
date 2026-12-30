import { db, getAppSettings, saveAppSettings, generateId } from '../db/database';
import type { AppSettings, Card, Deck, Note, Revlog } from '../types/models';

export interface BackupPayload {
  version: number;
  exportedAt: number;
  appName: string;
  settings: AppSettings;
  decks: Deck[];
  notes: Note[];
  cards: Card[];
  revlogs: Revlog[];
}

export async function exportAllDataAsJson(): Promise<string> {
  const [settings, decks, notes, cards, revlogs] = await Promise.all([
    getAppSettings(),
    db.decks.toArray(),
    db.notes.toArray(),
    db.cards.toArray(),
    db.revlogs.toArray(),
  ]);

  const payload: BackupPayload = {
    version: 1,
    exportedAt: Date.now(),
    appName: 'RecallFlow',
    settings,
    decks,
    notes,
    cards,
    revlogs,
  };
  return JSON.stringify(payload, null, 2);
}

export async function downloadBackupFile(): Promise<void> {
  const json = await exportAllDataAsJson();
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const dateStr = new Date().toISOString().slice(0, 10);
  const a = document.createElement('a');
  a.href = url;
  a.download = `recallflow-backup-${dateStr}.json`;
  a.click();
  URL.revokeObjectURL(url);
  await saveAppSettings({ lastBackupAt: Date.now() });
}

export async function importDataFromJson(
  jsonText: string,
  mode: 'replace' | 'merge' = 'replace',
): Promise<{ decks: number; notes: number; cards: number; revlogs: number }> {
  const parsed = JSON.parse(jsonText) as Partial<BackupPayload>;
  if (!parsed || !Array.isArray(parsed.decks) || !Array.isArray(parsed.notes) || !Array.isArray(parsed.cards)) {
    throw new Error('有効なRecallFlowバックアップファイルではありません。');
  }

  const revlogs = Array.isArray(parsed.revlogs) ? parsed.revlogs : [];

  await db.transaction(
    'rw',
    [db.decks, db.notes, db.cards, db.revlogs, db.settings],
    async () => {
      if (mode === 'replace') {
        await Promise.all([
          db.decks.clear(),
          db.notes.clear(),
          db.cards.clear(),
          db.revlogs.clear(),
        ]);
      }
      await db.decks.bulkPut(parsed.decks!);
      await db.notes.bulkPut(parsed.notes!);
      await db.cards.bulkPut(parsed.cards!);
      if (revlogs.length > 0) {
        await db.revlogs.bulkPut(revlogs);
      }
      if (parsed.settings && mode === 'replace') {
        await db.settings.put({ key: 'app', value: parsed.settings });
      }
    },
  );

  return {
    decks: parsed.decks.length,
    notes: parsed.notes.length,
    cards: parsed.cards.length,
    revlogs: revlogs.length,
  };
}

let autoBackupInFlight: Promise<void> | null = null;

/**
 * 1日1回の自動ローカルスナップショット保存（最新7件保持）
 * StrictMode 等の二重呼び出しでも重複保存されないよう排他制御する
 */
export async function maybeCreateAutoBackup(): Promise<void> {
  if (autoBackupInFlight) return autoBackupInFlight;

  autoBackupInFlight = (async () => {
    const settings = await getAppSettings();
    if (!settings.autoBackupEnabled) return;

    const now = Date.now();
    const oneDayMs = 86_400_000;
    if (settings.lastBackupAt && now - settings.lastBackupAt < oneDayMs) return;

    const [deckCount, noteCount, cardCount] = await Promise.all([
      db.decks.count(),
      db.notes.count(),
      db.cards.count(),
    ]);
    if (deckCount === 0 && noteCount === 0) return;

    await saveAppSettings({ lastBackupAt: now });

    const json = await exportAllDataAsJson();
    await db.backups.add({
      id: generateId(),
      createdAt: now,
      summary: `デッキ ${deckCount} / ノート ${noteCount} / カード ${cardCount}`,
      json,
    });

    // 古いスナップショットを削除（最新7件のみ維持）
    const all = await db.backups.orderBy('createdAt').toArray();
    if (all.length > 7) {
      const toDelete = all.slice(0, all.length - 7).map((b) => b.id);
      await db.backups.bulkDelete(toDelete);
    }
  })().finally(() => {
    autoBackupInFlight = null;
  });

  return autoBackupInFlight;
}
