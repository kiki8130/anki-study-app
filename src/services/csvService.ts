import { db, generateId } from '../db/database';
import type { Card, Deck, Note, NoteType } from '../types/models';
import type { ImportFailure, ImportSummary } from '../types/importExport';
import { getDeckMap, getDeckPath } from './deckTree';
import { createDeck, createNoteWithCards, updateNoteWithCards } from './dataService';
import { createPreImportBackup } from './importBackupService';

export type TextEncodingOption = 'auto' | 'utf-8' | 'shift_jis';
export type DelimiterOption = 'auto' | '\t' | ',' | ';';
export type DuplicateStrategy = 'skip' | 'overwrite' | 'add';
export type FieldKey = 'ignore' | 'front' | 'back' | 'extra' | 'tags' | 'deck' | 'noteType';

export interface CsvColumnMapping {
  [colIndex: number]: FieldKey;
}

export interface DecodedTextResult {
  text: string;
  detectedEncoding: 'utf-8' | 'shift_jis';
}

export function decodeTextBuffer(
  buffer: ArrayBuffer,
  encoding: TextEncodingOption = 'auto',
): DecodedTextResult {
  const bytes = new Uint8Array(buffer);

  // UTF-8 BOM
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return {
      text: new TextDecoder('utf-8').decode(bytes.subarray(3)),
      detectedEncoding: 'utf-8',
    };
  }

  if (encoding === 'shift_jis') {
    return {
      text: new TextDecoder('shift_jis').decode(bytes),
      detectedEncoding: 'shift_jis',
    };
  }

  if (encoding === 'utf-8') {
    return {
      text: new TextDecoder('utf-8').decode(bytes),
      detectedEncoding: 'utf-8',
    };
  }

  // auto: UTF-8 strict 判定 → 失敗なら Shift_JIS
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { text, detectedEncoding: 'utf-8' };
  } catch {
    return {
      text: new TextDecoder('shift_jis').decode(bytes),
      detectedEncoding: 'shift_jis',
    };
  }
}

export function detectDelimiter(text: string): '\t' | ',' | ';' {
  const sampleLines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'))
    .slice(0, 15);

  if (sampleLines.length === 0) return '\t';

  const candidates: ('\t' | ',' | ';')[] = ['\t', ',', ';'];
  let best: '\t' | ',' | ';' = '\t';
  let bestScore = -1;

  for (const delim of candidates) {
    let total = 0;
    const counts: number[] = [];
    for (const line of sampleLines) {
      let inQuote = false;
      let count = 0;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
          if (inQuote && line[i + 1] === '"') i++;
          else inQuote = !inQuote;
        } else if (!inQuote && ch === delim) {
          count++;
        }
      }
      counts.push(count);
      total += count;
    }
    if (total === 0) continue;
    const nonZeroLines = counts.filter((c) => c > 0).length;
    const avg = total / sampleLines.length;
    const consistent = counts.every((c) => c === counts[0]);
    const score = nonZeroLines * 10 + (consistent ? 5 : 0) + Math.min(avg, 10) + (delim === '\t' ? 0.5 : 0);
    if (score > bestScore) {
      bestScore = score;
      best = delim;
    }
  }

  return best;
}

/**
 * RFC 4180準拠の区切り文字パーサー（セル内改行・""エスケープ対応）
 */
export function parseDelimitedText(text: string, delimiter: '\t' | ',' | ';'): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"') {
        if (next === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && field.length === 0) {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  // Ankiコメント行（#separator:tab 等）と完全空行を除外
  return rows.filter((r) => {
    if (r.length === 0) return false;
    if (r.length === 1 && r[0].trim() === '') return false;
    if (r[0].trimStart().startsWith('#')) return false;
    return true;
  });
}

