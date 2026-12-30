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

## 注意事項

- データは第1・第2段階ではブラウザ内（IndexedDB）に自動保存されます。
- 第3段階のクラウド同期（Supabase等）や第4段階のAI機能（外部APIキー）は、課金や外部サービス登録が必要になる前に必ず確認を行います。
