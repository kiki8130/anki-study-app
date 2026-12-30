import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowLeftRight, Check, FileText } from 'lucide-react';
import type { Deck, Note, NoteType } from '../types/models';
import { flattenDecks } from '../services/deckTree';
import { createNoteWithCards, updateNoteWithCards } from '../services/dataService';

interface CardEditorPageProps {
  decks: Deck[];
  editingNote: Note | null;
  defaultDeckId?: string | null;
  onDone: () => void;
  onNotify: (msg: string) => void;
}

export function CardEditorPage({
  decks,
  editingNote,
  defaultDeckId,
  onDone,
  onNotify,
}: CardEditorPageProps) {
  const flatDecks = useMemo(() => flattenDecks(decks), [decks]);

  const [deckId, setDeckId] = useState<string>(
    editingNote?.deckId ?? defaultDeckId ?? flatDecks[0]?.deck.id ?? '',
  );
  const [noteType, setNoteType] = useState<NoteType>(editingNote?.noteType ?? 'basic');
  const [front, setFront] = useState(editingNote?.front ?? '');
  const [back, setBack] = useState(editingNote?.back ?? '');
  const [extra, setExtra] = useState(editingNote?.extra ?? '');
  const [tagsInput, setTagsInput] = useState(editingNote?.tags.join(', ') ?? '');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!deckId && flatDecks.length > 0) {
      setDeckId(flatDecks[0].deck.id);
    }
  }, [deckId, flatDecks]);

  const handleSubmit = async (e: React.FormEvent, stayOpen: boolean) => {
    e.preventDefault();
    if (!deckId) {
      onNotify('先にデッキを作成してください');
      return;
    }
    if (!front.trim() || !back.trim()) {
      onNotify('表面と裏面の両方を入力してください');
      return;
    }
    setSaving(true);
    try {
      const tags = tagsInput
        .split(/[,、\s]+/)
        .map((t) => t.trim())
        .filter(Boolean);

      if (editingNote) {
        await updateNoteWithCards(editingNote.id, {
          deckId,
          noteType,
          front: front.trim(),
          back: back.trim(),
          extra: extra.trim(),
          tags,
        });
        onNotify('カードを更新しました');
        onDone();
      } else {
        await createNoteWithCards({
          deckId,
          noteType,
          front: front.trim(),
          back: back.trim(),
          extra: extra.trim(),
          tags,
        });
        onNotify(
          noteType === 'bidirectional'
            ? '双方向カード（2枚）を作成しました'
            : 'カードを作成しました',
        );
        if (stayOpen) {
          setFront('');
          setBack('');
          setExtra('');
        } else {
          onDone();
        }
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-3xl space-y-5">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onDone}
          className="flex h-9 w-9 items-center justify-center rounded-xl text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
          aria-label="戻る"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        <div>
          <h1 className="text-xl font-bold text-[var(--text-primary)]">
            {editingNote ? 'カードを編集' : '新しいカードを作成'}
          </h1>
          <p className="text-xs text-[var(--text-muted)]">
            双方向カードを選ぶと「表→裏」と「裏→表」の2枚を自動生成し、個別に進捗管理します。
          </p>
        </div>
      </div>

      <form
        onSubmit={(e) => void handleSubmit(e, false)}
        className="space-y-5 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-surface)] p-5 sm:p-6"
      >
        {/* カード種類 */}
        <div>
          <label className="mb-2 block text-xs font-semibold text-[var(--text-secondary)]">
            カードの種類
          </label>
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => setNoteType('basic')}
              className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-3 text-xs font-medium transition sm:text-sm ${
                noteType === 'basic'
                  ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/40 dark:text-blue-300'
                  : 'border-[var(--border-color)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              <FileText className="h-4 w-4 shrink-0" />
              基本
            </button>
            <button
              type="button"
              onClick={() => setNoteType('bidirectional')}
              className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-3 text-xs font-medium transition sm:text-sm ${
                noteType === 'bidirectional'
                  ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/40 dark:text-blue-300'
                  : 'border-[var(--border-color)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              <ArrowLeftRight className="h-4 w-4 shrink-0" />
              双方向
            </button>
            <button
              type="button"
              onClick={() => setNoteType('cloze')}
              className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-3 text-xs font-medium transition sm:text-sm ${
                noteType === 'cloze'
                  ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/40 dark:text-blue-300'
                  : 'border-[var(--border-color)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              穴埋め
            </button>
          </div>
        </div>

        {/* 所属デッキ */}
        <div>
          <label className="mb-1.5 block text-xs font-semibold text-[var(--text-secondary)]">
            デッキ
          </label>
          <select
            value={deckId}
            onChange={(e) => setDeckId(e.target.value)}
            required
            className="w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-base)] px-3.5 py-2.5 text-sm outline-none focus:border-blue-500"
          >
            {flatDecks.length === 0 && <option value="">デッキがありません</option>}
            {flatDecks.map((opt) => (
              <option key={opt.deck.id} value={opt.deck.id}>
                {opt.fullPath}
              </option>
            ))}
          </select>
        </div>

        {/* 表面 */}
        <div>
          <label className="mb-1.5 block text-xs font-semibold text-[var(--text-secondary)]">
            表面（問題）
          </label>
          <textarea
            value={front}
            onChange={(e) => setFront(e.target.value)}
            rows={4}
            required
            placeholder="例：グリシン（最も単純なアミノ酸）"
            className="w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-base)] px-3.5 py-2.5 text-sm leading-relaxed outline-none focus:border-blue-500"
          />
        </div>

        {/* 裏面 */}
        <div>
          <label className="mb-1.5 block text-xs font-semibold text-[var(--text-secondary)]">
            裏面（解答）
          </label>
          <textarea
            value={back}
            onChange={(e) => setBack(e.target.value)}
            rows={4}
            required
            placeholder="例：H₂N-CH₂-COOH"
            className="w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-base)] px-3.5 py-2.5 text-sm leading-relaxed outline-none focus:border-blue-500"
          />
        </div>

        {/* 双方向プレビュー */}
        {noteType === 'bidirectional' && (front.trim() || back.trim()) && (
          <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-3.5 dark:border-blue-900/50 dark:bg-blue-950/20">
            <div className="mb-2 text-[11px] font-semibold text-blue-700 dark:text-blue-400">
              自動生成される2枚のカード（学習進捗は個別管理）
            </div>
            <div className="grid gap-2 text-xs sm:grid-cols-2">
              <div className="rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] p-2.5">
                <div className="text-[10px] text-[var(--text-muted)]">カード1：表 → 裏</div>
                <div className="mt-1 truncate font-medium text-[var(--text-primary)]">
                  Q: {front || '（未入力）'}
                </div>
                <div className="truncate text-[var(--text-secondary)]">
                  A: {back || '（未入力）'}
                </div>
              </div>
              <div className="rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] p-2.5">
                <div className="text-[10px] text-[var(--text-muted)]">カード2：裏 → 表</div>
                <div className="mt-1 truncate font-medium text-[var(--text-primary)]">
                  Q: {back || '（未入力）'}
                </div>
                <div className="truncate text-[var(--text-secondary)]">
                  A: {front || '（未入力）'}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 補足・解説 */}
        <div>
          <label className="mb-1.5 block text-xs font-semibold text-[var(--text-secondary)]">
            補足・解説（任意）
          </label>
          <textarea
            value={extra}
            onChange={(e) => setExtra(e.target.value)}
            rows={2}
            placeholder="語源・反応機構・注意点など"
            className="w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-base)] px-3.5 py-2.5 text-sm outline-none focus:border-blue-500"
          />
        </div>

        {/* タグ */}
        <div>
          <label className="mb-1.5 block text-xs font-semibold text-[var(--text-secondary)]">
            タグ（カンマまたはスペース区切り）
          </label>
          <input
            type="text"
            value={tagsInput}
            onChange={(e) => setTagsInput(e.target.value)}
            placeholder="例：化学, 有機, 頻出"
            className="w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-base)] px-3.5 py-2.5 text-sm outline-none focus:border-blue-500"
          />
        </div>

        {/* アクション */}
        <div className="flex flex-wrap justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onDone}
            className="rounded-xl px-4 py-2.5 text-sm text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
          >
            キャンセル
          </button>
          {!editingNote && (
            <button
              type="button"
              disabled={saving}
              onClick={(e) => void handleSubmit(e, true)}
              className="rounded-xl border border-blue-600 px-4 py-2.5 text-sm font-semibold text-blue-600 transition hover:bg-blue-50 dark:border-blue-500 dark:text-blue-400 dark:hover:bg-blue-950/40"
            >
              保存して続けて追加
            </button>
          )}
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-700 disabled:opacity-50"
          >
            <Check className="h-4 w-4" />
            {editingNote ? '変更を保存' : 'カードを追加'}
          </button>
        </div>
      </form>
    </div>
  );
}