export function guessColumnMapping(rows: string[][], hasHeader: boolean): CsvColumnMapping {
  const colCount = rows.reduce((m, r) => Math.max(m, r.length), 0);
  const mapping: CsvColumnMapping = {};

  if (hasHeader && rows.length > 0) {
    const header = rows[0].map((h) => h.trim().toLowerCase());
    for (let i = 0; i < colCount; i++) {
      const h = header[i] ?? '';
      if (/^(front|question|表|表面|問題|単語|語句)$/.test(h)) mapping[i] = 'front';
      else if (/^(back|answer|裏|裏面|解答|答え|意味|訳)$/.test(h)) mapping[i] = 'back';
      else if (/^(extra|hint|note|補足|解説|メモ|例文)$/.test(h)) mapping[i] = 'extra';
      else if (/^(tags?|タグ)$/.test(h)) mapping[i] = 'tags';
      else if (/^(deck|デッキ|分類)$/.test(h)) mapping[i] = 'deck';
      else if (/^(type|notetype|note_type|種別|種類|形式)$/.test(h)) mapping[i] = 'noteType';
      else mapping[i] = 'ignore';
    }
  }

  const assigned = Object.values(mapping);
  if (!assigned.includes('front') && colCount >= 1) mapping[0] = 'front';
  if (!assigned.includes('back') && colCount >= 2) mapping[1] = 'back';
  if (!assigned.includes('extra') && colCount >= 3 && (!mapping[2] || mapping[2] === 'ignore')) mapping[2] = 'extra';
  if (!assigned.includes('tags') && colCount >= 4 && (!mapping[3] || mapping[3] === 'ignore')) mapping[3] = 'tags';

  for (let i = 0; i < colCount; i++) {
    if (!mapping[i]) mapping[i] = 'ignore';
  }
  return mapping;
}

function normalizeForDup(s: string): string {
  return s.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
}

function parseNoteTypeValue(raw: string, fallback: NoteType): NoteType {
  const v = raw.trim().toLowerCase();
  if (v === 'bidirectional' || v === '双方向' || v === 'both') return 'bidirectional';
  if (v === 'cloze' || v === '穴埋め') return 'cloze';
  if (v === 'basic' || v === '基本') return 'basic';
  return fallback;
}

export async function ensureDeckPath(pathStr: string): Promise<string> {
  const parts = pathStr
    .split(/::|\x1f/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) {
    const d = await createDeck({ name: 'インポート' });
    return d.id;
  }

  const allDecks = await db.decks.filter((d) => d.deletedAt === null).toArray();
  let parentId: string | null = null;
  for (const name of parts) {
    let existing = allDecks.find(
      (d) => d.deletedAt === null && d.parentId === parentId && d.name === name,
    );
    if (!existing) {
      existing = await createDeck({ name, parentId });
      allDecks.push(existing);
    }
    parentId = existing.id;
  }
  return parentId!;
}

export interface CsvImportOptions {
  filename: string;
  format: 'csv' | 'tsv' | 'txt';
  rows: string[][];
  hasHeader: boolean;
  mapping: CsvColumnMapping;
  targetDeckId: string;
  defaultNoteType: NoteType;
  duplicateStrategy: DuplicateStrategy;
}

export async function executeCsvImport(opts: CsvImportOptions): Promise<ImportSummary> {
  const backupId = await createPreImportBackup(opts.filename);
  const dataRows = opts.hasHeader ? opts.rows.slice(1) : opts.rows;

  const [existingNotes, existingDecks] = await Promise.all([
    db.notes.filter((n) => n.deletedAt === null).toArray(),
    db.decks.filter((d) => d.deletedAt === null).toArray(),
  ]);

  const initialDeckCount = existingDecks.length;
  const dupMap = new Map<string, Note>();
  for (const n of existingNotes) {
    dupMap.set(`${normalizeForDup(n.front)}|||${normalizeForDup(n.back)}`, n);
  }

  let notesCreated = 0;
  let notesUpdated = 0;
  let notesSkipped = 0;
  let cardsCreated = 0;
  const failures: ImportFailure[] = [];
  const warnings: string[] = [];

  for (let i = 0; i < dataRows.length; i++) {
    const row = dataRows[i];
    const rowNum = opts.hasHeader ? i + 2 : i + 1;
    let front = '';
    let back = '';
    let extra = '';
    let tagsRaw = '';
    let deckRaw = '';
    let noteTypeRaw = '';

    for (let col = 0; col < row.length; col++) {
      const key = opts.mapping[col] ?? 'ignore';
      const val = row[col] ?? '';
      if (key === 'front') front = val;
      else if (key === 'back') back = val;
      else if (key === 'extra') extra = val;
      else if (key === 'tags') tagsRaw = val;
      else if (key === 'deck') deckRaw = val;
      else if (key === 'noteType') noteTypeRaw = val;
    }

    if (!front.trim()) {
      failures.push({ index: rowNum, label: `${rowNum}行目`, reason: '表面（問題）が空です' });
      continue;
    }

    const noteType = noteTypeRaw
      ? parseNoteTypeValue(noteTypeRaw, opts.defaultNoteType)
      : opts.defaultNoteType;

    // 穴埋めカードは裏面が空でも許容
    if (!back.trim() && noteType !== 'cloze') {
      failures.push({
        index: rowNum,
        label: front.slice(0, 30),
        reason: '裏面（解答）が空です',
      });
      continue;
    }

    const tags = tagsRaw
      .split(/[,、\s]+/)
      .map((t) => t.trim())
      .filter(Boolean);

    const deckId = deckRaw.trim()
      ? await ensureDeckPath(deckRaw.trim())
      : opts.targetDeckId;

    const dupKey = `${normalizeForDup(front)}|||${normalizeForDup(back)}`;
    const existing = dupMap.get(dupKey);

    try {
      if (existing && opts.duplicateStrategy === 'skip') {
        notesSkipped++;
        continue;
      }
      if (existing && opts.duplicateStrategy === 'overwrite') {
        await updateNoteWithCards(existing.id, {
          deckId,
          noteType,
          front,
          back,
          extra,
          tags,
        });
        notesUpdated++;
        continue;
      }

      const { note, cards } = await createNoteWithCards({
        deckId,
        noteType,
        front,
        back,
        extra,
        tags,
      });
      dupMap.set(dupKey, note);
      notesCreated++;
      cardsCreated += cards.length;
    } catch (err) {
      failures.push({
        index: rowNum,
        label: front.slice(0, 30),
        reason: err instanceof Error ? err.message : '保存中にエラーが発生しました',
      });
    }
  }

  const finalDeckCount = await db.decks.filter((d) => d.deletedAt === null).count();

  return {
    id: generateId(),
    format: opts.format,
    filename: opts.filename,
    backupId,
    importedAt: Date.now(),
    decksCreated: Math.max(0, finalDeckCount - initialDeckCount),
    notesCreated,
    notesUpdated,
    notesSkipped,
    cardsCreated,
    mediaImported: 0,
    revlogsImported: 0,
    fsrsDirectlyImported: 0,
    sm2Converted: 0,
    warnings,
    failures,
  };
}

