import JSZip from 'jszip';
import initSqlJs, { type Database, type SqlJsStatic } from 'sql.js';
import { decompress as zstdDecompress } from 'fzstd';
import { db, generateId } from '../db/database';
import type {
  Card,
  CardState,
  FSRSCardState,
  MediaAsset,
  Note,
  NoteType,
  ReviewRating,
  Revlog,
} from '../types/models';
import type { ImportFailure, ImportSummary } from '../types/importExport';
import { getDeckMap, getDeckPath } from './deckTree';
import { ensureDeckPath } from './csvService';
import { createPreImportBackup } from './importBackupService';
import { extractClozeOrdinals } from './clozeHelper';
import { createNewFSRSState } from './fsrsService';

let sqlJsPromise: Promise<SqlJsStatic> | null = null;

async function mapConcurrent<T, R>(
  items: T[],
  limit: number,
  mapper: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const worker = async () => {
    while (true) {
      const index = nextIndex++;
      if (index >= items.length) return;
      results[index] = await mapper(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

async function getSqlJs(): Promise<SqlJsStatic> {
  if (sqlJsPromise) return sqlJsPromise;

  sqlJsPromise = (async () => {
    // ブラウザ環境では Vite の ?url で WASM を解決、Node/Vitest 環境では node_modules から直接読込
    if (typeof window !== 'undefined') {
      const wasmMod = await import('sql.js/dist/sql-wasm.wasm?url');
      return initSqlJs({ locateFile: () => wasmMod.default });
    }
    return initSqlJs();
  })();

  return sqlJsPromise;
}

const ZSTD_MAGIC = [0x28, 0xb5, 0x2f, 0xfd];

/**
 * Anki の新スキーマ（schema 15 以降）では fields / templates / decks 等の
 * name 列に Anki 独自の照合順序 `unicase` が指定されている。sql.js には
 * unicase が登録されておらず、照合順序を登録する API もないため、
 * WITHOUT ROWID テーブル（fields 等）へのクエリが
 * 「no query solution」で失敗する。
 * 読み取り専用のコピーなので、sqlite_master 内の DDL の unicase を
 * 標準の nocase に置換して開き直すことで回避する。
 */
function openAnkiDatabase(SQL: SqlJsStatic, bytes: Uint8Array): Database {
  let sqlite = new SQL.Database(bytes);
  try {
    const res = sqlite.exec(
      "SELECT COUNT(*) FROM sqlite_master WHERE sql LIKE '%unicase%'",
    );
    const count = res.length > 0 ? Number(res[0].values[0][0]) : 0;
    if (count > 0) {
      sqlite.run('PRAGMA writable_schema=ON');
      sqlite.run(
        "UPDATE sqlite_master SET sql = replace(sql, 'unicase', 'nocase') WHERE sql LIKE '%unicase%'",
      );
      sqlite.run('PRAGMA writable_schema=OFF');
      const patched = sqlite.export();
      sqlite.close();
      sqlite = new SQL.Database(patched);
    }
  } catch {
    // 置換に失敗しても元の DB で続行を試みる
  }
  return sqlite;
}

/** notetypes.config (protobuf Notetype.Config) の kind フィールド（1 = cloze）を読む */
function readNotetypeKind(config: unknown): number | null {
  if (!(config instanceof Uint8Array) || config.length === 0) return null;
  let pos = 0;
  while (pos < config.length) {
    const tag = readVarint(config, pos);
    pos = tag.next;
    const fieldNumber = tag.value >> 3;
    const wireType = tag.value & 0x7;
    if (wireType === 0) {
      const v = readVarint(config, pos);
      pos = v.next;
      if (fieldNumber === 1) return v.value;
    } else if (wireType === 2) {
      const l = readVarint(config, pos);
      pos = l.next + l.value;
    } else if (wireType === 5) {
      pos += 4;
    } else if (wireType === 1) {
      pos += 8;
    } else {
      break;
    }
  }
  return null;
}

function isZstdCompressed(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === ZSTD_MAGIC[0] &&
    bytes[1] === ZSTD_MAGIC[1] &&
    bytes[2] === ZSTD_MAGIC[2] &&
    bytes[3] === ZSTD_MAGIC[3]
  );
}

/**
 * 新形式 Anki media ファイル（protobuf MediaEntries）の軽量デコーダー
 * message MediaEntries { repeated MediaEntry entries = 1; }
 * message MediaEntry { string name = 1; int64 size = 2; bytes sha1 = 3; }
 */
function readVarint(bytes: Uint8Array, offset: number): { value: number; next: number } {
  let value = 0;
  let shift = 0;
  let pos = offset;
  while (pos < bytes.length) {
    const b = bytes[pos++];
    value |= (b & 0x7f) << shift;
    if ((b & 0x80) === 0) break;
    shift += 7;
    if (shift > 35) break;
  }
  return { value, next: pos };
}

function parseMediaProtobuf(bytes: Uint8Array): Record<string, string> {
  const result: Record<string, string> = {};
  const decoder = new TextDecoder('utf-8');
  let pos = 0;
  let entryIdx = 0;

  while (pos < bytes.length) {
    const tagInfo = readVarint(bytes, pos);
    pos = tagInfo.next;
    const fieldNumber = tagInfo.value >> 3;
    const wireType = tagInfo.value & 0x7;

    if (fieldNumber === 1 && wireType === 2) {
      const lenInfo = readVarint(bytes, pos);
      const entryStart = lenInfo.next;
      const entryEnd = entryStart + lenInfo.value;
      pos = entryEnd;

      // MediaEntry 内部を走査して field 1 (name: string) を抽出
      let ePos = entryStart;
      while (ePos < entryEnd && ePos < bytes.length) {
        const eTag = readVarint(bytes, ePos);
        ePos = eTag.next;
        const eField = eTag.value >> 3;
        const eWire = eTag.value & 0x7;

        if (eWire === 2) {
          const sLen = readVarint(bytes, ePos);
          const sStart = sLen.next;
          const sEnd = sStart + sLen.value;
          ePos = sEnd;
          if (eField === 1) {
            const filename = decoder.decode(bytes.subarray(sStart, sEnd));
            if (filename) {
              result[String(entryIdx)] = filename;
            }
          }
        } else if (eWire === 0) {
          ePos = readVarint(bytes, ePos).next;
        } else if (eWire === 5) {
          ePos += 4;
        } else if (eWire === 1) {
          ePos += 8;
        } else {
          break;
        }
      }
      entryIdx++;
    } else if (wireType === 2) {
      const l = readVarint(bytes, pos);
      pos = l.next + l.value;
    } else if (wireType === 0) {
      pos = readVarint(bytes, pos).next;
    } else {
      break;
    }
  }

  return result;
}

function guessMimeType(filename: string): string {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  switch (ext) {
    case 'png': return 'image/png';
    case 'jpg':
    case 'jpeg': return 'image/jpeg';
    case 'gif': return 'image/gif';
    case 'webp': return 'image/webp';
    case 'svg': return 'image/svg+xml';
    case 'mp3': return 'audio/mpeg';
    case 'wav': return 'audio/wav';
    case 'ogg': return 'audio/ogg';
    case 'm4a': return 'audio/mp4';
    case 'webm': return 'audio/webm';
    default: return 'application/octet-stream';
  }
}

interface ParsedDeckInfo {
  id: string;
  name: string;
}

interface ParsedNoteTypeInfo {
  id: string;
  name: string;
  isCloze: boolean;
  templateCount: number;
  css: string;
  fieldNames: string[];
}

function readAnkiDecks(sqlite: Database): Map<string, ParsedDeckInfo> {
  const map = new Map<string, ParsedDeckInfo>();

  // 新形式: decks テーブル
  const hasDecksTable =
    sqlite.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='decks'").length > 0;
  if (hasDecksTable) {
    const res = sqlite.exec('SELECT id, name FROM decks');
    if (res.length > 0) {
      for (const row of res[0].values) {
        const id = String(row[0]);
        const name = String(row[1]).replace(/\x1f/g, '::');
        map.set(id, { id, name });
      }
      if (map.size > 0) return map;
    }
  }

  // 旧形式: col.decks JSON
  const colRes = sqlite.exec('SELECT decks FROM col LIMIT 1');
  if (colRes.length > 0 && colRes[0].values.length > 0) {
    try {
      const raw = JSON.parse(String(colRes[0].values[0][0])) as Record<
        string,
        { id?: number | string; name?: string }
      >;
      for (const [key, val] of Object.entries(raw)) {
        const id = String(val.id ?? key);
        const name = String(val.name ?? 'Default').replace(/\x1f/g, '::');
        map.set(id, { id, name });
      }
    } catch {
      // ignore
    }
  }
  return map;
}

function readAnkiNoteTypes(sqlite: Database): Map<string, ParsedNoteTypeInfo> {
  const map = new Map<string, ParsedNoteTypeInfo>();

  // 新形式: notetypes + templates + fields
  const hasNotetypes =
    sqlite.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='notetypes'").length > 0;
  if (hasNotetypes) {
    const ntRes = sqlite.exec('SELECT id, name, config FROM notetypes');
    if (ntRes.length > 0) {
      const tplCounts = new Map<string, number>();
      const hasTpl =
        sqlite.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='templates'").length > 0;
      if (hasTpl) {
        const tRes = sqlite.exec('SELECT ntid, COUNT(*) FROM templates GROUP BY ntid');
        if (tRes.length > 0) {
          for (const row of tRes[0].values) {
            tplCounts.set(String(row[0]), Number(row[1]));
          }
        }
      }

      const fieldMap = new Map<string, string[]>();
      const hasFields =
        sqlite.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='fields'").length > 0;
      if (hasFields) {
        const fRes = sqlite.exec('SELECT ntid, ord, name FROM fields ORDER BY ntid, ord');
        if (fRes.length > 0) {
          for (const row of fRes[0].values) {
            const ntid = String(row[0]);
            const arr = fieldMap.get(ntid) ?? [];
            arr.push(String(row[2]));
            fieldMap.set(ntid, arr);
          }
        }
      }

      for (const row of ntRes[0].values) {
        const id = String(row[0]);
        const name = String(row[1]);
        const kind = readNotetypeKind(row[2]);
        map.set(id, {
          id,
          name,
          isCloze: kind === 1 || /cloze|穴埋め/i.test(name),
          templateCount: tplCounts.get(id) ?? 1,
          css: '',
          fieldNames: fieldMap.get(id) ?? [],
        });
      }
      if (map.size > 0) return map;
    }
  }

  // 旧形式: col.models JSON
  const colRes = sqlite.exec('SELECT models FROM col LIMIT 1');
  if (colRes.length > 0 && colRes[0].values.length > 0) {
    try {
      const raw = JSON.parse(String(colRes[0].values[0][0])) as Record<
        string,
        {
          id?: number | string;
          name?: string;
          type?: number;
          css?: string;
          tmpls?: unknown[];
          flds?: { name?: string }[];
        }
      >;
      for (const [key, val] of Object.entries(raw)) {
        const id = String(val.id ?? key);
        const name = String(val.name ?? 'Basic');
        const isCloze = val.type === 1 || /cloze|穴埋め/i.test(name);
        map.set(id, {
          id,
          name,
          isCloze,
          templateCount: Array.isArray(val.tmpls) ? val.tmpls.length : 1,
          css: typeof val.css === 'string' ? val.css : '',
          fieldNames: Array.isArray(val.flds) ? val.flds.map((f) => String(f.name ?? '')) : [],
        });
      }
    } catch {
      // ignore
    }
  }

  return map;
}

/**
 * Anki の card 行（FSRS data JSON または SM-2 パラメータ）を RecallFlow の FSRS 状態に変換
 */
function convertAnkiCardToFsrs(params: {
  cardType: number; // 0: new, 1: learning, 2: review, 3: relearning
  queue: number;
  due: number;
  ivl: number;
  factor: number; // SM-2 ease (例: 2500 = 2.5)
  reps: number;
  lapses: number;
  dataJson: string;
  colCrtSec: number;
  nowMs: number;
}): { fsrs: FSRSCardState; source: 'new' | 'fsrs' | 'sm2' } {
  const { cardType, due, ivl, factor, reps, lapses, dataJson, colCrtSec, nowMs } = params;

  if (cardType === 0 && reps === 0) {
    return { fsrs: createNewFSRSState(nowMs), source: 'new' };
  }

  const state: CardState =
    cardType === 0 ? 0 : cardType === 1 ? 1 : cardType === 3 ? 3 : 2;

  // due の変換: Review(2) は col.crt からの経過日数、Learning(1/3) は epoch 秒
  let dueMs = nowMs;
  if (state === 2) {
    dueMs = (colCrtSec + due * 86400) * 1000;
  } else if (state === 1 || state === 3) {
    dueMs = due > 1_000_000_000 ? due * 1000 : nowMs;
  }

  const scheduledDays = Math.max(0, ivl > 0 ? ivl : 0);
  const lastReview =
    scheduledDays > 0 ? dueMs - scheduledDays * 86_400_000 : undefined;

  // FSRS データ（Anki FSRS有効時: cards.data JSON に s / d が格納）
  if (dataJson && dataJson.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(dataJson) as { s?: number; d?: number; dr?: number };
      if (typeof parsed.s === 'number' && typeof parsed.d === 'number' && parsed.s > 0) {
        return {
          fsrs: {
            due: dueMs,
            stability: parsed.s,
            difficulty: Math.min(10, Math.max(1, parsed.d)),
            elapsed_days: scheduledDays,
            scheduled_days: scheduledDays,
            learning_steps: 0,
            reps: Math.max(0, reps),
            lapses: Math.max(0, lapses),
            state,
            last_review: lastReview,
          },
          source: 'fsrs',
        };
      }
    } catch {
      // SM-2 変換へフォールバック
    }
  }

  // SM-2 → FSRS 近似変換
  const ease = factor > 0 ? factor / 1000 : 2.5;
  const approxDifficulty = Math.min(10, Math.max(1, 11 - (ease - 1.3) * 3.5));
  const approxStability = Math.max(0.5, scheduledDays > 0 ? scheduledDays : 1);

  return {
    fsrs: {
      due: dueMs,
      stability: approxStability,
      difficulty: approxDifficulty,
      elapsed_days: scheduledDays,
      scheduled_days: scheduledDays,
      learning_steps: 0,
      reps: Math.max(0, reps),
      lapses: Math.max(0, lapses),
      state,
      last_review: lastReview,
    },
    source: 'sm2',
  };
}

export async function importAnkiPackage(file: File | { name: string; arrayBuffer: () => Promise<ArrayBuffer> }): Promise<ImportSummary> {
  const filename = file.name;
  const format: 'apkg' | 'colpkg' = filename.toLowerCase().endsWith('.colpkg')
    ? 'colpkg'
    : 'apkg';

  const backupId = await createPreImportBackup(filename);
  const warnings: string[] = [];
  const failures: ImportFailure[] = [];

  const buffer = await file.arrayBuffer();
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new Error(
      'ファイルを ZIP として開けませんでした。Anki からエクスポートした .apkg / .colpkg ファイルか確認してください。',
    );
  }

  // DB ファイル検索（新形式優先）
  const dbCandidates = ['collection.anki21b', 'collection.anki21', 'collection.anki2'];
  let dbEntryName: string | null = null;
  for (const name of dbCandidates) {
    if (zip.file(name)) {
      dbEntryName = name;
      break;
    }
  }
  if (!dbEntryName) {
    throw new Error('パッケージ内に Anki データベース（collection.anki2 / anki21 / anki21b）が見つかりませんでした。');
  }

  let dbBytes = await zip.file(dbEntryName)!.async('uint8array');
  if (dbEntryName === 'collection.anki21b' || isZstdCompressed(dbBytes)) {
    try {
      dbBytes = zstdDecompress(dbBytes);
      warnings.push('新形式（zstd圧縮 collection.anki21b）を検出・展開して読み込みました。');
    } catch (err) {
      throw new Error(
        `zstd圧縮データベースの展開に失敗しました: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  const SQL = await getSqlJs();
  let sqlite: Database;
  try {
    sqlite = openAnkiDatabase(SQL, dbBytes);
  } catch (err) {
    throw new Error(
      `Anki データベースを開けませんでした（${err instanceof Error ? err.message : String(err)}）。ファイルが破損しているか、未対応の形式の可能性があります。`,
    );
  }

  const initialDeckCount = await db.decks.filter((d) => d.deletedAt === null).count();
  let mediaImported = 0;
  let notesCreated = 0;
  let cardsCreated = 0;
  let revlogsImported = 0;
  let fsrsDirectlyImported = 0;
  let sm2Converted = 0;

  try {
    // 1. メディア取込
    const mediaFile = zip.file('media');
    if (mediaFile) {
      let mediaBytes = await mediaFile.async('uint8array');
      if (isZstdCompressed(mediaBytes)) {
        try {
          mediaBytes = zstdDecompress(mediaBytes);
        } catch {
          warnings.push('圧縮メディアインデックスの展開に失敗したため、一部画像・音声をスキップしました。');
          mediaBytes = new Uint8Array(0);
        }
      }

      let mediaMap: Record<string, string> = {};
      if (mediaBytes.length > 0) {
        const asText = new TextDecoder('utf-8').decode(mediaBytes).trim();
        if (asText.startsWith('{')) {
          try {
            mediaMap = JSON.parse(asText) as Record<string, string>;
          } catch {
            warnings.push('media JSON の解析に失敗しました。');
          }
        } else {
          mediaMap = parseMediaProtobuf(mediaBytes);
          if (Object.keys(mediaMap).length > 0) {
            warnings.push('新形式メディアインデックス（protobuf）を解析して取り込みました。');
          }
        }
      }

      const existingMediaRows = await db.media.toArray();
      const existingByName = new Map(existingMediaRows.map((m) => [m.filename, m.id]));

      const mediaEntries: Array<[string, string]> = [];
      for (const [zipKey, originalName] of Object.entries(mediaMap)) {
        if (!zip.file(zipKey) || !originalName || existingByName.has(originalName)) continue;
        if (mediaEntries.some(([, name]) => name === originalName)) continue;
        mediaEntries.push([zipKey, originalName]);
      }

      // メディアの展開は並行し、IndexedDB への書き込みはまとめて行う。
      // 1ファイルずつ add していたため、音声が多い APKG ではここが大きなボトルネックだった。
      const importedAssets = await mapConcurrent(mediaEntries, 8, async ([zipKey, originalName]) => {
        const entry = zip.file(zipKey);
        if (!entry) return null;
        let bin = await entry.async('uint8array');
        // 新形式（anki21b）ではメディアファイル自体も zstd 圧縮されている
        if (isZstdCompressed(bin)) {
          try {
            bin = zstdDecompress(bin);
          } catch {
            warnings.push(`メディア「${originalName}」の展開に失敗したためスキップしました。`);
            return null;
          }
        }
        const mimeType = guessMimeType(originalName);
        return {
          id: generateId(),
          filename: originalName,
          mimeType,
          blob: new Blob([bin as BlobPart], { type: mimeType }),
          size: bin.byteLength,
          createdAt: Date.now(),
        };
      });
      const assetsToAdd = importedAssets.filter((asset): asset is MediaAsset => asset !== null);
      for (let i = 0; i < assetsToAdd.length; i += 100) {
        await db.media.bulkAdd(assetsToAdd.slice(i, i + 100));
      }
      mediaImported += assetsToAdd.length;
    }

    // 2. col.crt 取得
    let colCrtSec = Math.floor(Date.now() / 1000);
    const crtRes = sqlite.exec('SELECT crt FROM col LIMIT 1');
    if (crtRes.length > 0 && crtRes[0].values.length > 0) {
      colCrtSec = Number(crtRes[0].values[0][0]) || colCrtSec;
    }

    // 3. デッキ・ノートタイプ取得
    const ankiDecks = readAnkiDecks(sqlite);
    const ankiNoteTypes = readAnkiNoteTypes(sqlite);

    const deckIdMap = new Map<string, string>();
    for (const [ankiDeckId, info] of ankiDecks.entries()) {
      const localDeckId = await ensureDeckPath(info.name);
      deckIdMap.set(ankiDeckId, localDeckId);
    }

    // 4. ノート読み込み
    const notesRes = sqlite.exec('SELECT id, mid, tags, flds FROM notes');
    const ankiNoteMap = new Map<
      string,
      { mid: string; tags: string[]; fields: string[]; noteType: NoteType; css: string }
    >();
    if (notesRes.length > 0) {
      for (const row of notesRes[0].values) {
        const nid = String(row[0]);
        const mid = String(row[1]);
        const tags = String(row[2] ?? '')
          .split(/\s+/)
          .map((t) => t.trim())
          .filter(Boolean);
        const fields = String(row[3] ?? '').split('\x1f');
        const ntInfo = ankiNoteTypes.get(mid);
        const isCloze =
          Boolean(ntInfo?.isCloze) || fields.some((f) => /\{\{c\d+::/.test(f));
        const isBidi = !isCloze && (ntInfo?.templateCount ?? 1) >= 2;
        const noteType: NoteType = isCloze
          ? 'cloze'
          : isBidi
            ? 'bidirectional'
            : 'basic';
        ankiNoteMap.set(nid, {
          mid,
          tags,
          fields,
          noteType,
          css: ntInfo?.css ?? '',
        });
      }
    }

    // 5. カード読み込み & ノートごとに集約して投入
    const cardsColsRes = sqlite.exec('PRAGMA table_info(cards)');
    const cardCols = new Set(
      cardsColsRes.length > 0 ? cardsColsRes[0].values.map((r) => String(r[1])) : [],
    );
    const hasDataCol = cardCols.has('data');
    const selectCardsSql = hasDataCol
      ? 'SELECT id, nid, did, ord, type, queue, due, ivl, factor, reps, lapses, data FROM cards'
      : 'SELECT id, nid, did, ord, type, queue, due, ivl, factor, reps, lapses FROM cards';

    const cardsRes = sqlite.exec(selectCardsSql);
    const cardsByAnkiNote = new Map<string, (string | number | Uint8Array | null)[][]>();
    if (cardsRes.length > 0) {
      for (const row of cardsRes[0].values) {
        const nid = String(row[1]);
        const list = cardsByAnkiNote.get(nid) ?? [];
        list.push(row);
        cardsByAnkiNote.set(nid, list);
      }
    }

    const nowMs = Date.now();
    const cardIdMap = new Map<string, { localCardId: string; localDeckId: string }>();

    for (const [ankiNid, nInfo] of ankiNoteMap.entries()) {
      const ankiCards = cardsByAnkiNote.get(ankiNid) ?? [];
      if (ankiCards.length === 0) {
        failures.push({
          index: Number(ankiNid),
          label: (nInfo.fields[0] ?? '').replace(/<[^>]*>/g, '').slice(0, 30),
          reason: '対応するカードレコードが見つかりませんでした',
        });
        continue;
      }

      const firstDid = String(ankiCards[0][2]);
      let localDeckId = deckIdMap.get(firstDid);
      if (!localDeckId) {
        localDeckId = await ensureDeckPath('インポート');
        deckIdMap.set(firstDid, localDeckId);
      }

      const front = nInfo.fields[0] ?? '';
      const back = nInfo.noteType === 'cloze' ? (nInfo.fields[1] ?? '') : (nInfo.fields[1] ?? '');
      const extra =
        nInfo.fields.length > 2 ? nInfo.fields.slice(2).filter(Boolean).join('\n') : '';

      if (!front.trim() && !back.trim()) {
        failures.push({
          index: Number(ankiNid),
          label: `ノートID ${ankiNid}`,
          reason: '表面と裏面が空のためスキップしました',
        });
        continue;
      }

      const localNoteId = generateId();
      const note: Note = {
        id: localNoteId,
        deckId: localDeckId,
        noteType: nInfo.noteType,
        front,
        back,
        extra,
        tags: nInfo.tags,
        payload: nInfo.css ? { ankiCss: nInfo.css } : undefined,
        createdAt: nowMs,
        updatedAt: nowMs,
        deletedAt: null,
      };

      const localCards: Card[] = ankiCards.map((row) => {
        const ankiCid = String(row[0]);
        const did = String(row[2]);
        const ord = Number(row[3]) || 0;
        const cardType = Number(row[4]) || 0;
        const queue = Number(row[5]) || 0;
        const due = Number(row[6]) || 0;
        const ivl = Number(row[7]) || 0;
        const factor = Number(row[8]) || 2500;
        const reps = Number(row[9]) || 0;
        const lapses = Number(row[10]) || 0;
        const dataJson = hasDataCol ? String(row[11] ?? '') : '';

        const converted = convertAnkiCardToFsrs({
          cardType,
          queue,
          due,
          ivl,
          factor,
          reps,
          lapses,
          dataJson,
          colCrtSec,
          nowMs,
        });
        if (converted.source === 'fsrs') fsrsDirectlyImported++;
        else if (converted.source === 'sm2') sm2Converted++;

        const cardDeckId = deckIdMap.get(did) ?? localDeckId;
        const localCardId = generateId();
        cardIdMap.set(ankiCid, { localCardId, localDeckId: cardDeckId });

        return {
          id: localCardId,
          noteId: localNoteId,
          deckId: cardDeckId,
          ordinal: ord,
          suspended: queue === -1,
          fsrs: converted.fsrs,
          createdAt: nowMs,
          updatedAt: nowMs,
          deletedAt: null,
        };
      });

      await db.transaction('rw', [db.notes, db.cards], async () => {
        await db.notes.add(note);
        await db.cards.bulkAdd(localCards);
      });
      notesCreated++;
      cardsCreated += localCards.length;
    }

    // 6. revlog 取込（存在すれば）
    const hasRevlog =
      sqlite.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='revlog'").length > 0;
    if (hasRevlog) {
      const revRes = sqlite.exec(
        'SELECT id, cid, ease, ivl, lastIvl, factor, time, type FROM revlog ORDER BY id',
      );
      if (revRes.length > 0) {
        const toInsert: Revlog[] = [];
        for (const row of revRes[0].values) {
          const revId = Number(row[0]);
          const ankiCid = String(row[1]);
          const mapped = cardIdMap.get(ankiCid);
          if (!mapped) continue;

          const ease = Number(row[2]);
          const rating = ([1, 2, 3, 4].includes(ease) ? ease : 3) as ReviewRating;
          const ivl = Number(row[3]) || 0;
          const factor = Number(row[5]) || 2500;
          const durationMs = Math.max(0, Number(row[6]) || 0);
          const revType = Number(row[7]) || 0;

          toInsert.push({
            id: `anki-${revId}-${ankiCid}`,
            cardId: mapped.localCardId,
            deckId: mapped.localDeckId,
            rating,
            state: (revType === 0 ? 1 : revType === 2 ? 3 : 2) as CardState,
            due: revId,
            stability: Math.max(0.5, ivl > 0 ? ivl : 1),
            difficulty: Math.min(10, Math.max(1, 11 - (factor / 1000 - 1.3) * 3.5)),
            elapsedDays: 0,
            scheduledDays: Math.max(0, ivl > 0 ? ivl : 0),
            durationMs,
            reviewedAt: revId,
          });
        }
        if (toInsert.length > 0) {
          await db.revlogs.bulkPut(toInsert);
          revlogsImported = toInsert.length;
        }
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/[ぁ-んァ-ヶ一-龠]/.test(msg)) throw err;
    throw new Error(
      `Ankiファイルの読み込みに失敗しました（${msg}）。Anki の「古いバージョンをサポート」にチェックを入れて再エクスポートすると読み込める場合があります。`,
    );
  } finally {
    sqlite.close();
  }

  const finalDeckCount = await db.decks.filter((d) => d.deletedAt === null).count();

  return {
    id: generateId(),
    format,
    filename,
    backupId,
    importedAt: Date.now(),
    decksCreated: Math.max(0, finalDeckCount - initialDeckCount),
    notesCreated,
    notesUpdated: 0,
    notesSkipped: 0,
    cardsCreated,
    mediaImported,
    revlogsImported,
    fsrsDirectlyImported,
    sm2Converted,
    warnings,
    failures,
  };
}

/**
 * テキスト中のメディア参照ファイル名を抽出（src="...", [sound:...]）
 */
function extractMediaReferences(text: string): string[] {
  const refs = new Set<string>();
  const imgRe = /<img[^>]+src=["']([^"']+)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = imgRe.exec(text)) !== null) {
    const src = m[1];
    if (!src.startsWith('http://') && !src.startsWith('https://') && !src.startsWith('data:')) {
      refs.add(src);
    }
  }
  const soundRe = /\[sound:([^\]]+)\]/gi;
  while ((m = soundRe.exec(text)) !== null) {
    refs.add(m[1].trim());
  }
  return Array.from(refs);
}

/**
 * RecallFlow のデータを Anki 互換の .apkg ファイルとしてエクスポート
 */
export async function exportAsApkg(deckIds?: Set<string>): Promise<{
  filename: string;
  blob: Blob;
  noteCount: number;
  cardCount: number;
  mediaCount: number;
}> {
  const SQL = await getSqlJs();
  const sqlite = new SQL.Database();

  const [allDecks, allNotes, allCards, allRevlogs, allMedia] = await Promise.all([
    db.decks.filter((d) => d.deletedAt === null).toArray(),
    db.notes.filter((n) => n.deletedAt === null).toArray(),
    db.cards.filter((c) => c.deletedAt === null).toArray(),
    db.revlogs.toArray(),
    db.media.toArray(),
  ]);

  const deckMap = getDeckMap(allDecks);
  const notes = deckIds ? allNotes.filter((n) => deckIds.has(n.deckId)) : allNotes;
  const noteIdSet = new Set(notes.map((n) => n.id));
  const cards = allCards.filter((c) => noteIdSet.has(c.noteId));

  // スキーマ作成（Anki collection.anki2 互換）
  sqlite.run(`
    CREATE TABLE col (
      id integer primary key, crt integer not null, mod integer not null, scm integer not null,
      ver integer not null, dty integer not null, usn integer not null, ls integer not null,
      conf text not null, models text not null, decks text not null, dconf text not null, tags text not null
    );
    CREATE TABLE notes (
      id integer primary key, guid text not null, mid integer not null, mod integer not null,
      usn integer not null, tags text not null, flds text not null, sfld integer not null,
      csum integer not null, flags integer not null, data text not null
    );
    CREATE TABLE cards (
      id integer primary key, nid integer not null, did integer not null, ord integer not null,
      mod integer not null, usn integer not null, type integer not null, queue integer not null,
      due integer not null, ivl integer not null, factor integer not null, reps integer not null,
      lapses integer not null, left integer not null, odue integer not null, odid integer not null,
      flags integer not null, data text not null
    );
    CREATE TABLE revlog (
      id integer primary key, cid integer not null, usn integer not null, ease integer not null,
      ivl integer not null, lastIvl integer not null, factor integer not null, time integer not null,
      type integer not null
    );
    CREATE TABLE graves (
      usn integer not null, oid integer not null, type integer not null
    );
  `);

  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const colCrtSec = nowSec;

  // Anki デッキID割り当て
  const ankiDecksJson: Record<string, Record<string, unknown>> = {
    '1': { id: 1, name: 'Default', mod: nowSec, desc: '', dyn: 0, conf: 1, usn: 0, collapsed: false },
  };
  const localToAnkiDeckId = new Map<string, number>();
  let deckSeq = 1700000000001;
  for (const d of allDecks) {
    const ankiDid = deckSeq++;
    localToAnkiDeckId.set(d.id, ankiDid);
    const fullName = getDeckPath(d.id, deckMap, '::');
    ankiDecksJson[String(ankiDid)] = {
      id: ankiDid,
      name: fullName,
      mod: nowSec,
      desc: d.description ?? '',
      dyn: 0,
      conf: 1,
      usn: 0,
      collapsed: false,
    };
  }

  // ノートタイプ定義（Basic / Bidirectional / Cloze）
  const MODEL_BASIC = 1700000001001;
  const MODEL_BIDI = 1700000001002;
  const MODEL_CLOZE = 1700000001003;

  const baseCss =
    '.card { font-family: system-ui, sans-serif; font-size: 20px; text-align: center; color: #0f172a; background: #fff; }';

  const modelsJson: Record<string, unknown> = {
    [MODEL_BASIC]: {
      id: MODEL_BASIC,
      name: 'RecallFlow Basic',
      type: 0,
      mod: nowSec,
      usn: 0,
      sortf: 0,
      did: 1,
      css: baseCss,
      flds: [
        { name: 'Front', ord: 0 },
        { name: 'Back', ord: 1 },
        { name: 'Extra', ord: 2 },
      ],
      tmpls: [
        {
          name: 'Card 1',
          ord: 0,
          qfmt: '{{Front}}',
          afmt: '{{FrontSide}}<hr id=answer>{{Back}}{{#Extra}}<div class="extra">{{Extra}}</div>{{/Extra}}',
        },
      ],
    },
    [MODEL_BIDI]: {
      id: MODEL_BIDI,
      name: 'RecallFlow Basic (and reversed card)',
      type: 0,
      mod: nowSec,
      usn: 0,
      sortf: 0,
      did: 1,
      css: baseCss,
      flds: [
        { name: 'Front', ord: 0 },
        { name: 'Back', ord: 1 },
        { name: 'Extra', ord: 2 },
      ],
      tmpls: [
        {
          name: 'Card 1',
          ord: 0,
          qfmt: '{{Front}}',
          afmt: '{{FrontSide}}<hr id=answer>{{Back}}{{#Extra}}<div class="extra">{{Extra}}</div>{{/Extra}}',
        },
        {
          name: 'Card 2',
          ord: 1,
          qfmt: '{{Back}}',
          afmt: '{{FrontSide}}<hr id=answer>{{Front}}{{#Extra}}<div class="extra">{{Extra}}</div>{{/Extra}}',
        },
      ],
    },
    [MODEL_CLOZE]: {
      id: MODEL_CLOZE,
      name: 'RecallFlow Cloze',
      type: 1,
      mod: nowSec,
      usn: 0,
      sortf: 0,
      did: 1,
      css: baseCss,
      flds: [
        { name: 'Text', ord: 0 },
        { name: 'Back Extra', ord: 1 },
      ],
      tmpls: [
        {
          name: 'Cloze',
          ord: 0,
          qfmt: '{{cloze:Text}}',
          afmt: '{{cloze:Text}}<br>{{Back Extra}}',
        },
      ],
    },
  };

  const dconfJson = {
    '1': {
      id: 1,
      name: 'Default',
      mod: nowSec,
      usn: 0,
      new: { perDay: 20 },
      rev: { perDay: 200 },
    },
  };

  sqlite.run(
    'INSERT INTO col VALUES (1, ?, ?, ?, 11, 0, 0, 0, ?, ?, ?, ?, ?)',
    [colCrtSec, nowMs, nowMs, '{}', JSON.stringify(modelsJson), JSON.stringify(ankiDecksJson), JSON.stringify(dconfJson), '{}'],
  );

  // ノート挿入 & メディア収集
  const mediaByName = new Map(allMedia.map((m) => [m.filename, m]));
  const referencedMediaNames = new Set<string>();
  const localToAnkiNoteId = new Map<string, number>();
  let noteSeq = nowMs - 100_000;

  for (const n of notes) {
    const ankiNid = noteSeq++;
    localToAnkiNoteId.set(n.id, ankiNid);

    const mid =
      n.noteType === 'cloze'
        ? MODEL_CLOZE
        : n.noteType === 'bidirectional'
          ? MODEL_BIDI
          : MODEL_BASIC;

    const flds =
      n.noteType === 'cloze'
        ? [n.front, [n.back, n.extra].filter(Boolean).join('\n')].join('\x1f')
        : [n.front, n.back, n.extra].join('\x1f');

    for (const ref of extractMediaReferences(`${n.front} ${n.back} ${n.extra}`)) {
      if (mediaByName.has(ref)) referencedMediaNames.add(ref);
    }

    const tagsStr = n.tags.length > 0 ? ` ${n.tags.join(' ')} ` : '';
    sqlite.run(
      'INSERT INTO notes VALUES (?, ?, ?, ?, 0, ?, ?, ?, 0, 0, ?)',
      [ankiNid, n.id.slice(0, 10), mid, nowSec, tagsStr, flds, n.front.slice(0, 100), ''],
    );
  }

  // カード挿入（FSRS s/d も cards.data に格納！）
  const localToAnkiCardId = new Map<string, number>();
  let cardSeq = nowMs - 50_000;

  for (const c of cards) {
    const ankiNid = localToAnkiNoteId.get(c.noteId);
    const ankiDid = localToAnkiDeckId.get(c.deckId) ?? 1;
    if (!ankiNid) continue;

    const ankiCid = cardSeq++;
    localToAnkiCardId.set(c.id, ankiCid);

    const cardType = c.fsrs.state;
    const queue = c.suspended ? -1 : c.fsrs.state;
    const ivl = Math.max(0, Math.round(c.fsrs.scheduled_days));
    const due =
      c.fsrs.state === 2
        ? Math.round(c.fsrs.due / 86_400_000 - colCrtSec / 86400)
        : Math.round(c.fsrs.due / 1000);
    const factor = Math.round(Math.max(1.3, 2.5 - (c.fsrs.difficulty - 5) * 0.15) * 1000);
    const dataJson =
      c.fsrs.stability > 0
        ? JSON.stringify({ s: Number(c.fsrs.stability.toFixed(4)), d: Number(c.fsrs.difficulty.toFixed(4)) })
        : '';

    sqlite.run(
      'INSERT INTO cards VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, ?)',
      [
        ankiCid,
        ankiNid,
        ankiDid,
        c.ordinal,
        nowSec,
        cardType,
        queue,
        due,
        ivl,
        factor,
        c.fsrs.reps,
        c.fsrs.lapses,
        dataJson,
      ],
    );
  }

  // revlog 挿入
  const usedRevIds = new Set<number>();
  for (const r of allRevlogs) {
    const ankiCid = localToAnkiCardId.get(r.cardId);
    if (!ankiCid) continue;
    let revId = Math.round(r.reviewedAt);
    while (usedRevIds.has(revId)) revId++;
    usedRevIds.add(revId);
    sqlite.run(
      'INSERT INTO revlog VALUES (?, ?, 0, ?, ?, 0, 2500, ?, ?)',
      [revId, ankiCid, r.rating, Math.round(r.scheduledDays), Math.round(r.durationMs), r.state === 0 ? 0 : 1],
    );
  }

  const dbBinary = sqlite.export();
  sqlite.close();

  // ZIP 梱包
  const zip = new JSZip();
  zip.file('collection.anki2', dbBinary);

  const mediaMap: Record<string, string> = {};
  let mIdx = 0;
  for (const fname of referencedMediaNames) {
    const asset = mediaByName.get(fname);
    if (!asset) continue;
    const key = String(mIdx++);
    mediaMap[key] = fname;
    const arr = await asset.blob.arrayBuffer();
    zip.file(key, new Uint8Array(arr));
  }
  zip.file('media', JSON.stringify(mediaMap));

  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  const dateStr = new Date().toISOString().slice(0, 10);

  return {
    filename: `recallflow-export-${dateStr}.apkg`,
    blob,
    noteCount: notes.length,
    cardCount: cards.length,
    mediaCount: mIdx,
  };
}

export { extractClozeOrdinals };
