import { ExternalLink, MessageSquarePlus } from 'lucide-react';

const FEEDBACK_FORM_URL =
  'https://docs.google.com/forms/d/e/1FAIpQLSevpHdCv4BjDf20EVlio3KXGyapG63tpY4V6sh_YwKm_9tkdw/viewform?usp=publish-editor';

export function FeedbackPage() {
  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[var(--text-primary)]">
          フィードバック
        </h1>
        <p className="mt-1 text-sm text-[var(--text-muted)]">
          要望や不具合を匿名で送信できます。
        </p>
      </div>

      <section className="space-y-4 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-surface)] p-5">
        <div className="flex items-center gap-2">
          <MessageSquarePlus className="h-5 w-5 text-blue-600 dark:text-blue-400" />
        <h2 className="text-sm font-semibold text-[var(--text-primary)]">フィードバックを送る</h2>
        </div>
        <p className="text-sm leading-6 text-[var(--text-secondary)]">
          不具合、改善してほしいこと、質問などを送ってください。Googleアカウントへのログインは必要ありません。
        </p>
        <p className="text-xs leading-5 text-[var(--text-muted)]">
          カードの内容や氏名など、個人情報は入力しないでください。
        </p>
        <a
          href={FEEDBACK_FORM_URL}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-700"
        >
          匿名フィードバックフォームを開く
          <ExternalLink className="h-4 w-4" />
        </a>
      </section>
    </div>
  );
}
