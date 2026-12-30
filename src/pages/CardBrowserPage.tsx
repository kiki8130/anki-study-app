import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Copy,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Pencil,
  Undo2,
} from 'lucide-react';
import type { Card, Deck, Note } from '../types/models';
import { flattenDecks, getDeckMap, getDeckPath, getDescendantDeckIds } from '../services/deckTree';
import {
  duplicateNote,
  permanentlyDeleteNote,
  resetCardProgress,
  restoreDeck,
  restoreNote,
  softDeleteNote,
  toggleCardSuspended,
} from '../services/dataService';
import { cardStateLabel, noteTypeLabel, stripHtml } from '../utils/format';
import { Modal } from '../components/Modal';

interface CardBrowserPageProps {
  allDecks: Deck[];
  allNotes: Note[];
  allCards: Card[];
  onAddCard: () => void;
  onEditNote: (noteId: string) => void;
  onNotify: (msg: string) => void;
}

type StatusFilter = 'all' | 'new' | 'weak' | 'suspended';

export function CardBrowserPage({
  allDecks,
  allNotes,
  allCards,
  onAddCard,
  onEditNote,
  onNotify,
}: CardBrowserPageProps) {
  const [tab, setTab] = useState<'active' | 'trash'>('active');
  const [query, setQuery] = useState('');
  const [deckFilter, setDeckFilter] = useState('');
  const [tagFilter, setTagFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [selectedNoteIds, setSelectedNoteIds] = useState<Set<string>>(new Set());
  const [deleteTargets, setDeleteTargets] = useState<Note[]>([]);
  const [deleteMode, setDeleteMode] = useState<'trash' | 'permanent'>('trash');
  const selectAllRef = useRef<HTMLInputElement>(null);

  const activeDecks = useMemo(() => allDecks.filter((d) => d.deletedAt === null), [allDecks]);
  const deletedDecks = useMemo(() => allDecks.filter((d) => d.deletedAt !== null), [allDecks]);
  const deckMap = useMemo(() => getDeckMap(allDecks), [allDecks]);
  const flatDecks = useMemo(() => flattenDecks(activeDecks), [activeDecks]);

  const cardsByNote = useMemo(() => {
    const m = new Map<string, Card[]>();
    for (const c of allCards) {
      const list = m.get(c.noteId) ?? [];
      list.push(c);
      m.set(c.noteId, list);
    }
    return m;
  }, [allCards]);

  const allTags = useMemo(() => {
    const s = new Set<string>();
    for (const n of allNotes) {
      if (n.deletedAt !== null) continue;
      for (const t of n.tags) s.add(t);
    }
    return Array.from(s).sort((a, b) => a.localeCompare(b, 'ja'));
  }, [allNotes]);

  const filteredNotes = useMemo(() => {
    const q = query.trim().toLowerCase();
    const allowedDeckIds = deckFilter
      ? getDescendantDeckIds(activeDecks, deckFilter)
      : null;

    return allNotes
      .filter((n) => (tab === 'active' ? n.deletedAt === null : n.deletedAt !== null))
      .filter((n) => {
        if (tab === 'trash') return true;
        if (allowedDeckIds && !allowedDeckIds.has(n.deckId)) return false;
        if (tagFilter && !n.tags.includes(tagFilter)) return false;
        if (q) {
          const hay = `${stripHtml(n.front)} ${stripHtml(n.back)} ${stripHtml(n.extra)} ${n.tags.join(' ')}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        const nCards = (cardsByNote.get(n.id) ?? []).filter((c) => c.deletedAt === null);
        if (statusFilter === 'new') return nCards.some((c) => c.fsrs.state === 0);
        if (statusFilter === 'weak') return nCards.some((c) => c.fsrs.lapses > 0 || c.fsrs.difficulty >= 7);
        if (statusFilter === 'suspended') return nCards.some((c) => c.suspended);
        return true;
      })
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }, [allNotes, tab, query, deckFilter, tagFilter, statusFilter, activeDecks, cardsByNote]);

  const selectedVisibleNotes = useMemo(
    () => filteredNotes.filter((note) => selectedNoteIds.has(note.id)),
    [filteredNotes, selectedNoteIds],
  );
  const allVisibleSelected =
    filteredNotes.length > 0 && selectedVisibleNotes.length === filteredNotes.length;

  useEffect(() => {
    if (!selectAllRef.current) return;
    selectAllRef.current.indeterminate =
      selectedVisibleNotes.length > 0 && !allVisibleSelected;
  }, [selectedVisibleNotes.length, allVisibleSelected]);

  // 検索条件やタブを変えたら、見えなくなったカードの選択を解除する。
  useEffect(() => {
    setSelectedNoteIds(new Set());
  }, [tab, query, deckFilter, tagFilter, statusFilter]);

  const toggleNoteSelection = (noteId: string) => {
    setSelectedNoteIds((prev) => {
      const next = new Set(prev);
      if (next.has(noteId)) next.delete(noteId);
      else next.add(noteId);
      return next;
    });
  };

  const toggleAllVisible = () => {
    setSelectedNoteIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        filteredNotes.forEach((note) => next.delete(note.id));
      } else {
        filteredNotes.forEach((note) => next.add(note.id));
      }
      return next;
    });
  };

  const bulkSuspend = async () => {
    const selectedCards = selectedVisibleNotes.flatMap((note) => cardsByNote.get(note.id) ?? [])
      .filter((card) => card.deletedAt === null);
    if (selectedCards.length === 0) return;
    const suspend = selectedCards.some((card) => !card.suspended);
    for (const card of selectedCards) {
      if (card.suspended !== suspend) await toggleCardSuspended(card.id);
    }
    setSelectedNoteIds(new Set());
    onNotify(suspend ? '選択したカードを一時停止しました' : '選択したカードを再開しました');
  };

  const bulkReset = async () => {
    const selectedCards = selectedVisibleNotes.flatMap((note) => cardsByNote.get(note.id) ?? [])
      .filter((card) => card.deletedAt === null);
    for (const card of selectedCards) await resetCardProgress(card.id);
    setSelectedNoteIds(new Set());
    onNotify(`選択したカード ${selectedCards.length} 枚の学習進捗をリセットしました`);
  };

  const bulkRestore = async () => {
    for (const note of selectedVisibleNotes) await restoreNote(note.id);
    const count = selectedVisibleNotes.length;
    setSelectedNoteIds(new Set());
    onNotify(`カード ${count} 件を復元しました`);
  };

  return (
    <div className="mx-auto w-full max-w-5xl space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[var(--text-primary)]">
            カード管理
          </h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            検索・フィルタ・複製・一時停止・削除とゴミ箱からの復元ができます。
          </p>
        </div>
        <button
          type="button"
          onClick={onAddCard}
          className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-700"
        >
          <Plus className="h-4 w-4" /> カード追加
        </button>
      </div>

      {/* タブ */}
      <div className="flex items-center gap-2 border-b border-[var(--border-color)]">
        <button
          type="button"
          onClick={() => setTab('active')}
          className={`border-b-2 px-4 py-2.5 text-sm font-medium transition ${
            tab === 'active'
              ? 'border-blue-600 text-blue-600 dark:border-blue-400 dark:text-blue-400'
              : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
          }`}
        >
          カード一覧 ({allNotes.filter((n) => n.deletedAt === null).length})
        </button>
        <button
          type="button"
          onClick={() => setTab('trash')}
          className={`border-b-2 px-4 py-2.5 text-sm font-medium transition ${
            tab === 'trash'
              ? 'border-blue-600 text-blue-600 dark:border-blue-400 dark:text-blue-400'
              : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
          }`}
        >
          ゴミ箱 ({allNotes.filter((n) => n.deletedAt !== null).length + deletedDecks.length})
        </button>
      </div>

      {/* 検索フィルタ */}
      {tab === 'active' && (
        <div className="grid gap-2.5 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-surface)] p-4 sm:grid-cols-4">
          <div className="relative sm:col-span-2">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="キーワードで検索..."
              className="w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-base)] py-2 pl-9 pr-3 text-sm outline-none focus:border-blue-500"
            />
          </div>
          <select
            value={deckFilter}
            onChange={(e) => setDeckFilter(e.target.value)}
            className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-base)] px-3 py-2 text-sm outline-none focus:border-blue-500"
          >
            <option value="">すべてのデッキ</option>
            {flatDecks.map((opt) => (
              <option key={opt.deck.id} value={opt.deck.id}>
                {opt.fullPath}
              </option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
            className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-base)] px-3 py-2 text-sm outline-none focus:border-blue-500"
          >
            <option value="all">すべての状態</option>
            <option value="new">未学習</option>
            <option value="weak">苦手カード</option>
            <option value="suspended">一時停止中</option>
          </select>
          {allTags.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 sm:col-span-4">
              <button
                type="button"
                onClick={() => setTagFilter('')}
                className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${
                  tagFilter === ''
                    ? 'bg-blue-600 text-white'
                    : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                全タグ
              </button>
              {allTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => setTagFilter(tagFilter === tag ? '' : tag)}
                  className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${
                    tagFilter === tag
                      ? 'bg-blue-600 text-white'
                      : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  #{tag}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 複数選択・一括操作 */}
      {filteredNotes.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-surface)] px-4 py-3">
          <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-[var(--text-primary)]">
            <input
              ref={selectAllRef}
              type="checkbox"
              checked={allVisibleSelected}
              onChange={toggleAllVisible}
              className="h-4 w-4 rounded border-[var(--border-color)] text-blue-600 focus:ring-blue-500"
              aria-label="表示中のカードを全選択"
            />
            全選択
          </label>
          <span className="text-xs text-[var(--text-muted)]">
            {selectedVisibleNotes.length} / {filteredNotes.length} 件選択中
          </span>
          {selectedVisibleNotes.length > 0 && tab === 'active' && (
            <div className="ml-auto flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => void bulkSuspend()}
                className="rounded-lg bg-[var(--bg-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                一時停止 / 再開
              </button>
              <button
                type="button"
                onClick={() => void bulkReset()}
                className="rounded-lg bg-[var(--bg-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                進捗をリセット
              </button>
              <button
                type="button"
                onClick={() => {
                  setDeleteMode('trash');
                  setDeleteTargets(selectedVisibleNotes);
                }}
                className="rounded-lg bg-red-50 px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-100 dark:bg-red-950/40 dark:text-red-400"
              >
                ゴミ箱へ
              </button>
            </div>
          )}
          {selectedVisibleNotes.length > 0 && tab === 'trash' && (
            <div className="ml-auto flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => void bulkRestore()}
                className="rounded-lg bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-100 dark:bg-blue-950/50 dark:text-blue-300"
              >
                選択を復元
              </button>
              <button
                type="button"
                onClick={() => {
                  setDeleteMode('permanent');
                  setDeleteTargets(selectedVisibleNotes);
                }}
                className="rounded-lg bg-red-50 px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-100 dark:bg-red-950/40 dark:text-red-400"
              >
                完全削除
              </button>
            </div>
          )}
        </div>
      )}

      {/* 削除済みデッキ（ゴミ箱タブ） */}
      {tab === 'trash' && deletedDecks.length > 0 && (
        <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-surface)] p-4">
          <h2 className="mb-3 text-xs font-semibold text-[var(--text-secondary)]">削除されたデッキ</h2>
          <div className="space-y-2">
            {deletedDecks.map((d) => (
              <div
                key={d.id}
                className="flex items-center justify-between rounded-xl border border-[var(--border-color)] px-3.5 py-2.5"
              >
                <span className="text-sm font-medium text-[var(--text-primary)]">{d.name}</span>
                <button
                  type="button"
                  onClick={async () => {
                    await restoreDeck(d.id);
                    onNotify(`デッキ「${d.name}」を復元しました`);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-100 dark:bg-blue-950/50 dark:text-blue-300"
                >
                  <Undo2 className="h-3.5 w-3.5" /> 復元
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ノート一覧 */}
      <div className="space-y-2.5">
        {filteredNotes.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[var(--border-color)] p-10 text-center text-sm text-[var(--text-muted)]">
            {tab === 'active'
              ? '条件に一致するカードがありません。'
              : 'ゴミ箱は空です。'}
          </div>
        ) : (
          filteredNotes.map((note) => {
            const nCards = (cardsByNote.get(note.id) ?? []).filter((c) =>
              tab === 'active' ? c.deletedAt === null : true,
            );
            const firstCard = nCards[0];
            const isAnySuspended = nCards.some((c) => c.suspended);

            return (
              <div
                key={note.id}
                className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-surface)] p-4 transition hover:border-blue-300/60 dark:hover:border-blue-800/60"
              >
                <div className="flex gap-3">
                  <div className="pt-1">
                    <input
                      type="checkbox"
                      checked={selectedNoteIds.has(note.id)}
                      onChange={() => toggleNoteSelection(note.id)}
                      className="h-4 w-4 rounded border-[var(--border-color)] text-blue-600 focus:ring-blue-500"
                      aria-label="カードを選択"
                    />
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                      <span>{getDeckPath(note.deckId, deckMap) || '未分類'}</span>
                      <span>•</span>
                      <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-medium">
                        {noteTypeLabel(note.noteType)}
                      </span>
                      {nCards.map((c) => (
                        <span
                          key={c.id}
                          className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5"
                        >
                          {note.noteType === 'bidirectional'
                            ? c.ordinal === 0
                              ? '表→裏: '
                              : '裏→表: '
                            : ''}
                          {c.suspended ? '停止中' : cardStateLabel(c.fsrs.state)}
                          {c.fsrs.lapses > 0 ? ` (忘却${c.fsrs.lapses})` : ''}
                        </span>
                      ))}
                    </div>
                    <div className="mt-2 grid gap-2 sm:grid-cols-2">
                      <div className="truncate text-sm font-medium text-[var(--text-primary)]">
                        {stripHtml(note.front)}
                      </div>
                      <div className="truncate text-sm text-[var(--text-secondary)]">
                        {stripHtml(note.back)}
                      </div>
                    </div>
                    {note.tags.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {note.tags.map((tag) => (
                          <span
                            key={tag}
                            className="rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[10px] text-[var(--text-muted)]"
                          >
                            #{tag}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* 操作ボタン */}
                  <div className="flex shrink-0 items-center gap-1">
                    {tab === 'active' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => onEditNote(note.id)}
                          className="rounded-lg p-2 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                          title="編集"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await duplicateNote(note.id);
                            onNotify('カードを複製しました');
                          }}
                          className="rounded-lg p-2 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                          title="複製"
                        >
                          <Copy className="h-4 w-4" />
                        </button>
                        {firstCard && (
                          <button
                            type="button"
                            onClick={async () => {
                              for (const c of nCards) {
                                await toggleCardSuspended(c.id);
                              }
                              onNotify(isAnySuspended ? '一時停止を解除しました' : '一時停止しました');
                            }}
                            className="rounded-lg p-2 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                            title={isAnySuspended ? '再開' : '一時停止'}
                          >
                            {isAnySuspended ? (
                              <Play className="h-4 w-4 text-emerald-600" />
                            ) : (
                              <Pause className="h-4 w-4" />
                            )}
                          </button>
                        )}
                        {firstCard && (
                          <button
                            type="button"
                            onClick={async () => {
                              for (const c of nCards) {
                                await resetCardProgress(c.id);
                              }
                              onNotify('学習進捗をリセットしました');
                            }}
                            className="rounded-lg p-2 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                            title="進捗をリセット"
                          >
                            <RotateCcw className="h-4 w-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setDeleteMode('trash');
                            setDeleteTargets([note]);
                          }}
                          className="rounded-lg p-2 text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40"
                          title="削除"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={async () => {
                            await restoreNote(note.id);
                            onNotify('カードを復元しました');
                          }}
                          className="inline-flex items-center gap-1 rounded-lg bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-100 dark:bg-blue-950/50 dark:text-blue-300"
                        >
                          <Undo2 className="h-3.5 w-3.5" /> 復元
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await permanentlyDeleteNote(note.id);
                            onNotify('完全に削除しました');
                          }}
                          className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
                        >
                          完全削除
                        </button>
                      </>
                    )}
                  </div>
                </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* 削除確認モーダル */}
      <Modal
        open={deleteTargets.length > 0}
        title={deleteMode === 'trash' ? 'カード削除の確認' : 'カード完全削除の確認'}
        onClose={() => setDeleteTargets([])}
      >
        <p className="text-sm text-[var(--text-secondary)]">
          {deleteMode === 'trash'
            ? `${deleteTargets.length}件のカードをゴミ箱へ移動しますか？ゴミ箱から復元できます。`
            : `${deleteTargets.length}件のカードを完全に削除しますか？この操作は元に戻せません。`}
        </p>
        <div className="mt-3 rounded-xl bg-[var(--bg-subtle)] p-3 text-sm font-medium text-[var(--text-primary)]">
          {deleteTargets.length === 1
            ? stripHtml(deleteTargets[0].front)
            : `${deleteTargets.length}件が選択されています`}
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setDeleteTargets([])}
            className="rounded-xl px-4 py-2 text-sm text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
          >
            キャンセル
          </button>
          <button
            type="button"
            onClick={async () => {
              if (deleteTargets.length === 0) return;
              for (const note of deleteTargets) {
                if (deleteMode === 'trash') await softDeleteNote(note.id);
                else await permanentlyDeleteNote(note.id);
              }
              const count = deleteTargets.length;
              setDeleteTargets([]);
              setSelectedNoteIds(new Set());
              onNotify(
                deleteMode === 'trash'
                  ? `カード ${count} 件をゴミ箱へ移動しました`
                  : `カード ${count} 件を完全に削除しました`,
              );
            }}
            className="rounded-xl bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700"
          >
            {deleteMode === 'trash' ? 'ゴミ箱へ移動' : '完全に削除'}
          </button>
        </div>
      </Modal>
    </div>
  );
}
