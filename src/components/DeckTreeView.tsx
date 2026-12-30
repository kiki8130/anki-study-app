import { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  FolderPlus,
  MoreHorizontal,
  Play,
  Plus,
  Pencil,
  Trash2,
  ArrowUp,
  ArrowDown,
  FolderInput,
} from 'lucide-react';
import type { Deck, DeckTreeNode } from '../types/models';
import { canMoveDeck, flattenDecks } from '../services/deckTree';
import {
  createDeck,
  moveDeck,
  reorderDeck,
  softDeleteDeck,
  updateDeck,
} from '../services/dataService';
import { Modal } from './Modal';

interface DeckTreeViewProps {
  nodes: DeckTreeNode[];
  allDecks: Deck[];
  onStartStudy: (deckId: string) => void;
  onAddCard: (deckId: string) => void;
  onNotify: (msg: string) => void;
}

export function DeckTreeView({
  nodes,
  allDecks,
  onStartStudy,
  onAddCard,
  onNotify,
}: DeckTreeViewProps) {
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [createParent, setCreateParent] = useState<{ id: string | null; name: string } | null>(null);
  const [renameTarget, setRenameTarget] = useState<Deck | null>(null);
  const [moveTarget, setMoveTarget] = useState<Deck | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Deck | null>(null);

  const [nameInput, setNameInput] = useState('');
  const [descInput, setDescInput] = useState('');
  const [selectedParentId, setSelectedParentId] = useState<string>('');

  const handleToggleCollapse = async (deck: Deck) => {
    await updateDeck(deck.id, { isCollapsed: !deck.isCollapsed });
  };

  const openCreateModal = (parentId: string | null, parentName = 'ルート') => {
    setOpenMenuId(null);
    setNameInput('');
    setDescInput('');
    setCreateParent({ id: parentId, name: parentName });
  };

  const openRenameModal = (deck: Deck) => {
    setOpenMenuId(null);
    setNameInput(deck.name);
    setDescInput(deck.description);
    setRenameTarget(deck);
  };

  const openMoveModal = (deck: Deck) => {
    setOpenMenuId(null);
    setSelectedParentId(deck.parentId ?? '');
    setMoveTarget(deck);
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nameInput.trim()) return;
    await createDeck({
      name: nameInput.trim(),
      parentId: createParent?.id ?? null,
      description: descInput.trim(),
    });
    setCreateParent(null);
    onNotify('デッキを作成しました');
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget || !nameInput.trim()) return;
    await updateDeck(renameTarget.id, {
      name: nameInput.trim(),
      description: descInput.trim(),
    });
    setRenameTarget(null);
    onNotify('デッキを更新しました');
  };

  const handleMoveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!moveTarget) return;
    const nextParent = selectedParentId === '' ? null : selectedParentId;
    const ok = await moveDeck(moveTarget.id, nextParent);
    if (!ok) {
      onNotify('自分自身や配下のデッキには移動できません');
      return;
    }
    setMoveTarget(null);
    onNotify('デッキを移動しました');
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return;
    const count = await softDeleteDeck(deleteTarget.id);
    setDeleteTarget(null);
    onNotify(`「${deleteTarget.name}」をゴミ箱へ移動しました（カード ${count} 枚）`);
  };

  const renderNode = (node: DeckTreeNode, siblingsCount: number, index: number) => {
    const { deck, children, depth, stats } = node;
    const hasChildren = children.length > 0;
    const dueTotal = stats.newToday + stats.dueLearning + stats.dueReview;

    return (
      <div key={deck.id} className="select-none">
        <div
          className="group relative flex items-center gap-1.5 rounded-xl border border-transparent px-2 py-2.5 transition hover:border-[var(--border-color)] hover:bg-[var(--bg-subtle)]/70 sm:gap-2 sm:px-2.5"
          style={{ paddingLeft: `${Math.min(depth, 5) * 14 + 8}px` }}
        >
          {/* 展開/折りたたみ */}
          <button
            type="button"
            onClick={() => hasChildren && handleToggleCollapse(deck)}
            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md transition ${
              hasChildren
                ? 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]'
                : 'pointer-events-none opacity-0'
            }`}
            aria-label={deck.isCollapsed ? '展開' : '折りたたみ'}
          >
            {deck.isCollapsed ? (
              <ChevronRight className="h-4 w-4" />
            ) : (
              <ChevronDown className="h-4 w-4" />
            )}
          </button>

          {/* デッキ名＋進捗 */}
          <button
            type="button"
            onClick={() => onStartStudy(deck.id)}
            className="flex min-w-0 flex-1 flex-col text-left"
          >
            <div className="flex items-center gap-2">
              <span
                className={`truncate text-sm ${
                  depth === 0
                    ? 'font-semibold text-[var(--text-primary)]'
                    : 'font-medium text-[var(--text-primary)]'
                }`}
              >
                {deck.name}
              </span>
              {stats.totalCards > 0 && (
                <span className="hidden text-xs text-[var(--text-muted)] sm:inline">
                  {stats.progressPercent}%
                </span>
              )}
            </div>
            {stats.totalCards > 0 && (
              <div className="mt-1.5 flex items-center gap-2">
                <div className="h-1.5 w-16 overflow-hidden rounded-full bg-[var(--border-color)] sm:w-32">
                  <div
                    className="h-full rounded-full bg-blue-600 transition-all dark:bg-blue-500"
                    style={{ width: `${stats.progressPercent}%` }}
                  />
                </div>
                <span className="whitespace-nowrap text-[11px] text-[var(--text-muted)]">
                  計 {stats.totalCards} 枚
                </span>
              </div>
            )}
          </button>

          {/* カウント（新規 / 学習中 / 復習） */}
          <div className="flex shrink-0 items-center gap-1 text-xs font-semibold tabular-nums sm:gap-2">
            <span
              className={`w-7 text-right ${stats.newToday > 0 ? 'text-blue-600 dark:text-blue-400' : 'text-[var(--text-muted)]/40'}`}
              title="今日の新規カード"
            >
              {stats.newToday}
            </span>
            <span
              className={`w-7 text-right ${stats.dueLearning > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-[var(--text-muted)]/40'}`}
              title="学習中・再学習"
            >
              {stats.dueLearning}
            </span>
            <span
              className={`w-7 text-right ${stats.dueReview > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-[var(--text-muted)]/40'}`}
              title="今日の復習カード"
            >
              {stats.dueReview}
            </span>
          </div>

          {/* クイック学習ボタン */}
          <button
            type="button"
            onClick={() => onStartStudy(deck.id)}
            disabled={dueTotal === 0}
            className="hidden h-7 w-7 shrink-0 items-center justify-center rounded-lg text-blue-600 transition hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-25 dark:text-blue-400 dark:hover:bg-blue-950/50 sm:flex"
            title="このデッキ（配下含む）を学習"
            aria-label={`${deck.name}を学習`}
          >
            <Play className="h-3.5 w-3.5 fill-current" />
          </button>

          {/* メニュー */}
          <div className="relative shrink-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setOpenMenuId(openMenuId === deck.id ? null : deck.id);
              }}
              className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-muted)] transition hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
              aria-label={`${deck.name}の操作メニュー`}
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>

            {openMenuId === deck.id && (
              <>
                <div
                  className="fixed inset-0 z-20"
                  onClick={() => setOpenMenuId(null)}
                />
                <div className="absolute right-0 top-8 z-30 w-48 rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] p-1 shadow-lg">
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenuId(null);
                      onAddCard(deck.id);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                  >
                    <Plus className="h-3.5 w-3.5 text-blue-600" /> カードを追加
                  </button>
                  <button
                    type="button"
                    onClick={() => openCreateModal(deck.id, deck.name)}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                  >
                    <FolderPlus className="h-3.5 w-3.5" /> 子デッキを追加
                  </button>
                  <button
                    type="button"
                    onClick={() => openRenameModal(deck)}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                  >
                    <Pencil className="h-3.5 w-3.5" /> 名称変更・説明
                  </button>
                  <button
                    type="button"
                    onClick={() => openMoveModal(deck)}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                  >
                    <FolderInput className="h-3.5 w-3.5" /> 移動
                  </button>
                  <div className="my-1 border-t border-[var(--border-color)]" />
                  <button
                    type="button"
                    disabled={index === 0}
                    onClick={async () => {
                      setOpenMenuId(null);
                      await reorderDeck(deck.id, 'up');
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40"
                  >
                    <ArrowUp className="h-3.5 w-3.5" /> 上へ移動
                  </button>
                  <button
                    type="button"
                    disabled={index === siblingsCount - 1}
                    onClick={async () => {
                      setOpenMenuId(null);
                      await reorderDeck(deck.id, 'down');
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40"
                  >
                    <ArrowDown className="h-3.5 w-3.5" /> 下へ移動
                  </button>
                  <div className="my-1 border-t border-[var(--border-color)]" />
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenuId(null);
                      setDeleteTarget(deck);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> デッキを削除
                  </button>
                </div>
              </>
            )}
          </div>
        </div>

        {/* 子デッキ */}
        {hasChildren && !deck.isCollapsed && (
          <div className="mt-0.5">
            {children.map((child, i) => renderNode(child, children.length, i))}
          </div>
        )}
      </div>
    );
  };

  const flatOptions = flattenDecks(allDecks);

  return (
    <div>
      {/* ヘッダー凡例 */}
      <div className="mb-2 flex items-center justify-between gap-2 px-2 text-[11px] font-medium text-[var(--text-muted)] sm:px-2.5">
        <span className="truncate">
          <span className="sm:hidden">デッキ名</span>
          <span className="hidden sm:inline">デッキ（タップで学習・親デッキは配下を一括出題）</span>
        </span>
        <div className="flex shrink-0 items-center gap-1 pr-9 sm:gap-2 sm:pr-[4.75rem]">
          <span className="w-7 whitespace-nowrap text-right text-blue-600 dark:text-blue-400">新規</span>
          <span className="w-7 whitespace-nowrap text-right text-amber-600 dark:text-amber-400">学習</span>
          <span className="w-7 whitespace-nowrap text-right text-emerald-600 dark:text-emerald-400">復習</span>
        </div>
      </div>

      {nodes.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--border-color)] p-8 text-center">
          <p className="text-sm text-[var(--text-secondary)]">
            まだデッキがありません。最初のデッキを作成して始めましょう。
          </p>
          <button
            type="button"
            onClick={() => openCreateModal(null)}
            className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-blue-700"
          >
            <Plus className="h-4 w-4" /> デッキを作成
          </button>
        </div>
      ) : (
        <div className="space-y-0.5">
          {nodes.map((node, i) => renderNode(node, nodes.length, i))}
        </div>
      )}

      {/* デッキ作成ボタン */}
      {nodes.length > 0 && (
        <div className="mt-4 px-2">
          <button
            type="button"
            onClick={() => openCreateModal(null)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
          >
            <FolderPlus className="h-3.5 w-3.5" /> 新しいデッキを追加
          </button>
        </div>
      )}

      {/* 新規作成モーダル */}
      <Modal
        open={createParent !== null}
        title={createParent?.id ? `子デッキを追加（${createParent.name}）` : '新しいデッキを作成'}
        onClose={() => setCreateParent(null)}
      >
        <form onSubmit={handleCreateSubmit} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
              デッキ名
            </label>
            <input
              type="text"
              autoFocus
              required
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              placeholder="例：有機化合物、英単語、力学"
              className="w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-base)] px-3.5 py-2.5 text-sm outline-none focus:border-blue-500"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
              説明（任意）
            </label>
            <input
              type="text"
              value={descInput}
              onChange={(e) => setDescInput(e.target.value)}
              placeholder="範囲やメモなど"
              className="w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-base)] px-3.5 py-2.5 text-sm outline-none focus:border-blue-500"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCreateParent(null)}
              className="rounded-xl px-4 py-2 text-sm text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
            >
              キャンセル
            </button>
            <button
              type="submit"
              className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
            >
              作成する
            </button>
          </div>
        </form>
      </Modal>

      {/* 名称変更モーダル */}
      <Modal
        open={renameTarget !== null}
        title="デッキの編集"
        onClose={() => setRenameTarget(null)}
      >
        <form onSubmit={handleRenameSubmit} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
              デッキ名
            </label>
            <input
              type="text"
              autoFocus
              required
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              className="w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-base)] px-3.5 py-2.5 text-sm outline-none focus:border-blue-500"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
              説明（任意）
            </label>
            <input
              type="text"
              value={descInput}
              onChange={(e) => setDescInput(e.target.value)}
              className="w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-base)] px-3.5 py-2.5 text-sm outline-none focus:border-blue-500"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setRenameTarget(null)}
              className="rounded-xl px-4 py-2 text-sm text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
            >
              キャンセル
            </button>
            <button
              type="submit"
              className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
            >
              保存する
            </button>
          </div>
        </form>
      </Modal>

      {/* 移動モーダル */}
      <Modal
        open={moveTarget !== null}
        title={`デッキを移動（${moveTarget?.name ?? ''}）`}
        onClose={() => setMoveTarget(null)}
      >
        <form onSubmit={handleMoveSubmit} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
              移動先の親デッキ
            </label>
            <select
              value={selectedParentId}
              onChange={(e) => setSelectedParentId(e.target.value)}
              className="w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-base)] px-3.5 py-2.5 text-sm outline-none focus:border-blue-500"
            >
              <option value="">（ルート / 最上位）</option>
              {flatOptions
                .filter((opt) =>
                  moveTarget ? canMoveDeck(allDecks, moveTarget.id, opt.deck.id) : true,
                )
                .map((opt) => (
                  <option key={opt.deck.id} value={opt.deck.id}>
                    {opt.fullPath}
                  </option>
                ))}
            </select>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setMoveTarget(null)}
              className="rounded-xl px-4 py-2 text-sm text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
            >
              キャンセル
            </button>
            <button
              type="submit"
              className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
            >
              移動する
            </button>
          </div>
        </form>
      </Modal>

      {/* 削除確認モーダル */}
      <Modal
        open={deleteTarget !== null}
        title="デッキ削除の確認"
        onClose={() => setDeleteTarget(null)}
      >
        <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
          「<strong className="text-[var(--text-primary)]">{deleteTarget?.name}</strong>
          」とその配下にある子デッキ・カードをゴミ箱へ移動します。
          誤って削除した場合でも「カード管理 → ゴミ箱」から復元できます。
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setDeleteTarget(null)}
            className="rounded-xl px-4 py-2 text-sm text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
          >
            キャンセル
          </button>
          <button
            type="button"
            onClick={handleDeleteConfirm}
            className="rounded-xl bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700"
          >
            ゴミ箱へ移動
          </button>
        </div>
      </Modal>
    </div>
  );
}
