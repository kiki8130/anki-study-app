import { BookOpen, CircleHelp, Keyboard, RotateCcw } from 'lucide-react';

export function HelpPage() {
  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[var(--text-primary)]">
          使い方・ヘルプ
        </h1>
        <p className="mt-1 text-sm text-[var(--text-muted)]">
          RecallFlowの基本的な使い方です。
        </p>
      </div>

      <section className="grid gap-3 sm:grid-cols-2">
        {[
          { icon: <BookOpen className="h-5 w-5" />, title: '学習を始める', text: 'ホームでデッキの再生ボタンを押すと、今日の新規カードと復習カードを学習できます。' },
          { icon: <RotateCcw className="h-5 w-5" />, title: '4段階で評価する', text: 'もう一度・難しい・普通・簡単から、カードの思い出しやすさに合う評価を選びます。' },
          { icon: <Keyboard className="h-5 w-5" />, title: 'キーボード操作', text: '学習中は数字キーで評価できます。Spaceキーで答えの表示・非表示を切り替えられます。' },
          { icon: <CircleHelp className="h-5 w-5" />, title: 'データについて', text: 'ログインしない場合は端末内に保存されます。バックアップは設定からJSONで書き出せます。' },
        ].map((item) => (
          <div key={item.title} className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-surface)] p-5">
            <div className="flex items-center gap-2 text-blue-600 dark:text-blue-400">
              {item.icon}
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">{item.title}</h2>
            </div>
            <p className="mt-2 text-sm leading-6 text-[var(--text-secondary)]">{item.text}</p>
          </div>
        ))}
      </section>

      <section className="space-y-4 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-surface)] p-5">
        <h2 className="text-sm font-semibold text-[var(--text-primary)]">よくある質問</h2>
        <div className="space-y-4 text-sm">
          <div>
            <p className="font-medium text-[var(--text-primary)]">カードやデッキはどこに保存されますか？</p>
            <p className="mt-1 leading-6 text-[var(--text-muted)]">通常はこのブラウザの端末内に保存されます。Googleログインを使うと、複数端末で同期できます。</p>
          </div>
          <div>
            <p className="font-medium text-[var(--text-primary)]">別の端末でも使えますか？</p>
            <p className="mt-1 leading-6 text-[var(--text-muted)]">同じGoogleアカウントでログインし、設定のクラウド同期から同期してください。初回はバックアップもおすすめです。</p>
          </div>
          <div>
            <p className="font-medium text-[var(--text-primary)]">Ankiのデッキを読み込めますか？</p>
            <p className="mt-1 leading-6 text-[var(--text-muted)]">Anki互換画面から.apkg、.colpkg、CSV、TSV、TXTを読み込めます。音声は表示せず、画像などのメディアは対応形式で保存します。</p>
          </div>
        </div>
      </section>
    </div>
  );
}