function escapeDelimitedCell(value: string, delimiter: string): string {
  const needsQuote =
    value.includes(delimiter) || value.includes('"') || value.includes('\n') || value.includes('\r');
  if (!needsQuote) return value;
  return `"${value.replace(/"/g, '""')}"`;
}

export async function exportNotesAsDelimited(
  format: 'csv' | 'tsv',
  deckIds?: Set<string>,
): Promise<{ filename: string; blob: Blob; count: number }> {
  const [decks, notes] = await Promise.all([
    db.decks.filter((d) => d.deletedAt === null).toArray(),
    db.notes.filter((n) => n.deletedAt === null).toArray(),
  ]);
  const deckMap = getDeckMap(decks);
  const targetNotes = deckIds ? notes.filter((n) => deckIds.has(n.deckId)) : notes;

  const delimiter = format === 'csv' ? ',' : '\t';
  const header = ['deck', 'type', 'front', 'back', 'extra', 'tags'];
  const lines = [header.join(delimiter)];

  for (const n of targetNotes) {
    const deckPath = getDeckPath(n.deckId, deckMap, '::');
    const row = [
      deckPath,
      n.noteType,
      n.front,
      n.back,
      n.extra,
      n.tags.join(' '),
    ].map((cell) => escapeDelimitedCell(cell, delimiter));
    lines.push(row.join(delimiter));
  }

  // Excel互換のBOM付きUTF-8
  const bom = '\ufeff';
  const mime = format === 'csv' ? 'text/csv;charset=utf-8' : 'text/tab-separated-values;charset=utf-8';
  const blob = new Blob([bom + lines.join('\r\n')], { type: mime });
  const dateStr = new Date().toISOString().slice(0, 10);

  return {
    filename: `recallflow-export-${dateStr}.${format}`,
    blob,
    count: targetNotes.length,
  };
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * 既存ノートとの重複件数を事前カウント
 */
export function countPotentialDuplicates(
  rows: string[][],
  hasHeader: boolean,
  mapping: CsvColumnMapping,
  existingNotes: Note[],
): number {
  const existingSet = new Set(
    existingNotes
      .filter((n) => n.deletedAt === null)
      .map((n) => `${normalizeForDup(n.front)}|||${normalizeForDup(n.back)}`),
  );
  const dataRows = hasHeader ? rows.slice(1) : rows;
  let count = 0;
  for (const row of dataRows) {
    let front = '';
    let back = '';
    for (let col = 0; col < row.length; col++) {
      const k = mapping[col];
      if (k === 'front') front = row[col] ?? '';
      else if (k === 'back') back = row[col] ?? '';
    }
    if (front.trim() && existingSet.has(`${normalizeForDup(front)}|||${normalizeForDup(back)}`)) {
      count++;
    }
  }
  return count;
}

export type { Card, Deck };
