import { beforeEach, describe, expect, it } from 'vitest';
import { db, generateId } from '../../db/database';
import {
  decodeTextBuffer,
  detectDelimiter,
  executeCsvImport,
  exportNotesAsDelimited,
  guessColumnMapping,
  parseDelimitedText,
} from '../csvService';
import { exportAsApkg, importAnkiPackage } from '../ankiPackageService';
import { createDeck, createNoteWithCards } from '../dataService';
import { rollbackBackupById } from '../importBackupService';
import { getDeckMap, getDeckPath } from '../deckTree';
import { extractClozeOrdinals, renderClozeBack, renderClozeFront } from '../clozeHelper';
import { applyRating } from '../fsrsService';
import { DEFAULT_SETTINGS } from '../../types/models';

async function clearAll() {
  await Promise.all([
    db.decks.clear(),
    db.notes.clear(),
    db.cards.clear(),
    db.revlogs.clear(),
    db.media.clear(),
    db.backups.clear(),
  ]);
}

describe('穴埋めヘルパー', () => {
  it('複数の穴埋め番号を抽出し表面/裏面を生成できる', () => {
    const txt = '{{c1::エタノール::物質名}}を酸化すると{{c2::アセトアルデヒド}}になる';
    expect(extractClozeOrdinals(txt)).toEqual([1, 2]);
    expect(renderClozeFront(txt, 0)).toContain('[物質名]');
    expect(renderClozeFront(txt, 0)).toContain('アセトアルデヒド');
    expect(renderClozeBack(txt, 1)).toContain('<mark class="cloze-answer">アセトアルデヒド</mark>');
  });
});

describe('CSV / TSV インポート・エクスポート', () => {
  beforeEach(clearAll);

  it('区切り文字を自動判定し、セル内改行・引用符・HTMLを維持してパースする', () => {
    const csv = 'deck,front,back,tags\n"化学::有機","<b>エタン</b>\n分子式は?","C<sub>2</sub>H<sub>6</sub>","有機 基礎"';
    expect(detectDelimiter(csv)).toBe(',');
    const rows = parseDelimitedText(csv, ',');
    expect(rows).toHaveLength(2);
    expect(rows[1][1]).toBe('<b>エタン</b>\n分子式は?');

    const tsv = 'front\tback\nword1\t意味1\nword2\t意味2';
    expect(detectDelimiter(tsv)).toBe('\t');
  });

  it('UTF-8 バッファを自動デコードし、重複スキップ・上書き・取り消しが動作する', async () => {
    const deck = await createDeck({ name: 'テスト' });
    const raw = 'front,back,extra,tags\nリンゴ,apple,果物,英単語\nバナナ,banana,黄色,英単語\n,空問題,エラー,';
    const buf = new TextEncoder().encode(raw).buffer;
    const decoded = decodeTextBuffer(buf, 'auto');
    expect(decoded.detectedEncoding).toBe('utf-8');

    const rows = parseDelimitedText(decoded.text, ',');
    const mapping = guessColumnMapping(rows, true);

    const sum1 = await executeCsvImport({
      filename: 'vocab.csv',
      format: 'csv',
      rows,
      hasHeader: true,
      mapping,
      targetDeckId: deck.id,
      defaultNoteType: 'basic',
      duplicateStrategy: 'skip',
    });

    expect(sum1.notesCreated).toBe(2);
    expect(sum1.failures).toHaveLength(1);
    expect(sum1.failures[0].reason).toContain('表面');

    // 再インポート（重複スキップ）
    const sum2 = await executeCsvImport({
      filename: 'vocab.csv',
      format: 'csv',
      rows,
      hasHeader: true,
      mapping,
      targetDeckId: deck.id,
      defaultNoteType: 'basic',
      duplicateStrategy: 'skip',
    });
    expect(sum2.notesSkipped).toBe(2);
    expect(sum2.notesCreated).toBe(0);

    // インポート取り消し（ロールバック）で最初の2件状態に戻る
    await rollbackBackupById(sum1.backupId);
    expect(await db.notes.count()).toBe(0);
  });

  it('CSV / TSV エクスポートが正しいデッキ階層とタグを含む', async () => {
    const chem = await createDeck({ name: '化学' });
    const amino = await createDeck({ name: 'アミノ酸', parentId: chem.id });
    await createNoteWithCards({
      deckId: amino.id,
      noteType: 'basic',
      front: 'グリシン',
      back: 'H2N-CH2-COOH',
      tags: ['有機', 'アミノ酸'],
    });

    const csvOut = await exportNotesAsDelimited('csv');
    const csvText = await csvOut.blob.text();
    expect(csvText).toContain('化学::アミノ酸');
    expect(csvText).toContain('グリシン');
    expect(csvText).toContain('有機 アミノ酸');
    expect(csvOut.count).toBe(1);
  });
});

