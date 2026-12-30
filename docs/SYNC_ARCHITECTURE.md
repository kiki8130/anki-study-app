# クラウド同期・競合対策・認証設計 (docs/SYNC_ARCHITECTURE.md)

第3段階で PC と iPhone 間を無料で安全に同期するための設計です。

## 技術構成（無料枠優先）
- **認証・DB・ストレージ**: Supabase Free Tier（Email / OAuth 認証、PostgreSQL、Storage）
- **アクセス制御**: すべてのテーブルで **Row Level Security (RLS)** を有効化し、`auth.uid() = user_id` のレコードのみ読み書き可能にする
- **オフラインファースト**: 端末の IndexedDB を正（Local-first）とし、通信可能なときだけ差分同期（Push / Pull）を実行する

## 同期時の競合対策
1. **デッキ・ノート（マスタデータ）**: `updatedAt` の新しい方を採用（Last-Write-Wins）。削除は論理削除（`deletedAt`）で伝播させる。
2. **学習履歴（`revlogs`）**: 追記専用（Append-only）ログのため、UUID 主キーで重複排除しながら **和集合マージ** する（複数端末で別々に解いた履歴が絶対に消えない）。
3. **カードのFSRS状態（`cards.fsrs`）**: 両端末で同一カードをオフライン復習した場合は、マージ後の最新 `revlogs` から `ts-fsrs` でリプレイ再計算するか、`last_review` が新しい方を採用する。

## 課金・外部登録について
- Supabase プロジェクトの作成・接続情報（Project URL / Anon Key）の設定は、**利用者の承認を得てから** 実施します。
- 無料枠の範囲内（通常の個人利用なら十分余裕あり）で運用可能ですが、将来データ量が増えた場合も手動 JSON バックアップで移行可能です。
