-- RecallFlow クラウド同期用スキーマ
-- Supabase ダッシュボードの SQL Editor に貼り付けて実行してください。
--
-- 各テーブルは「利用者ごとに、レコード1件 = 1行」で、レコード全体を
-- data (jsonb) に保持します。updated_at は epoch ミリ秒で、
-- クライアント側の last-write-wins マージに使います。
-- Row Level Security により、利用者は自分の行しか読み書きできません。

create table if not exists public.recallflow_decks (
  user_id uuid not null references auth.users (id) on delete cascade,
  id text not null,
  data jsonb not null,
  updated_at bigint not null,
  primary key (user_id, id)
);

create table if not exists public.recallflow_notes (
  user_id uuid not null references auth.users (id) on delete cascade,
  id text not null,
  data jsonb not null,
  updated_at bigint not null,
  primary key (user_id, id)
);

create table if not exists public.recallflow_cards (
  user_id uuid not null references auth.users (id) on delete cascade,
  id text not null,
  data jsonb not null,
  updated_at bigint not null,
  primary key (user_id, id)
);

create table if not exists public.recallflow_revlogs (
  user_id uuid not null references auth.users (id) on delete cascade,
  id text not null,
  data jsonb not null,
  updated_at bigint not null,
  primary key (user_id, id)
);

create table if not exists public.recallflow_media (
  user_id uuid not null references auth.users (id) on delete cascade,
  id text not null,
  data jsonb not null,
  updated_at bigint not null,
  primary key (user_id, id)
);

create table if not exists public.recallflow_settings (
  user_id uuid not null references auth.users (id) on delete cascade,
  id text not null,
  data jsonb not null,
  updated_at bigint not null,
  primary key (user_id, id)
);

-- RLS 有効化 + 「自分の行だけ」ポリシー
do $$
declare
  t text;
begin
  foreach t in array array[
    'recallflow_decks',
    'recallflow_notes',
    'recallflow_cards',
    'recallflow_revlogs',
    'recallflow_media',
    'recallflow_settings'
  ]
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_own_rows', t);
    execute format(
      'create policy %I on public.%I for all to authenticated '
      || 'using (auth.uid() = user_id) with check (auth.uid() = user_id)',
      t || '_own_rows', t
    );
  end loop;
end $$;

-- メディア（画像・音声）用 Storage バケット。
-- オブジェクト名は "<user_id>/<media_id>" で、自分のフォルダだけ読み書き可能。
insert into storage.buckets (id, name, public)
values ('media', 'media', false)
on conflict (id) do nothing;

drop policy if exists "media_own_folder_select" on storage.objects;
create policy "media_own_folder_select"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'media'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "media_own_folder_insert" on storage.objects;
create policy "media_own_folder_insert"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'media'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "media_own_folder_update" on storage.objects;
create policy "media_own_folder_update"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'media'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'media'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "media_own_folder_delete" on storage.objects;
create policy "media_own_folder_delete"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'media'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
