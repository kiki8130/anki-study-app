# RecallFlow（Anki型暗記学習アプリ）引継ぎ文

あなたはこのプロジェクトの開発を引き継ぐAIです。以下の前提で作業してください。

## プロジェクト概要

- 高校生・大学受験向けのAnki型暗記学習Webアプリ「RecallFlow」。FSRSスケジューリング搭載。
- 公開URL: https://kiki8130.github.io/anki-study-app/
- GitHubリポジトリ: https://github.com/kiki8130/anki-study-app （Public、mainブランチ）
- プライバシーポリシー: https://kiki8130.github.io/anki-study-app/privacy.html
- オーナーは日本の高校生（GitHubアカウント kiki8130）。他人が使うことも想定して公開している。
- 元々はGoogle AntigravityのエージェントがPhase 1を実装し、2026-12-30にMuseへ引き継がれてGitHub公開・同期実装・バグ修正が行われた。

## 技術スタック

- React 19 + TypeScript + Vite 8、Tailwind CSS v4
- ローカルDB: Dexie（IndexedDB）。DB名 `RecallFlowDB`
- FSRS: ts-fsrs
- Anki互換: sql.js（SQLite WASM）、JSZip、fzstd（zstd展開）
- 数式表示: KaTeX、HTMLサニタイズ: DOMPurify、アイコン: lucide-react
- クラウド同期: @supabase/supabase-js（Supabase Auth + Postgres + Storage）
- テスト: Vitest（node環境）

## 開発・デプロイ手順

- ローカル: `npm install` → `npm run dev`（http://localhost:5173/）
- テスト: `TZ=Asia/Tokyo npm test`（タイムゾーンを指定しないと連続学習日数のテストが1件落ちる。コードのバグではなく環境依存）
- ビルド: `npm run build`（チャンクサイズ警告が出るがエラーではない）
- デプロイ: mainへpushするとGitHub Actions（`.github/workflows/deploy-pages.yml`）がテスト→ビルド→GitHub Pages公開を自動実行する。反映まで約1分。
- Viteのbaseは環境変数 `GITHUB_PAGES=true` のときだけ `/anki-study-app/`、通常は `/`。
- 注意: MuseのGitHub Appは `.github/workflows/` 配下をpushできない（403）。ワークフロー変更はGitHubのWeb UIで行うこと。

## 実装済み機能

- ホーム: 今日の新規/復習数、連続学習日数、階層デッキツリー
- デッキ管理（階層構造）、カード作成/編集（基本・双方向・穴埋め）
- 学習画面: FSRS 4段階評価（もう一度/難しい/普通/簡単）、キーボードショートカット、Undo
- カードブラウザ: 検索、複製、一時停止、リセット、ゴミ箱
- 設定: 目標保持率、1日の上限、日付境界時刻、テーマ（ライト/ダーク切替）、JSONバックアップ/復元、自動スナップショット
- Anki互換インポート/エクスポート: CSV/TSV/TXT/.apkg/.colpkg、UTF-8/Shift_JIS、区切り自動判定、重複処理、インポートのロールバック/Undo。APKGの往復で階層デッキ・基本/逆/穴埋め・メディア・FSRS状態・履歴を保持。
- サンプルカードは削除済み。初回起動は空の状態（既存ブラウザのサンプルも一度だけ自動削除される仕組み入り。`sampleDataCleared` フラグで二度と消えない）。

## データ保存と同期の仕組み

- ログインなし: カード等はブラウザ内IndexedDBにのみ保存。その端末・そのブラウザでのみ見える。サイトデータ削除で消える。
- Googleログイン（任意）: Supabase経由でクラウド同期が有効化される。ローカル優先（local-first）で、オフラインでも学習可能。
- 同期対象: デッキ／ノート／カード／学習履歴／メディア／設定。
- マージ方式: 更新日時によるlast-write-wins（削除は `deletedAt` 墓標で伝播）、学習履歴は追記のみの和集合。冪等。
- 同期トリガー: ログイン時、起動時（ログイン済み）、手動ボタン、ローカル変更後3秒デバウンス。
- 別アカウントでログインし直した場合は、端末内データが他人のアカウントへ混ざらないよう自動同期を止めるガードあり。

