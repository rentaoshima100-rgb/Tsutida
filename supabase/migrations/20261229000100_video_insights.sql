-- =====================================================================
-- 2026-12-29 売れ筋と、見本の動画
-- 1. 行事と学年ごとに、買ったお子さまの割合を数える（配り忘れの知らせにも使う）
-- 2. 動画を調べた結果。残すのは数字と種目の名前だけ（映像・画像・声は、管理者のパソコンの外に出さない）
-- 3. 保護者のページに出す短い見本と、それを見た家庭・注文した家庭
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. 行事 × 学年：登録しているお子さま、買ったお子さま、枚数、売上
--    登録していなくても、電話で買ったお子さまは両方に入れる
-- ---------------------------------------------------------------------
create or replace function public.event_grade_sales(p_fiscal_year integer, p_event_ids uuid[] default null)
returns table (event_id uuid, grade_label text, children bigint, buyers bigint, dvd bigint, bluray bigint, revenue bigint)
language sql
stable
set search_path = ''
as $$
  with ev as (
    select e.id, e.fiscal_year from public.events e
    where e.status <> 'draft'
      and case when p_event_ids is null then e.fiscal_year = p_fiscal_year else e.id = any (p_event_ids) end
  ), bought as (
    select o.event_id, oi.child_id, min(oi.grade_label_snapshot) as grade_label,
           sum(oi.quantity) filter (where p.media = 'dvd') as dvd,
           sum(oi.quantity) filter (where p.media = 'bluray') as bluray,
           sum(oi.amount) as revenue
    from ev
    join public.orders o on o.event_id = ev.id and o.payment_status in ('paid', 'partially_refunded')
    join public.order_items oi on oi.order_id = o.id and oi.canceled_at is null
    join public.products p on p.id = oi.product_id
    group by o.event_id, oi.child_id
  ), known as (
    select ev.id as event_id, ce.child_id, min(c.grade_label) as grade_label
    from ev
    join public.event_targets et on et.event_id = ev.id
    join public.classes c on c.id = et.class_id
    join public.child_enrollments ce on ce.class_id = c.id and ce.fiscal_year = ev.fiscal_year
    where exists (
      select 1 from public.member_children mc
      where mc.child_id = ce.child_id and mc.fiscal_year = ev.fiscal_year and mc.revoked_at is null
    )
    group by ev.id, ce.child_id
  )
  select coalesce(k.event_id, b.event_id), coalesce(k.grade_label, b.grade_label),
         count(*), count(b.child_id), coalesce(sum(b.dvd), 0)::bigint, coalesce(sum(b.bluray), 0)::bigint, coalesce(sum(b.revenue), 0)::bigint
  from known k
  full join bought b on b.event_id = k.event_id and b.child_id = k.child_id
  group by 1, 2;
$$;

