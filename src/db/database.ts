import Dexie, { type Table } from 'dexie';
import {
  DEFAULT_SETTINGS,
  type AppSettings,
  type Card,
  type Deck,
  type MediaAsset,
  type Note,
  type Revlog,
} from '../types/models';

export interface SettingRow {
  key: string;
  value: AppSettings;
}

export interface BackupSnapshot {
  id: string;
  createdAt: number;
  summary: string;
  json: string;
}

export class RecallFlowDB extends Dexie {
  decks!: Table<Deck, string>;
  notes!: Table<Note, string>;
  cards!: Table<Card, string>;
  revlogs!: Table<Revlog, string>;
  media!: Table<MediaAsset, string>;
  settings!: Table<SettingRow, string>;
  backups!: Table<BackupSnapshot, string>;

  constructor(name = 'RecallFlowDB') {
    super(name);
    this.version(1).stores({
      decks: 'id, parentId, sortOrder, deletedAt, updatedAt',
      notes: 'id, deckId, noteType, *tags, deletedAt, updatedAt',
      cards: 'id, noteId, deckId, suspended, deletedAt, updatedAt',
      revlogs: 'id, cardId, deckId, reviewedAt, rating',
      media: 'id, filename, createdAt',
      settings: 'key',
      backups: 'id, createdAt',
    });
  }
}

export const db = new RecallFlowDB();

export async function getAppSettings(): Promise<AppSettings> {
  const row = await db.settings.get('app');
  if (!row) {
    return { ...DEFAULT_SETTINGS };
  }
  return { ...DEFAULT_SETTINGS, ...row.value };
}

export async function saveAppSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
  const current = await getAppSettings();
  const next: AppSettings = {
    ...current,
    ...patch,
    // 同期でリモートの設定を適用するときは updatedAt を明示して上書きを防ぐ
    updatedAt: patch.updatedAt ?? Date.now(),
  };
  await db.settings.put({ key: 'app', value: next });
  return next;
}

export function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
