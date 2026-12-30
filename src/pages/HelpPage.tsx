import { BookOpen, CircleHelp, Download, FileUp, Keyboard, RotateCcw } from 'lucide-react';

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

      <section className="space-y-5 rounded-2xl border border-blue-200 bg-blue-50/50 p-5 dark:border-blue-900/60 dark:bg-blue-950/20">
        <div>
          <h2 className="text-base font-semibold text-[var(--text-primary)]">LEAPをダウンロードして使う</h2>
          <p className="mt-1 text-sm leading-6 text-[var(--text-muted)]">
            音声を含めない、LEAPのみの2,300枚のデッキを使えます。
          </p>
        </div>
        <ol className="space-y-3 text-sm text-[var(--text-secondary)]">
          <li className="flex gap-3"><span className="font-bold text-blue-600">1.</span><span>下のボタンから <code className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-xs">LEAP_音声なし.apkg</code> をダウンロードします。</span></li>
          <li className="flex gap-3"><span className="font-bold text-blue-600">2.</span><span>RecallFlowの「Anki互換」を開き、「インポート」欄にダウンロードしたAPKGファイルを選択します。</span></li>
          <li className="flex gap-3"><span className="font-bold text-blue-600">3.</span><span>内容を確認してインポートします。完了するとホームにLEAPデッキが表示されます。</span></li>
        </ol>
        <a
          href={`${import.meta.env.BASE_URL}LEAP_音声なし.apkg`}
          download="LEAP_音声なし.apkg"
          className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-700"
        >
          <Download className="h-4 w-4" /> LEAPをダウンロード
        </a>
      </section>

      <section className="space-y-3 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-surface)] p-5">
        <h2 className="text-base font-semibold text-[var(--text-primary)]">iPhoneでアプリのように使う</h2>
        <ol className="space-y-2 text-sm leading-6 text-[var(--text-secondary)]">
          <li>1. iPhoneのSafariでRecallFlowを開きます。</li>
          <li>2. 画面下部の共有ボタンをタップします。</li>
          <li>3. 「ホーム画面に追加」を選び、「追加」をタップします。</li>
          <li>4. ホーム画面のRecallFlowアイコンから起動します。</li>
        </ol>
        <p className="text-xs leading-5 text-[var(--text-muted)]">
          ホーム画面から起動すると、アプリに近い表示で使えます。学習データは端末内に保存され、Googleログインを使うと他の端末とも同期できます。
        </p>
      </section>

      <section className="space-y-5 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-surface)] p-5">
        <div className="flex items-center gap-2">
          <FileUp className="h-5 w-5 text-blue-600 dark:text-blue-400" />
          <h2 className="text-base font-semibold text-[var(--text-primary)]">手持ちの単語帳を取り込む</h2>
        </div>
        <p className="text-sm leading-6 text-[var(--text-secondary)]">
          紙の単語帳やテキストをAIに整理してもらい、CSVまたはAPKGにしてからインポートできます。
        </p>

        <div>
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">方法A：AIでCSVを作る</h3>
          <ol className="mt-2 space-y-2 text-sm leading-6 text-[var(--text-secondary)]">
            <li>1. 単語帳のページを撮影するか、単語と意味の文章をAIに入力します。</li>
            <li>2. AIに次のように依頼します。</li>
          </ol>
          <pre className="mt-2 overflow-x-auto rounded-xl bg-[var(--bg-base)] p-3 text-xs leading-5 text-[var(--text-secondary)]">{`次の単語帳データをRecallFlow用CSVにしてください。
列は「表,裏」の2列、1行1カードにしてください。
表には英単語、裏には日本語の意味を入れてください。
CSV以外の説明文は出力しないでください。

データ：
（ここに単語帳の内容を貼り付ける）`}</pre>
          <ol start={3} className="mt-2 space-y-2 text-sm leading-6 text-[var(--text-secondary)]">
            <li>3. AIが作ったCSVをテキストファイルとして保存します。文字コードはUTF-8がおすすめです。</li>
            <li>4. RecallFlowの「Anki互換」からCSVを選び、区切り文字や重複処理を確認してインポートします。</li>
          </ol>
        </div>

        <div className="border-t border-[var(--border-color)] pt-4">
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">方法B：AIでAPKGを作る</h3>
          <ol className="mt-2 space-y-2 text-sm leading-6 text-[var(--text-secondary)]">
            <li>1. APKGを作成できるAIツールに、単語と意味のデータを渡します。</li>
            <li>2. 「Anki互換のAPKGにして。表面に英単語、裏面に日本語訳を入れて」と依頼します。</li>
            <li>3. 作成されたAPKGをダウンロードし、「Anki互換」からインポートします。</li>
          </ol>
          <p className="mt-3 text-xs leading-5 text-[var(--text-muted)]">
            AIの出力は必ず確認してください。誤訳、重複、個人情報が含まれていないか確認してからインポートしましょう。
          </p>
        </div>
      </section>
    </div>
  );
}
