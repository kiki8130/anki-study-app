import { ExternalLink, MessageSquarePlus } from 'lucide-react';
import { useMemo, useState } from 'react';

const ISSUE_URL = 'https://github.com/kiki8130/anki-study-app/issues/new';

export function FeedbackPage() {
  const [category, setCategory] = useState('要望');
  const [message, setMessage] = useState('');
  const [environment, setEnvironment] = useState('');

  const issueUrl = useMemo(() => {
    const title = `[${category}] RecallFlowへのフィードバック`;
    const body = [
      '## 内容',
      message || '（ここに内容を入力してください）',
      '',
      '## 利用環境',
      environment || '未記入',
    ].join('\n');
    return `${ISSUE_URL}?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;
  }, [category, environment, message]);

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[var(--text-primary)]">
          フィードバック
        </h1>
        <p className="mt-1 text-sm text-[var(--text-muted)]">
          要望や不具合を入力すると、GitHubの投稿画面を開けます。
        </p>
      </div>

      <section className="space-y-4 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-surface)] p-5">
        <div className="flex items-center gap-2">
          <MessageSquarePlus className="h-5 w-5 text-blue-600 dark:text-blue-400" />
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">フィードバックを作成</h2>
        </div>
        <label className="block text-sm font-medium text-[var(--text-primary)]">
          種類
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="mt-1.5 w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-base)] px-3 py-2.5 font-normal outline-none focus:border-blue-500"
          >
            <option>要望</option>
            <option>不具合報告</option>
            <option>質問</option>
            <option>その他</option>
          </select>
        </label>
        <label className="block text-sm font-medium text-[var(--text-primary)]">
          内容
          <textarea
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            rows={7}
            placeholder="困っていること、追加してほしい機能などを書いてください"
            className="mt-1.5 w-full resize-y rounded-xl border border-[var(--border-color)] bg-[var(--bg-base)] px-3 py-2.5 font-normal outline-none focus:border-blue-500"
          />
        </label>
        <label className="block text-sm font-medium text-[var(--text-primary)]">
          利用環境（任意）
          <input
            value={environment}
            onChange={(e) => setEnvironment(e.target.value)}
            placeholder="例：Windows 11 / Chrome"
            className="mt-1.5 w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-base)] px-3 py-2.5 font-normal outline-none focus:border-blue-500"
          />
        </label>
        <p className="text-xs leading-5 text-[var(--text-muted)]">
          入力内容はGitHubの新規Issue画面に引き継がれます。カードの中身やバックアップファイルは自動では添付されません。
        </p>
        <a
          href={issueUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-700"
        >
          GitHubで投稿画面を開く
          <ExternalLink className="h-4 w-4" />
        </a>
      </section>
    </div>
  );
}
