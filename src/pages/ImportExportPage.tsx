import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  Download,
  FileArchive,
  FileSpreadsheet,
  Info,
  Undo2,
  Upload,
  XCircle,
} from 'lucide-react';
import type { Deck, Note, NoteType } from '../types/models';
import {
  ANKI_COMPATIBILITY_MATRIX,
  type CompatibilityLevel,
  type ImportSummary,
} from '../types/importExport';
import { flattenDecks, getDescendantDeckIds } from '../services/deckTree';
import {
  countPotentialDuplicates,
  decodeTextBuffer,
  detectDelimiter,
  executeCsvImport,
  exportNotesAsDelimited,
  guessColumnMapping,
  parseDelimitedText,
  triggerBlobDownload,
  type CsvColumnMapping,
  type DelimiterOption,
  type DuplicateStrategy,
  type FieldKey,
  type TextEncodingOption,
} from '../services/csvService';
import { exportAsApkg, importAnkiPackage } from '../services/ankiPackageService';
import { rollbackBackupById } from '../services/importBackupService';

interface ImportExportPageProps {
  decks: Deck[];
  notes: Note[];
  onNotify: (msg: string) => void;
}

const FIELD_OPTIONS: { value: FieldKey; label: string }[] = [
  { value: 'ignore', label: '取り込まない' },
  { value: 'front', label: '表面（問題）' },
  { value: 'back', label: '裏面（解答）' },
  { value: 'extra', label: '補足・解説' },
  { value: 'tags', label: 'タグ' },
  { value: 'deck', label: 'デッキ階層' },
  { value: 'noteType', label: 'カード形式' },
];

function compatBadge(level: CompatibilityLevel) {
  if (level === 'supported') {
    return <span className="font-semibold text-emerald-600 dark:text-emerald-400">○ 対応</span>;
  }
  if (level === 'partial') {
    return <span className="font-semibold text-amber-600 dark:text-amber-400">△ 一部</span>;
  }
  return <span className="text-[var(--text-muted)]">× 非対応</span>;
}