## Supabase / Google側の設定（設定済み）

- Supabaseプロジェクト名 `recallflow`、リージョン Northeast Asia (Tokyo)、無料プラン。Organization名も `recallflow`（Free）。
- Project URL: https://ypxxxmhtqkujklmadphj.supabase.co
- テーブル: `recallflow_decks/notes/cards/revlogs/media/settings`（各行 = 利用者×レコード1件、`data` jsonb + `updated_at`）。RLSで「自分の行だけ」読み書き可。スキーマはリポジトリの `supabase/schema.sql`。
- Storageバケット `media`（非公開、`<user_id>/<media_id>` 形式、自分のフォルダのみアクセス可）。
- AuthenticationのURL設定: Site URLとRedirect URLsに https://kiki8130.github.io/anki-study-app/ と http://localhost:5173/ を登録済み。
- Googleプロバイダ有効化済み。Google Cloudプロジェクト `recallflow`（ID: recallflow-519311）、OAuth同意画面はExternal・本番公開済み（審査なし）。承認済みリダイレクトURIはSupabaseのコールバックURL。
- GitHub ActionsのSecretsに `VITE_SUPABASE_URL` と `VITE_SUPABASE_ANON_KEY`（publishableキー）を登録済み。ワークフローのビルドステップで環境変数として渡している。
- キーの扱い: publishable/anonキーは公開前提でRLSが保護する。service_role（secret）キーとGoogleクライアントシークレット、DBパスワードは絶対にコードやチャットに書かないこと。DBパスワードは自動生成で誰も控えていない（必要ならSupabaseダッシュボードでリセット可能）。

## 既知の問題・進行中の作業

1. **同期がPCで固まる問題（調査・修正中）**: ログイン済みのPC Chromeで「今すぐ同期」を押すと「同期中…」のまま進まない。第一弾の修正（必ず結果表示、進捗表示、通信60秒/全体90秒タイムアウト、認証イベントが表示を上書きしない）まではpush済みだが、ユーザー環境では依然「同期中…」のみ表示で止まる。疑い: 認証確認（getSession）のnavigator.locksデッドロック（複数タブ含む）、大量データの初回アップロード、メディアアップロードの停滞。次の修正方針: 最初から段階表示（認証確認中→…）、認証呼び出しにもタイムアウト、ロック回避、分割アップロード＋件数進捗、メディアはファイル単位で失敗許容、全体タイムアウトで必ずUI復旧。
2. Ankiインポートの「no query solution」エラーは修正済み。原因は新スキーマ（collection.anki21b等）の `unicase` 照合順序をsql.jsが扱えないこと。対策としてDBを開く際にDDL内のunicaseをnocaseへ置換して開き直している。あわせてメディアのzstd展開、穴埋め判定（notetypes.configのkind）、エラー日本語化も実施済み。
3. 実Supabaseプロジェクトでのログイン〜同期の完全な実地検証は未完了（ログイン自体はユーザーのPCで成功している）。

## 今後の候補（未着手、優先順は未決定）

- 学習統計（日別件数/時間、正答率、保持率、復習予測、弱点カード、ヒートマップ）
- 画像ドラッグ&ドロップ/貼り付けエディタ、リッチテキストツールバー
- Image Occlusion、多肢選択・入力式カード
- 化学構造式
- 他人利用を本格化する場合: 利用規約、アカウント削除機能、容量制限などの悪用対策、共有デッキ

## 作業上の約束

- ユーザーは短く具体的な指示を出す。範囲や担当が曖昧なときは実行前に一言確認する。
- 変更したら必ずテスト（TZ=Asia/Tokyo）とビルドを通してからpushする。push後はActionsの成功と公開URLの表示を確認する。
- エラーメッセージは日本語で、理由と対処が分かるようにする。無言で失敗する経路を作らない。
- 秘密情報（トークン、シークレット、パスワード）をチャット・コード・コミットに含めない。
- 有料プランへのアップグレードや課金が発生する操作は、ユーザーの明示的な許可なしに行わない。