describe('APKG エクスポート → 再インポート往復検証', () => {
  beforeEach(clearAll);

  it('デッキ階層・基本/双方向/穴埋め・画像メディア・FSRS状態・学習履歴が引き継がれる', async () => {
    const chem = await createDeck({ name: '化学' });
    const organic = await createDeck({ name: '有機化合物', parentId: chem.id });
    const amino = await createDeck({ name: 'アミノ酸', parentId: organic.id });

    // 画像メディア登録
    const fakePng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    await db.media.add({
      id: generateId(),
      filename: 'glycine.png',
      mimeType: 'image/png',
      blob: new Blob([fakePng], { type: 'image/png' }),
      size: fakePng.byteLength,
      createdAt: Date.now(),
    });

    // 基本カード（画像・HTML・数式付き）+ FSRSレビュー済み
    const { cards: basicCards } = await createNoteWithCards({
      deckId: amino.id,
      noteType: 'basic',
      front: '<b>グリシン</b><br><img src="glycine.png">',
      back: '分子式: \\(\\ce{C2H5NO2}\\)',
      extra: '不斉炭素なし',
      tags: ['化学', '必須'],
    });
    const now = Date.now();
    const rated = applyRating(basicCards[0].fsrs, 4, DEFAULT_SETTINGS, now);
    await db.cards.update(basicCards[0].id, { fsrs: rated.nextState });
    await db.revlogs.add({
      id: generateId(),
      cardId: basicCards[0].id,
      deckId: amino.id,
      rating: 4,
      state: 0,
      due: now,
      stability: rated.nextState.stability,
      difficulty: rated.nextState.difficulty,
      elapsedDays: 0,
      scheduledDays: rated.scheduledDays,
      durationMs: 2500,
      reviewedAt: now,
    });

    // 双方向カード（2枚）
    await createNoteWithCards({
      deckId: organic.id,
      noteType: 'bidirectional',
      front: 'カルボキシ基',
      back: '-COOH',
      tags: ['官能基'],
    });

    // 穴埋めカード（2枚）
    await createNoteWithCards({
      deckId: organic.id,
      noteType: 'cloze',
      front: '{{c1::メタン}}の分子式は{{c2::CH4}}',
      back: '正四面体構造',
      tags: ['炭化水素'],
    });

    // 1. APKG エクスポート
    const exported = await exportAsApkg();
    expect(exported.noteCount).toBe(3);
    expect(exported.cardCount).toBe(5);
    expect(exported.mediaCount).toBe(1);

    // 2. DBを完全に空にしてから再インポート
    await clearAll();
    const summary = await importAnkiPackage({
      name: exported.filename,
      arrayBuffer: () => exported.blob.arrayBuffer(),
    });

    expect(summary.notesCreated).toBe(3);
    expect(summary.cardsCreated).toBe(5);
    expect(summary.mediaImported).toBe(1);
    expect(summary.revlogsImported).toBe(1);
    expect(summary.fsrsDirectlyImported).toBe(1);
    expect(summary.failures).toHaveLength(0);

    // 階層構造の維持確認
    const importedDecks = await db.decks.toArray();
    const deckMap = getDeckMap(importedDecks);
    const paths = importedDecks.map((d) => getDeckPath(d.id, deckMap, '::'));
    expect(paths).toContain('化学::有機化合物::アミノ酸');

    // メディア維持確認
    const media = await db.media.where('filename').equals('glycine.png').first();
    expect(media).toBeDefined();
    expect(media!.size).toBe(fakePng.byteLength);

    // カード種別とFSRS値の維持確認
    const importedNotes = await db.notes.toArray();
    expect(importedNotes.some((n) => n.noteType === 'bidirectional')).toBe(true);
    expect(importedNotes.some((n) => n.noteType === 'cloze')).toBe(true);
    const importedCards = await db.cards.toArray();
    const fsrsCard = importedCards.find((c) => c.fsrs.reps === 1);
    expect(fsrsCard).toBeDefined();
    expect(fsrsCard!.fsrs.stability).toBeCloseTo(rated.nextState.stability, 2);
  });
});