-- ---------------------------------------------------------------------
-- 2. 動画を調べた結果
-- ---------------------------------------------------------------------
create table public.event_videos (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  -- 選んだファイルの名前。どの動画を調べたかを見分けるためだけに使う
  file_name text not null check (length(file_name) between 1 and 200),
  seconds integer not null check (seconds between 1 and 86400),
  -- 種目ごと：[{title, grades, start, end, cheer, people, motion, music}]
  parts jsonb not null default '[]',
  -- 一定の間隔ごとの、歓声・大きく写っている人数・動き・音楽（0〜100）
  levels jsonb not null default '{}',
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (event_id, file_name),
  check (pg_column_size(parts) < 200000 and pg_column_size(levels) < 400000)
);
alter table public.event_videos enable row level security;
create trigger event_videos_set_updated_at before update on public.event_videos for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- 3. 見本の動画。1つの行事に2つ以上あれば、家庭ごとに分けて出し、買われ方を比べる
-- ---------------------------------------------------------------------
create table public.event_samples (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  video_id uuid references public.event_videos (id) on delete set null,
  title text not null check (length(btrim(title)) between 1 and 60),
  -- 場面の種類：歓声が大きい所・大勢が写る所・顔が大きく写る所・動きが大きい所・手で選んだ所
  scene text not null check (scene in ('cheer', 'many', 'close', 'motion', 'pick')),
  start_sec numeric(9, 1) not null check (start_sec >= 0),
  length_sec numeric(5, 1) not null check (length_sec between 3 and 45),
  has_sound boolean not null default false,
  -- 空なら行事の対象の全員。入っていれば、その学年のお子さまがいる家庭にだけ出す
  target_grades text[] not null default '{}',
  video_path text not null,
  poster_path text not null,
  bytes integer not null check (bytes > 0),
  live boolean not null default true,
  -- 学校・園に許可をもらっていると確かめた人と日時。これがなければ作れない
  permitted_by uuid not null,
  permitted_at timestamptz not null default now(),
  stopped_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index event_samples_event_idx on public.event_samples (event_id);
alter table public.event_samples enable row level security;
create trigger event_samples_set_updated_at before update on public.event_samples for each row execute function public.set_updated_at();

-- どの家庭に、どの見本を出したか。sample_id が空の行は「比べるために、見本を出さなかった家庭」
create table public.sample_views (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  member_id uuid not null references public.members (id),
  sample_id uuid references public.event_samples (id) on delete cascade,
  shown_at timestamptz not null default now(),
  played_at timestamptz,
  seconds numeric(5, 1) not null default 0 check (seconds between 0 and 60),
  finished_at timestamptz,
  unique nulls not distinct (event_id, member_id, sample_id)
);
create index sample_views_sample_idx on public.sample_views (sample_id);
alter table public.sample_views enable row level security;

/*
 見本ごとの結果。人の名前は出さず、家庭の数だけを返す。
 ordered は、見本を出したあとに入った注文だけを数える（出す前から買っていた家庭は、数にも分母にも入れない）
*/
create or replace function public.sample_results(p_fiscal_year integer)
returns table (event_id uuid, sample_id uuid, shown bigint, played bigint, finished bigint, ordered bigint, played_ordered bigint)
language sql
stable
set search_path = ''
as $$
  select v.event_id, v.sample_id, count(*),
         count(*) filter (where v.played_at is not null),
         count(*) filter (where v.finished_at is not null),
         count(*) filter (where after.yes),
         count(*) filter (where after.yes and v.played_at is not null)
  from public.sample_views v
  join public.events e on e.id = v.event_id and e.fiscal_year = p_fiscal_year
  cross join lateral (
    select exists (select 1 from public.orders o where o.event_id = v.event_id and o.member_id = v.member_id and o.payment_status in ('pending', 'paid', 'partially_refunded') and o.created_at >= v.shown_at) as yes,
           exists (select 1 from public.orders o where o.event_id = v.event_id and o.member_id = v.member_id and o.payment_status in ('pending', 'paid', 'partially_refunded') and o.created_at < v.shown_at) as already
  ) after
  where not after.already
  group by v.event_id, v.sample_id;
$$;

-- 見本の置き場（非公開）。会員のページでだけ、期限つきのアドレスで出す
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('samples', 'samples', false, 4194304, array['video/mp4', 'image/jpeg'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- はじめはオフ。学校・園と曲の許可が取れてから、設定で入れる。compare：半分の家庭には出さず、効き目を確かめる
insert into public.settings (key, value, is_public) values
('samples', '{"enabled": false, "compare": false}', false)
on conflict (key) do nothing;

revoke all on public.event_videos, public.event_samples, public.sample_views from anon, authenticated;
grant all on public.event_videos, public.event_samples, public.sample_views to service_role;
revoke execute on function public.event_grade_sales(integer, uuid[]), public.sample_results(integer) from public, anon, authenticated;
grant execute on function public.event_grade_sales(integer, uuid[]), public.sample_results(integer) to service_role;
