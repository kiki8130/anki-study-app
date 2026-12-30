# システム設計書 (docs/DESIGN.md)

## 1. アーキテクチャ概要

```
[React UI Layer (Pages / Components)]
   ├── HomePage (サマリー + 階層デッキツリー)
   ├── StudyPage (問題表示 / 4段階評価 / キーボード操作)
   ├── DeckManagePage (階層作成・移動・並べ替え・設定)
   ├── CardEditorPage (基本 / 双方向 / 今後拡張)
   ├── CardBrowserPage (検索・編集・一時停止・ゴミ箱)
   └── SettingsPage (FSRS目標保持率・1日上限・テーマ・バックアップ)
            │
[Domain Services]
   ├── fsrsService.ts   (ts-fsrs ラッパー: 次回日程・保持率・プレビュー)
   ├── studyQueue.ts    (親デッキ配下集約・新規/復習上限・苦手優先ソート)
   ├── deckTree.ts      (階層ツリー構築・子孫ID取得・移動循環チェック)
   └── backupService.ts (JSONエクスポート/インポート・論理削除復元)
            │
[Persistence Layer (Dexie.js / IndexedDB)]
   ├── decks
   ├── notes
   ├── cards
   ├── revlogs
   ├── media (第2段階)
   └── settings
```

## 2. データベース設計（IndexedDB / Dexie）

Anki と同様に **Note（元データ）** と **Card（出題単位・学習進捗）** を分離します。
これにより、双方向カード（例：アミノ酸名 ↔ 構造式）や将来の穴埋め・画像穴埋めカードで、元データを1つに保ったまま **各カードのFSRS学習状態を独立管理** できます。

### decks
| カラム | 型 | 説明 |
|---|---|---|
| `id` | `string` (UUID) | 主キー |
| `name` | `string` | デッキ名 |
| `parentId` | `string \| null` | 親デッキID（ルートは `null`） |
| `sortOrder` | `number` | 同一親内での表示順 |
| `description` | `string` | 説明（任意） |
| `newLimitOverride` | `number \| null` | 1日の新規上限（nullなら全体設定を使用） |
| `reviewLimitOverride` | `number \| null` | 1日の復習上限（nullなら全体設定を使用） |
| `isCollapsed` | `boolean` | ツリー折りたたみ状態 |
| `createdAt` | `number` | 作成日時 (epoch ms) |
| `updatedAt` | `number` | 更新日時 (epoch ms) |
| `deletedAt` | `number \| null` | 論理削除日時（ゴミ箱・復元用） |

### notes
| カラム | 型 | 説明 |
|---|---|---|
| `id` | `string` (UUID) | 主キー |
| `deckId` | `string` | 所属デッキID |
| `noteType` | `NoteType` | `'basic' \| 'bidirectional' \| 'cloze' \| 'image_occlusion' \| 'multiple_choice' \| 'typing'` |
| `front` | `string` | 表面コンテンツ（HTML/リッチテキスト・将来拡張互換） |
| `back` | `string` | 裏面コンテンツ |
| `extra` | `string` | 補足・解説（任意） |
| `tags` | `string[]` | タグ一覧 |
| `payload` | `Record<string, unknown>` | 穴埋め・選択問題・画像穴埋め等の拡張データ |
| `createdAt` | `number` | 作成日時 |
| `updatedAt` | `number` | 更新日時 |
| `deletedAt` | `number \| null` | 論理削除日時 |

### cards
| カラム | 型 | 説明 |
|---|---|---|
| `id` | `string` (UUID) | 主キー |
| `noteId` | `string` | 親ノートID |
| `deckId` | `string` | 所属デッキID（クエリ高速化のため非正規化、ノート移動時に同期更新） |
| `ordinal` | `number` | テンプレート番号（基本: 0、双方向: 0=表→裏 / 1=裏→表） |
| `suspended` | `boolean` | 一時停止フラグ |
| `fsrs` | `FSRSCardState` | `ts-fsrs` の `Card` オブジェクト（due, stability, difficulty, elapsed_days, scheduled_days, learning_steps, reps, lapses, state, last_review） |
| `createdAt` | `number` | 作成日時 |
| `updatedAt` | `number` | 更新日時 |
| `deletedAt` | `number \| null` | 論理削除日時 |

### revlogs
| カラム | 型 | 説明 |
|---|---|---|
| `id` | `string` (UUID) | 主キー |
| `cardId` | `string` | 対象カードID |
| `deckId` | `string` | 学習時点のデッキID |
| `rating` | `1 \| 2 \| 3 \| 4` | 1:Again, 2:Hard, 3:Good, 4:Easy |
| `state` | `number` | 回答前のFSRS State |
| `due` | `number` | 回答前の予定日時 |
| `stability` | `number` | 回答後の記憶安定性 |
| `difficulty` | `number` | 回答後の難易度 |
| `elapsedDays` | `number` | 前回復習からの経過日数 |
| `scheduledDays` | `number` | 今回の予定間隔（日数） |
| `durationMs` | `number` | 回答にかかった時間 (ms) |
| `reviewedAt` | `number` | 回答日時 (epoch ms) |

### settings
| カラム | 型 | 説明 |
|---|---|---|
| `key` | `string` | 主キー（例: `'app'`） |
| `value` | `AppSettings` | `requestRetention` (初期 `0.90`), `dailyNewLimit` (初期 `20`), `dailyReviewLimit` (初期 `200`), `theme` (`'system' \| 'light' \| 'dark'`), `dayStartHour` (初期 `4`), `prioritizeHardCards` (初期 `true`) |

## 3. UI・UX設計方針
- **カラーパレット**: 白 / 黒 / グレー基調（ライト: `#FFFFFF` / `#F8FAFC` / `#0F172A`、ダーク: `#0B0F17` / `#111827` / `#F8FAFC`）
- **アクセントカラー**: ブルー系（`#2563EB` / `#3B82F6`）
- **学習画面の集中設計**: ヘッダーを最小限にし、問題カードを大きく中央表示。スマホでは画面下部に親指で押しやすい4段階評価ボタンを固定配置。
- **キーボード操作**: `Space` / `Enter` で解答表示、`1`〜`4` で評価。
- **初期サンプルデータ**: 起動時に高校大学受験向けの階層デッキ例（化学＞有機化合物＞炭化水素＞アルカン/アルケン/アルキン、官能基、アルコール、芳香族化合物、アミノ酸、英語、数学、物理）と数枚のサンプルカードをボタン1つ（または初回自動）で投入できるようにし、すぐ体験できる状態にする。
