import { db, getAppSettings, saveAppSettings } from '../db/database';

let clearInFlight: Promise<boolean> | null = null;
const INITIAL_DATA_RESET_VERSION = 1;

/**
 * 旧バージョンで投入されたサンプルデッキ・カードを一度だけ全削除する。
 * 削除後は sampleDataCleared フラグを立てるため、以降ユーザーが作成した
 * デッキ・カードが消えることはない。新規ブラウザでは空のまま開始する。
 * StrictMode 等の二重呼び出しでも一度だけ実行されるよう排他制御する。
 */
export async function clearSampleDataOnce(): Promise<boolean> {
  if (clearInFlight) return clearInFlight;

  clearInFlight = (async () => {
    try {
      const settings = await getAppSettings();
      if (settings.initialDataResetVersion >= INITIAL_DATA_RESET_VERSION) return false;

      await db.transaction(
        'rw',
        [db.decks, db.notes, db.cards, db.revlogs, db.media, db.settings],
        async () => {
          await Promise.all([
            db.decks.clear(),
            db.notes.clear(),
            db.cards.clear(),
            db.revlogs.clear(),
            db.media.clear(),
          ]);
          await saveAppSettings({
            sampleDataCleared: true,
            initialDataResetVersion: INITIAL_DATA_RESET_VERSION,
          });
        },
      );
      return true;
    } finally {
      clearInFlight = null;
    }
  })();

  return clearInFlight;
}

/** 端末内の学習データを全削除する。アプリ設定は保持する。 */
export async function resetLocalData(): Promise<void> {
  await db.transaction(
    'rw',
    [db.decks, db.notes, db.cards, db.revlogs, db.media, db.backups],
    async () => {
      await Promise.all([
        db.decks.clear(),
        db.notes.clear(),
        db.cards.clear(),
        db.revlogs.clear(),
        db.media.clear(),
        db.backups.clear(),
      ]);
    },
  );
}
