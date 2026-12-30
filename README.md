# RecallFlow（大学受験向け Anki型暗記学習アプリ）

高校生・大学受験生の日常学習に最適化された、FSRS（Free Spaced Repetition Scheduler）搭載のWeb/PWA暗記学習アプリです。

## 開発状況（段階的リリース）

- [ ] **第1段階：基本機能**（デッキ管理、カード作成・編集、基本/双方向カード、学習画面、FSRS復習管理、ローカル保存）
- [ ] **第2段階：実用性の向上**（画像・LaTeX数式・化学反応式・化学構造式、表・音声・リッチテキスト、穴埋め・画像穴埋め・選択問題・入力問題、学習統計、カード検索・一括編集、Anki APKG/CSV/TSVインポート・エクスポート）
- [ ] **第3段階：複数端末対応**（PWA対応、利用者認証、クラウド同期・競合対策、オフライン学習、自動バックアップ・復元）
- [ ] **第4段階：AIカード生成機能**（画像・PDF・テキストからの問題自動生成、穴埋め・数式・化学構造式対応、重複チェック）

詳細な進捗と次の作業は [PROGRESS.md](./PROGRESS.md) を参照してください。
設計仕様・DB設計は [docs/DESIGN.md](./docs/DESIGN.md) を参照してください。

## 技術構成（すべて無料枠・オープンソース中心）

- **UI / Build**: React + TypeScript + Vite + Tailwind CSS
- **アイコン**: Lucide React
- **間隔反復アルゴリズム**: `ts-fsrs`（Anki採用のFSRSアルゴリズム実装）
- **ローカルDB / オフライン**: IndexedDB（Dexie.js）
- **数式・化学反応式**: KaTeX + mhchem（第2段階）
- **化学構造式**: SmilesDrawer（第2段階）+ 画像貼り付け対応
- **統計グラフ**: Recharts（第2段階）
- **Anki互換**: JSZip + sql.js（第2段階）
- **PWA**: vite-plugin-pwa（第3段階）
- **テスト**: Vitest + React Testing Library

## セットアップ（予定）

```bash
npm install
npm run dev
```

ビルドとテスト：

```bash
npm run test
npm run build
```

## クラウド同期（Supabase・任意）

ログインしなくても端末内（IndexedDB）のみで使えます。Google
アカウントでログインすると、デッキ・ノート・カード・学習履歴・メディア・設定が
Supabase 経由で複数端末間同期されます（ローカル優先、更新日時の新しい方を採用、
学習履歴は追記のみの和集合）。

有効化の手順：

1. [Supabase](https://supabase.com/) でプロジェクトを作成する。
2. Supabase ダッシュボードの **SQL Editor** で [`supabase/schema.sql`](./supabase/schema.sql)
   を実行する（同期用テーブル、Row Level Security、メディア用 Storage バケットを作成）。
3. **Authentication > Providers > Google** を有効化する。Google Cloud Console で
   OAuth クライアントを作成し、承認済みリダイレクト URI に Supabase が表示する
   `https://<project-ref>.supabase.co/auth/v1/callback` を登録して、
   クライアント ID / シークレットを Supabase に入力する。
4. **Authentication > URL Configuration** で、Site URL と Redirect URLs に
   アプリのURL（例: `https://kiki8130.github.io/anki-study-app/` と
   ローカル開発用の `http://localhost:5173/`）を追加する。
5. **Project Settings > API** の Project URL と anon public キーを環境変数に設定する。
   ローカル開発では `.env.example` をコピーして `.env` を作る。
   GitHub Pages へデプロイする場合は、リポジトリの
   **Settings > Secrets and variables > Actions** に
   `VITE_SUPABASE_URL` と `VITE_SUPABASE_ANON_KEY` を登録し、
   デプロイワークフローのビルドステップに環境変数として渡す。

環境変数が未設定のビルドでは同期UIに「未設定」と表示され、アプリは
ローカルのみで通常通り動作します。anon キーは公開前提のキーで、
データ保護は Row Level Security（自分の行しか読み書きできない）で行います。

## 注意事項

- データはブラウザ内（IndexedDB）に自動保存され、ログイン時のみ Supabase に同期されます。