export function ImportExportPage({ decks, notes, onNotify }: ImportExportPageProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const flatDecks = useMemo(() => flattenDecks(decks), [decks]);

  // 共通状態
  const [busy, setBusy] = useState(false);
  const [lastSummary, setLastSummary] = useState<ImportSummary | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);

  // CSV/TSV プレビュー状態
  const [pendingBuffer, setPendingBuffer] = useState<ArrayBuffer | null>(null);
  const [pendingFilename, setPendingFilename] = useState('');
  const [pendingFormat, setPendingFormat] = useState<'csv' | 'tsv' | 'txt'>('csv');
  const [encodingOpt, setEncodingOpt] = useState<TextEncodingOption>('auto');
  const [detectedEncoding, setDetectedEncoding] = useState<'utf-8' | 'shift_jis'>('utf-8');
  const [delimiterOpt, setDelimiterOpt] = useState<DelimiterOption>('auto');
  const [detectedDelimiter, setDetectedDelimiter] = useState<'\t' | ',' | ';'>('\t');
  const [hasHeader, setHasHeader] = useState(true);
  const [mapping, setMapping] = useState<CsvColumnMapping>({});
  const [targetDeckId, setTargetDeckId] = useState<string>(flatDecks[0]?.deck.id ?? '');
  const [defaultNoteType, setDefaultNoteType] = useState<NoteType>('basic');
  const [dupStrategy, setDupStrategy] = useState<DuplicateStrategy>('skip');

  // エクスポート対象
  const [exportDeckId, setExportDeckId] = useState<string>('');

  const parsedRows = useMemo(() => {
    if (!pendingBuffer) return [];
    const decoded = decodeTextBuffer(pendingBuffer, encodingOpt);
    setDetectedEncoding(decoded.detectedEncoding);
    const delim = delimiterOpt === 'auto' ? detectDelimiter(decoded.text) : delimiterOpt;
    setDetectedDelimiter(delim);
    return parseDelimitedText(decoded.text, delim);
  }, [pendingBuffer, encodingOpt, delimiterOpt]);

  const effectiveMapping = useMemo<CsvColumnMapping>(() => {
    if (Object.keys(mapping).length > 0) return mapping;
    return guessColumnMapping(parsedRows, hasHeader);
  }, [mapping, parsedRows, hasHeader]);

  const dupCount = useMemo(() => {
    if (parsedRows.length === 0) return 0;
    return countPotentialDuplicates(parsedRows, hasHeader, effectiveMapping, notes);
  }, [parsedRows, hasHeader, effectiveMapping, notes]);

  const colCount = useMemo(
    () => parsedRows.reduce((m, r) => Math.max(m, r.length), 0),
    [parsedRows],
  );

  const handleSelectedFile = async (file: File) => {
    setErrorMsg(null);
    setLastSummary(null);
    const lower = file.name.toLowerCase();

    // APKG / COLPKG は即座に解析・取込
    if (lower.endsWith('.apkg') || lower.endsWith('.colpkg')) {
      setPendingBuffer(null);
      setBusy(true);
      try {
        const summary = await importAnkiPackage(file);
        setLastSummary(summary);
        onNotify(
          `${summary.filename} からノート ${summary.notesCreated} 件 / カード ${summary.cardsCreated} 枚を取り込みました`,
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Ankiファイルの読み込みに失敗しました';
        setErrorMsg(msg);
        onNotify(msg);
      } finally {
        setBusy(false);
      }
      return;
    }

    // CSV / TSV / TXT はプレビュー＆列マッピング画面へ
    if (lower.endsWith('.csv') || lower.endsWith('.tsv') || lower.endsWith('.txt')) {
      const buf = await file.arrayBuffer();
      const fmt: 'csv' | 'tsv' | 'txt' = lower.endsWith('.tsv')
        ? 'tsv'
        : lower.endsWith('.txt')
          ? 'txt'
          : 'csv';
      const decoded = decodeTextBuffer(buf, 'auto');
      const delim = detectDelimiter(decoded.text);
      const rows = parseDelimitedText(decoded.text, delim);
      const guessed = guessColumnMapping(rows, true);

      setPendingBuffer(buf);
      setPendingFilename(file.name);
      setPendingFormat(fmt);
      setEncodingOpt('auto');
      setDelimiterOpt('auto');
      setHasHeader(true);
      setMapping(guessed);
      if (!targetDeckId && flatDecks.length > 0) {
        setTargetDeckId(flatDecks[0].deck.id);
      }
      return;
    }

    setErrorMsg('対応形式は .csv / .tsv / .txt / .apkg / .colpkg です。');
  };

  const handleRunCsvImport = async () => {
    if (parsedRows.length === 0) return;
    if (!targetDeckId && !Object.values(effectiveMapping).includes('deck')) {
      setErrorMsg('インポート先デッキを選択してください。');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const summary = await executeCsvImport({
        filename: pendingFilename,
        format: pendingFormat,
        rows: parsedRows,
        hasHeader,
        mapping: effectiveMapping,
        targetDeckId,
        defaultNoteType,
        duplicateStrategy: dupStrategy,
      });
      setLastSummary(summary);
      setPendingBuffer(null);
      onNotify(
        `インポート完了: 新規 ${summary.notesCreated} / 更新 ${summary.notesUpdated} / スキップ ${summary.notesSkipped}`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'インポートに失敗しました');
    } finally {
      setBusy(false);
    }
  };

  const handleRollback = async () => {
    if (!lastSummary?.backupId) return;
    setBusy(true);
    try {
      const res = await rollbackBackupById(lastSummary.backupId);
      setLastSummary(null);
      onNotify(
        `インポート前の状態に復元しました（デッキ ${res.decks} / ノート ${res.notes} / カード ${res.cards}）`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '復元に失敗しました');
    } finally {
      setBusy(false);
    }
  };

  const getExportDeckIds = (): Set<string> | undefined => {
    if (!exportDeckId) return undefined;
    return getDescendantDeckIds(decks, exportDeckId);
  };

  const handleExportDelimited = async (format: 'csv' | 'tsv') => {
    setBusy(true);
    try {
      const { blob, filename, count } = await exportNotesAsDelimited(format, getExportDeckIds());
      triggerBlobDownload(blob, filename);
      onNotify(`${format.toUpperCase()} を出力しました（${count} ノート）`);
    } finally {
      setBusy(false);
    }
  };

  const handleExportApkg = async () => {
    setBusy(true);
    try {
      const { blob, filename, noteCount, cardCount, mediaCount } = await exportAsApkg(
        getExportDeckIds(),
      );
      triggerBlobDownload(blob, filename);
      onNotify(
        `APKG を出力しました（ノート ${noteCount} / カード ${cardCount} / メディア ${mediaCount}）`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'APKGエクスポートに失敗しました');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-[var(--text-primary)]">
          <ArrowLeftRight className="h-6 w-6 text-blue-600 dark:text-blue-400" />
          インポート・エクスポート
        </h1>
        <p className="mt-1 text-sm text-[var(--text-muted)]">
          CSV / TSV / TXT / Anki（.apkg / .colpkg）の双方向互換。処理はすべて端末内で完結し、外部サーバーへ送信されません。
        </p>
      </div>

      {/* エラー表示 */}
      {errorMsg && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
          <XCircle className="mt-0.5 h-5 w-5 shrink-0" />
          <div>{errorMsg}</div>
        </div>
      )}

      {/* インポート結果レポート */}
      {lastSummary && (
        <section className="space-y-4 rounded-2xl border border-emerald-200 bg-emerald-50/50 p-5 dark:border-emerald-900/60 dark:bg-emerald-950/20">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
              <h2 className="text-sm font-bold text-[var(--text-primary)]">
                インポート完了：{lastSummary.filename}
              </h2>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={handleRollback}
              className="inline-flex items-center gap-1.5 rounded-xl border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-600 transition hover:bg-red-50 dark:border-red-900 dark:bg-slate-900 dark:text-red-400"
            >
              <Undo2 className="h-3.5 w-3.5" /> このインポートを取り消す
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-4">
            <div className="rounded-xl bg-[var(--bg-surface)] p-3">
              <div className="text-[var(--text-muted)]">作成デッキ</div>
              <div className="mt-1 text-lg font-bold">{lastSummary.decksCreated}</div>
            </div>
            <div className="rounded-xl bg-[var(--bg-surface)] p-3">
              <div className="text-[var(--text-muted)]">ノート追加 / 更新</div>
              <div className="mt-1 text-lg font-bold">
                {lastSummary.notesCreated} <span className="text-xs font-normal text-[var(--text-muted)]">/ {lastSummary.notesUpdated}</span>
              </div>
            </div>
            <div className="rounded-xl bg-[var(--bg-surface)] p-3">
              <div className="text-[var(--text-muted)]">生成カード / スキップ</div>
              <div className="mt-1 text-lg font-bold">
                {lastSummary.cardsCreated} <span className="text-xs font-normal text-[var(--text-muted)]">/ {lastSummary.notesSkipped}</span>
              </div>
            </div>
            <div className="rounded-xl bg-[var(--bg-surface)] p-3">
              <div className="text-[var(--text-muted)]">メディア / 履歴</div>
              <div className="mt-1 text-lg font-bold">
                {lastSummary.mediaImported} <span className="text-xs font-normal text-[var(--text-muted)]">/ {lastSummary.revlogsImported}</span>
              </div>
            </div>
          </div>

          {(lastSummary.fsrsDirectlyImported > 0 || lastSummary.sm2Converted > 0) && (
            <div className="text-xs text-[var(--text-secondary)]">
              スケジュール引き継ぎ：FSRS直接取込 <strong>{lastSummary.fsrsDirectlyImported}</strong> 枚 / SM-2近似変換 <strong>{lastSummary.sm2Converted}</strong> 枚
            </div>
          )}

          {lastSummary.warnings.length > 0 && (
            <div className="rounded-xl bg-amber-50 p-3 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
              <div className="mb-1 flex items-center gap-1 font-semibold">
                <AlertTriangle className="h-3.5 w-3.5" /> 検出情報・注意
              </div>
              <ul className="list-inside list-disc space-y-0.5">
                {lastSummary.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          {lastSummary.failures.length > 0 && (
            <div className="rounded-xl border border-red-200 bg-white/80 p-3 text-xs dark:border-red-900/50 dark:bg-slate-900/60">
              <div className="mb-1.5 font-semibold text-red-600 dark:text-red-400">
                取り込めなかった項目（{lastSummary.failures.length} 件）
              </div>
              <div className="max-h-40 space-y-1 overflow-y-auto">
                {lastSummary.failures.map((f, i) => (
                  <div key={i} className="flex gap-2">
                    <span className="shrink-0 font-mono text-[var(--text-muted)]">#{f.index}</span>
                    <span className="truncate font-medium text-[var(--text-primary)]">{f.label}</span>
                    <span className="text-red-600 dark:text-red-400">— {f.reason}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* インポートドロップゾーン */}
      <section className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-surface)] p-5">
        <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
          <Upload className="h-4 w-4 text-blue-600 dark:text-blue-400" />
          ファイルをインポート
        </h2>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            const f = e.dataTransfer.files?.[0];
            if (f) void handleSelectedFile(f);
          }}
          onClick={() => !busy && fileInputRef.current?.click()}
          className={`flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed p-8 text-center transition ${
            dragActive
              ? 'border-blue-500 bg-blue-50/60 dark:bg-blue-950/30'
              : 'border-[var(--border-color)] hover:border-blue-400 hover:bg-[var(--bg-subtle)]/40'
          }`}
        >
          <FileArchive className="h-10 w-10 text-blue-600 dark:text-blue-400" />
          <p className="mt-3 text-sm font-semibold text-[var(--text-primary)]">
            {busy ? '読み込み・変換処理中...' : 'クリックまたはドラッグ＆ドロップでファイルを選択'}
          </p>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            対応形式: .apkg / .colpkg（Anki） / .csv / .tsv / .txt（UTF-8・Shift_JIS自動判定）
          </p>
          <p className="mt-2 rounded-xl bg-[var(--bg-subtle)] px-3 py-1 text-[11px] leading-relaxed text-[var(--text-secondary)]">
            インポート前に自動バックアップを作成し、いつでも取り消しできます
          </p>
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.tsv,.txt,.apkg,.colpkg"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleSelectedFile(f);
              e.target.value = '';
            }}
          />
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-blue-50/70 px-4 py-3 dark:bg-blue-950/20">
          <div>
            <div className="text-sm font-semibold text-[var(--text-primary)]">LEAPをすぐに使う</div>
            <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
              音声なし・親デッキなしのLEAP（2,300枚）
            </div>
          </div>
          <a
            href={`${import.meta.env.BASE_URL}LEAP_音声なし.apkg`}
            download="LEAP_音声なし.apkg"
            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-blue-700"
          >
            <Download className="h-3.5 w-3.5" /> APKGをダウンロード
          </a>
        </div>

        {/* CSV/TSV プレビュー＆列マッピング */}
        {pendingBuffer && parsedRows.length > 0 && (
          <div className="mt-5 space-y-4 border-t border-[var(--border-color)] pt-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-semibold text-[var(--text-primary)]">
                プレビューと列対応付け：{pendingFilename}（全 {parsedRows.length} 行）
              </div>
              <button
                type="button"
                onClick={() => setPendingBuffer(null)}
                className="text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                キャンセル
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-4">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
                  文字コード（検出: {detectedEncoding}）
                </label>
                <select
                  value={encodingOpt}
                  onChange={(e) => setEncodingOpt(e.target.value as TextEncodingOption)}
                  className="w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-base)] px-3 py-2 text-xs"
                >
                  <option value="auto">自動判定</option>
                  <option value="utf-8">UTF-8</option>
                  <option value="shift_jis">Shift_JIS</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
                  区切り文字（検出: {detectedDelimiter === '\t' ? 'タブ' : detectedDelimiter}）
                </label>
                <select
                  value={delimiterOpt}
                  onChange={(e) => setDelimiterOpt(e.target.value as DelimiterOption)}
                  className="w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-base)] px-3 py-2 text-xs"
                >
                  <option value="auto">自動判定</option>
                  <option value="\t">タブ（TSV）</option>
                  <option value=",">カンマ（CSV）</option>
                  <option value=";">セミコロン</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
                  インポート先デッキ
                </label>
                <select
                  value={targetDeckId}
                  onChange={(e) => setTargetDeckId(e.target.value)}
                  className="w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-base)] px-3 py-2 text-xs"
                >
                  {flatDecks.map((opt) => (
                    <option key={opt.deck.id} value={opt.deck.id}>
                      {opt.fullPath}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
                  デフォルト形式
                </label>
                <select
                  value={defaultNoteType}
                  onChange={(e) => setDefaultNoteType(e.target.value as NoteType)}
                  className="w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-base)] px-3 py-2 text-xs"
                >
                  <option value="basic">基本カード</option>
                  <option value="bidirectional">双方向カード</option>
                  <option value="cloze">穴埋めカード</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[var(--bg-subtle)]/70 p-3 text-xs">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={hasHeader}
                  onChange={(e) => setHasHeader(e.target.checked)}
                  className="accent-blue-600"
                />
                1行目をヘッダーとして扱う
              </label>

              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[var(--text-secondary)]">
                  重複検出: <strong>{dupCount}</strong> 件 →
                </span>
                <select
                  value={dupStrategy}
                  onChange={(e) => setDupStrategy(e.target.value as DuplicateStrategy)}
                  className="rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs"
                >
                  <option value="skip">スキップ</option>
                  <option value="overwrite">上書き</option>
                  <option value="add">新規追加</option>
                </select>
              </div>
            </div>

            {/* プレビュー表 */}
            <div className="overflow-x-auto rounded-xl border border-[var(--border-color)]">
              <table className="w-full text-left text-xs">
                <thead className="bg-[var(--bg-subtle)]">
                  <tr>
                    {Array.from({ length: colCount }).map((_, colIdx) => (
                      <th key={colIdx} className="min-w-[140px] border-b border-[var(--border-color)] p-2">
                        <div className="mb-1 text-[10px] text-[var(--text-muted)]">列 {colIdx + 1}</div>
                        <select
                          value={effectiveMapping[colIdx] ?? 'ignore'}
                          onChange={(e) =>
                            setMapping((prev) => ({
                              ...effectiveMapping,
                              ...prev,
                              [colIdx]: e.target.value as FieldKey,
                            }))
                          }
                          className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] px-2 py-1 text-xs font-medium"
                        >
                          {FIELD_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {parsedRows.slice(hasHeader ? 1 : 0, hasHeader ? 6 : 5).map((row, rIdx) => (
                    <tr key={rIdx} className="border-b border-[var(--border-color)] last:border-b-0">
                      {Array.from({ length: colCount }).map((_, cIdx) => (
                        <td key={cIdx} className="max-w-[220px] truncate px-2.5 py-2 text-[var(--text-secondary)]">
                          {row[cIdx] ?? ''}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRunCsvImport()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                <Upload className="h-4 w-4" />
                {hasHeader ? parsedRows.length - 1 : parsedRows.length} 行をインポートする
              </button>
            </div>
          </div>
        )}
      </section>

      {/* エクスポート */}
      <section className="space-y-4 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-surface)] p-5">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
          <Download className="h-4 w-4 text-blue-600 dark:text-blue-400" />
          エクスポート（Anki再取り込み対応）
        </h2>

        <div className="max-w-md">
          <label className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
            出力対象のデッキ
          </label>
          <select
            value={exportDeckId}
            onChange={(e) => setExportDeckId(e.target.value)}
            className="w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-base)] px-3.5 py-2.5 text-sm"
          >
            <option value="">すべてのデッキ</option>
            {flatDecks.map((opt) => (
              <option key={opt.deck.id} value={opt.deck.id}>
                {opt.fullPath}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleExportApkg()}
            className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            <FileArchive className="h-4 w-4" /> APKG 出力（Anki互換）
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleExportDelimited('csv')}
            className="inline-flex items-center gap-2 rounded-xl border border-[var(--border-color)] px-4 py-2.5 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
          >
            <FileSpreadsheet className="h-4 w-4" /> CSV 出力
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleExportDelimited('tsv')}
            className="inline-flex items-center gap-2 rounded-xl border border-[var(--border-color)] px-4 py-2.5 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
          >
            <FileSpreadsheet className="h-4 w-4" /> TSV 出力
          </button>
        </div>
      </section>

      {/* 互換性対応状況マトリクス */}
      <section className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-surface)] p-5">
        <div className="mb-3 flex items-center gap-2">
          <Info className="h-4 w-4 text-blue-600 dark:text-blue-400" />
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            Anki 互換性の対応状況
          </h2>
        </div>

        <div className="min-w-0 overflow-x-auto">
          <table className="w-full min-w-[520px] text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-color)] text-[var(--text-muted)]">
                <th className="py-2 pr-3 font-medium">項目</th>
                <th className="px-2 py-2 font-medium">CSV/TSV</th>
                <th className="px-2 py-2 font-medium">APKG/COLPKG</th>
                <th className="px-2 py-2 font-medium">APKG出力</th>
                <th className="py-2 pl-2 font-medium">備考</th>
              </tr>
            </thead>
            <tbody>
              {ANKI_COMPATIBILITY_MATRIX.map((row) => (
                <tr key={row.item} className="border-b border-[var(--border-color)]/60 last:border-b-0">
                  <td className="py-2 pr-3 font-medium text-[var(--text-primary)]">{row.item}</td>
                  <td className="whitespace-nowrap px-2 py-2">{compatBadge(row.csvTsv)}</td>
                  <td className="whitespace-nowrap px-2 py-2">{compatBadge(row.apkgColpkg)}</td>
                  <td className="whitespace-nowrap px-2 py-2">{compatBadge(row.exportApkg)}</td>
                  <td className="py-2 pl-2 text-[var(--text-muted)]">{row.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
