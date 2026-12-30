export interface ImportFailure {
  index: number;
  label: string;
  reason: string;
}

export interface ImportSummary {
  id: string;
  format: 'csv' | 'tsv' | 'txt' | 'apkg' | 'colpkg';
  filename: string;
  backupId: string;
  importedAt: number;
  decksCreated: number;
  notesCreated: number;
  notesUpdated: number;
  notesSkipped: number;
  cardsCreated: number;
  mediaImported: number;
  revlogsImported: number;
  fsrsDirectlyImported: number;
  sm2Converted: number;
  warnings: string[];
  failures: ImportFailure[];
}

export type CompatibilityLevel = 'supported' | 'partial' | 'unsupported';

export interface CompatibilityItem {
  item: string;
  csvTsv: CompatibilityLevel;
  apkgColpkg: CompatibilityLevel;
  exportApkg: CompatibilityLevel;
  note: string;
}

export const ANKI_COMPATIBILITY_MATRIX: CompatibilityItem[] = [
  { item: '基本カード（表・裏・補足）', csvTsv: 'supported', apkgColpkg: 'supported', exportApkg: 'supported', note: '' },
  { item: '双方向カード', csvTsv: 'supported', apkgColpkg: 'supported', exportApkg: 'supported', note: '表→裏・裏→表を個別管理' },
  { item: '穴埋めカード（{{c1::...}}）', csvTsv: 'supported', apkgColpkg: 'supported', exportApkg: 'supported', note: '番号ごとにカード自動生成' },
  { item: 'デッキ階層（親::子::孫）', csvTsv: 'supported', apkgColpkg: 'supported', exportApkg: 'supported', note: ':: / \\x1f 両形式対応' },
  { item: 'タグ', csvTsv: 'supported', apkgColpkg: 'supported', exportApkg: 'supported', note: '' },
  { item: 'HTML・CSS書式 / 改行', csvTsv: 'supported', apkgColpkg: 'supported', exportApkg: 'supported', note: '安全化(DOMPurify)して保持' },
  { item: '数式（LaTeX / MathJax / 化学反応式）', csvTsv: 'supported', apkgColpkg: 'supported', exportApkg: 'supported', note: 'KaTeX + mhchem で描画' },
  { item: '画像・音声メディア', csvTsv: 'unsupported', apkgColpkg: 'supported', exportApkg: 'supported', note: 'IndexedDBへ保存・出力' },
  { item: 'FSRSデータ（s / d）', csvTsv: 'unsupported', apkgColpkg: 'partial', exportApkg: 'partial', note: 'cards.data内のs/dがあれば直接取込' },
  { item: 'SM-2復習予定日（due/ivl）', csvTsv: 'unsupported', apkgColpkg: 'partial', exportApkg: 'partial', note: '安定性・難易度に近似変換して維持' },
  { item: '学習履歴（revlog）', csvTsv: 'unsupported', apkgColpkg: 'partial', exportApkg: 'partial', note: '重複排除して取込・出力' },
  { item: '新形式 .anki21b（zstd圧縮）', csvTsv: 'unsupported', apkgColpkg: 'partial', exportApkg: 'unsupported', note: 'fzstdで展開（特殊protobufは一部注意）' },
  { item: '化学構造式（画像・SMILES）', csvTsv: 'partial', apkgColpkg: 'supported', exportApkg: 'supported', note: '画像埋込は完全保持' },
  { item: 'アドオン独自JSテンプレート', csvTsv: 'unsupported', apkgColpkg: 'unsupported', exportApkg: 'unsupported', note: 'セキュリティのためJSは実行しない' },
];
