-- =====================================================================
-- 2026-12-28 管理画面を楽にする
-- 1. 学年で選ぶ：行事と商品の対象を「全員」「学年」で決められる。クラス名は保護者が登録のときに入れる
-- 2. 問い合わせ：届いた内容・調べたこと・返信の下書きを1か所にまとめる
-- 3. AI の使用の記録（内容は残さない）
-- =====================================================================

-- 1-1. クラス名を比べるための形（「１組」「1組」「一組」、「さくら」「さくら組」「サクラ組」を同じとみなす）
--      src/lib/domain/grades.ts の classNameKey と同じ決まりにする。「つぐみ」「めぐみ」の「ぐみ」は外さない
create or replace function public.class_name_key(p text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case when s.k ~ '^(組|くみ|ぐみ|くらす)$' then s.k
              else regexp_replace(regexp_replace(s.k, '(組|くらす)$', ''), '^(.{2,}|[0-9a-z])(くみ|ぐみ)$', '\1') end
  from (select translate(regexp_replace(lower(public.kana_name_key(p)), '[・･._‐－—–]', '', 'g'), '一二三四五六七八九', '123456789') as k) s;
$$;

-- 1-2. 対象の決め方。classes は、クラスを1つずつ選んだ行事（これまでの形）
alter table public.events
  add column target_scope text not null default 'classes' check (target_scope in ('all', 'grades', 'classes')),
  add column target_grades text[] not null default '{}';
-- 商品：空なら行事の対象と同じ。入っていれば、その学年だけに売る
alter table public.products add column target_grades text[] not null default '{}';
-- 保護者の登録で自動でできたクラス（だれもいなくなったら、選択肢から消す）
alter table public.classes add column auto_created boolean not null default false;

-- 1-3. 対象が「全員」「学年」の行事は、クラスが増えたり学年が変わったりするたびに、対象のクラスをそろえる
create or replace function public.sync_event_targets(p_event_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_event public.events%rowtype;
begin
  select * into v_event from public.events where id = p_event_id;
  if not found or v_event.target_scope = 'classes' then
    return;
  end if;
  insert into public.event_targets (event_id, class_id)
  select v_event.id, c.id
  from public.classes c
  where c.school_id = v_event.school_id and c.fiscal_year = v_event.fiscal_year
    and (v_event.target_scope = 'all' or c.grade_label = any (v_event.target_grades))
  on conflict do nothing;
  delete from public.event_targets et
  using public.classes c
  where et.event_id = v_event.id and c.id = et.class_id
    and (
      c.school_id <> v_event.school_id or c.fiscal_year <> v_event.fiscal_year
      or not (v_event.target_scope = 'all' or c.grade_label = any (v_event.target_grades))
    );
end;
$$;

create or replace function public.events_sync_targets()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  perform public.sync_event_targets(new.id);
  return null;
end;
$$;
create trigger events_sync_targets
  after insert or update of target_scope, target_grades, school_id, fiscal_year on public.events
  for each row execute function public.events_sync_targets();

create or replace function public.classes_sync_targets()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  perform public.sync_event_targets(e.id)
  from public.events e
  where e.school_id = new.school_id and e.fiscal_year = new.fiscal_year and e.target_scope <> 'classes';
  return null;
end;
$$;
create trigger classes_sync_targets
  after insert or update of grade_label on public.classes
  for each row execute function public.classes_sync_targets();

-- 1-4. いまある行事を、意味の変わらない範囲で新しい決め方に移す（全クラスが対象なら「全員」、学年がそろっていれば「学年」）
update public.events e set target_scope = 'all'
where exists (select 1 from public.event_targets et where et.event_id = e.id)
  and not exists (
    select 1 from public.classes c
    where c.school_id = e.school_id and c.fiscal_year = e.fiscal_year
      and not exists (select 1 from public.event_targets et where et.event_id = e.id and et.class_id = c.id)
  )
  -- 「全員」にするのは、その種別の学年が全部そろっているときだけ。卒業式のために6年だけ、音楽会のために5・6年だけを
  -- 登録した学校では「学年」にする（あとから来た学年にまで売ってしまうため）
  and exists (
    select 1 from public.schools s
    where s.id = e.school_id and (
      s.kind = 'general'
      or (select array_agg(distinct c.grade_label) from public.event_targets et join public.classes c on c.id = et.class_id where et.event_id = e.id)
         @> case s.kind when 'preschool' then array['年少', '年中', '年長'] when 'junior_high' then array['1年', '2年', '3年'] else array['1年', '2年', '3年', '4年', '5年', '6年'] end
    )
  );
update public.events e set target_scope = 'grades', target_grades = g.grades
from (
  select et.event_id, array_agg(distinct c.grade_label) as grades
  from public.event_targets et join public.classes c on c.id = et.class_id
  group by et.event_id
) g
where g.event_id = e.id and e.target_scope = 'classes'
  and not exists (
    select 1 from public.classes c
    where c.school_id = e.school_id and c.fiscal_year = e.fiscal_year and c.grade_label = any (g.grades)
      and not exists (select 1 from public.event_targets et where et.event_id = e.id and et.class_id = c.id)
  );
-- 商品も同じ：絞り込んだクラスが、行事の対象のうち学年ごとにそろっていれば「学年」に移す
with g as (
  select pt.product_id, p.event_id, array_agg(distinct c.grade_label) as grades
  from public.product_targets pt
  join public.products p on p.id = pt.product_id
  join public.events e on e.id = p.event_id and e.target_scope <> 'classes'
  join public.classes c on c.id = pt.class_id
  group by pt.product_id, p.event_id
), whole as (
  select g.* from g
  where not exists (
    select 1 from public.event_targets et join public.classes c on c.id = et.class_id
    where et.event_id = g.event_id and c.grade_label = any (g.grades)
      and not exists (select 1 from public.product_targets pt where pt.product_id = g.product_id and pt.class_id = c.id)
  )
), moved as (
  update public.products p set target_grades = w.grades from whole w where w.product_id = p.id returning p.id
)
delete from public.product_targets pt using moved m where pt.product_id = m.id;

-- 1-5. 学年の並び順をそろえる（人が数字を入れなくてよいようにする）
update public.classes c set grade_order = v.ord
from public.schools s,
  (values
    ('preschool', '0歳児', 0), ('preschool', '1歳児', 1), ('preschool', '2歳児', 2),
    ('preschool', '3歳児', 3), ('preschool', '年少', 3), ('preschool', '4歳児', 4), ('preschool', '年中', 4),
    ('preschool', '5歳児', 5), ('preschool', '年長', 5),
    ('elementary', '1年', 1), ('elementary', '2年', 2), ('elementary', '3年', 3), ('elementary', '4年', 4), ('elementary', '5年', 5), ('elementary', '6年', 6),
    ('junior_high', '1年', 1), ('junior_high', '2年', 2), ('junior_high', '3年', 3)
  ) as v(kind, label, ord)
where s.id = c.school_id and v.kind = s.kind and v.label = c.grade_label and c.grade_order <> v.ord;

-- 1-6. 学年とクラス名から、クラスを探す。なければ作る
create or replace function public.find_or_create_class(
  p_school_id uuid, p_fiscal_year integer, p_grade_label text, p_grade_order integer, p_name text, p_max_per_grade integer default 40
)
returns table (class_id uuid, created boolean)
language plpgsql
set search_path = ''
as $$
declare
  v_id uuid;
  v_key text := public.class_name_key(p_name);
  v_order integer;
begin
  if v_key = '' or btrim(coalesce(p_grade_label, '')) = '' then
    return;
  end if;
  -- 同じ名前のクラスを2つ作らないよう、同じ学校・年度の登録は順に処理する（register_school_code と同じ鍵）
  perform pg_advisory_xact_lock(hashtext('register:' || p_school_id::text || ':' || p_fiscal_year::text));
  select c.id into v_id from public.classes c
  where c.school_id = p_school_id and c.fiscal_year = p_fiscal_year and c.grade_label = p_grade_label and public.class_name_key(c.name) = v_key
  order by c.created_at limit 1;
  if v_id is not null then
    return query select v_id, false;
    return;
  end if;
  if (select count(*) from public.classes c where c.school_id = p_school_id and c.fiscal_year = p_fiscal_year and c.grade_label = p_grade_label) >= p_max_per_grade then
    return;
  end if;
  select c.grade_order into v_order from public.classes c
  where c.school_id = p_school_id and c.fiscal_year = p_fiscal_year and c.grade_label = p_grade_label limit 1;
  insert into public.classes (school_id, fiscal_year, grade_label, grade_order, name, auto_created)
  values (p_school_id, p_fiscal_year, p_grade_label, coalesce(v_order, p_grade_order), btrim(p_name), true)
  returning id into v_id;
  return query select v_id, true;
end;
$$;

-- 1-7. 保護者の登録：コードを確かめ、学年とクラス名からクラスを決めて登録する
create or replace function public.register_school_child(
  p_member_id uuid, p_code text, p_grade_label text, p_grade_order integer, p_class_name text,
  p_full_name text, p_full_name_kana text, p_target_child_id uuid, p_ip_hash text,
  p_max_accounts integer, p_max_failures integer default 5, p_window interval default interval '15 minutes'
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_check jsonb;
  v_class_id uuid;
  v_created boolean;
  v_result jsonb;
begin
  v_check := public.check_school_code(p_member_id, p_code, p_ip_hash, p_max_failures, p_window);
  if v_check ->> 'result' <> 'ok' then
    return v_check;
  end if;
  select f.class_id, f.created into v_class_id, v_created
  from public.find_or_create_class((v_check ->> 'school_id')::uuid, (v_check ->> 'fiscal_year')::integer, p_grade_label, p_grade_order, p_class_name) f;
  if v_class_id is null then
    return jsonb_build_object('result', 'class_required');
  end if;
  v_result := public.register_school_code(p_member_id, p_code, v_class_id, p_full_name, p_full_name_kana, p_target_child_id, p_ip_hash, p_max_accounts, p_max_failures, p_window);
  -- 登録できなかったのに、クラスだけが残らないようにする
  if v_created and v_result ->> 'result' not in ('linked', 'already_linked')
     and not exists (select 1 from public.child_enrollments ce where ce.class_id = v_class_id) then
    delete from public.event_targets et where et.class_id = v_class_id;
    delete from public.classes c where c.id = v_class_id;
  end if;
  -- 名前を間違えて登録し、取り消してから登録し直したとき：前の間違った名前に戻らないよう、いま入れた名前に直す。
  -- ほかの家族がつながっているお子さま・注文のあるお子さまの名前は変えない
  if v_result ->> 'result' = 'linked' and p_target_child_id is null and btrim(coalesce(p_full_name, '')) <> '' then
    update public.children ch
    set full_name = btrim(p_full_name), full_name_kana = btrim(p_full_name_kana)
    where ch.id = (v_result ->> 'child_id')::uuid
      and not exists (select 1 from public.member_children mc where mc.child_id = ch.id and mc.revoked_at is null and mc.member_id <> p_member_id)
      and not exists (
        select 1 from public.order_items oi join public.orders o on o.id = oi.order_id
        where oi.child_id = ch.id and oi.canceled_at is null and o.payment_status in ('pending', 'paid', 'partially_refunded')
      );
  end if;
  if v_result ? 'child_id' then
    v_result := v_result || jsonb_build_object('child_name', (select ch.full_name from public.children ch where ch.id = (v_result ->> 'child_id')::uuid));
  end if;
  return v_result;
end;
$$;

-- 1-8. 書き方の違いで2つに分かれたクラスを1つにまとめる（管理画面）
create or replace function public.merge_classes(p_from uuid, p_to uuid)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_from public.classes%rowtype;
  v_to public.classes%rowtype;
  v_children integer;
  v_items integer;
begin
  -- 登録の処理と同じ順に鍵を取る（保護者の登録と重なっても、互いに待ち続けない）
  select * into v_to from public.classes where id = p_to;
  perform pg_advisory_xact_lock(hashtext('register:' || v_to.school_id::text || ':' || v_to.fiscal_year::text));
  select * into v_from from public.classes where id = p_from for update;
  select * into v_to from public.classes where id = p_to for update;
  if v_from.id is null or v_to.id is null or v_from.id = v_to.id
     or v_from.school_id <> v_to.school_id or v_from.fiscal_year <> v_to.fiscal_year or v_from.grade_label <> v_to.grade_label then
    raise exception 'classes cannot be merged' using errcode = 'P0001';
  end if;
  update public.child_enrollments set class_id = v_to.id where class_id = v_from.id;
  get diagnostics v_children = row_count;
  -- まだ届けていない注文は、仕分け・ラベルの名前も新しいクラスにする
  update public.order_items set class_id = v_to.id, grade_label_snapshot = v_to.grade_label, class_name_snapshot = v_to.name
  where class_id = v_from.id and canceled_at is null and coalesce(fulfillment_status, 'accepted') in ('accepted', 'in_production');
  get diagnostics v_items = row_count;
  update public.order_items set class_id = v_to.id where class_id = v_from.id;
  update public.registration_codes set class_id = v_to.id where class_id = v_from.id;
  -- 「全員」「学年」の行事の対象は DB が決まりどおりにそろえるので、クラスを1つずつ選んだ行事だけ写す
  insert into public.event_targets (event_id, class_id)
  select et.event_id, v_to.id from public.event_targets et join public.events e on e.id = et.event_id
  where et.class_id = v_from.id and e.target_scope = 'classes' on conflict do nothing;
  insert into public.product_targets (product_id, class_id) select pt.product_id, v_to.id from public.product_targets pt where pt.class_id = v_from.id on conflict do nothing;
  delete from public.product_targets where class_id = v_from.id;
  delete from public.event_targets where class_id = v_from.id;
  update public.classes set capacity = v_to.capacity + v_from.capacity where id = v_to.id and v_from.capacity > 0;
  delete from public.classes where id = v_from.id;
  return jsonb_build_object('children', v_children, 'items', v_items);
end;
$$;

-- 1-9. 学校・園ごとの、登録しているお子さまの数（年度の切り替え・学校の一覧）
create or replace function public.school_year_counts(p_fiscal_year integer)
returns table (school_id uuid, classes bigint, children bigint)
language sql
stable
set search_path = ''
as $$
  select s.id,
    (select count(*) from public.classes c where c.school_id = s.id and c.fiscal_year = p_fiscal_year),
    (select count(distinct mc.child_id) from public.member_children mc
       join public.child_enrollments ce on ce.child_id = mc.child_id and ce.fiscal_year = mc.fiscal_year
       join public.classes c on c.id = ce.class_id
     where c.school_id = s.id and mc.fiscal_year = p_fiscal_year and mc.revoked_at is null)
  from public.schools s;
$$;

-- ---------------------------------------------------------------------
-- 2. 今日やること：行事ごとに、これから制作・納品・発送する枚数を数える
-- ---------------------------------------------------------------------
create or replace function public.admin_work_queue()
returns table (event_id uuid, event_name text, school_name text, kind text, quantity bigint, orders bigint)
language sql
stable
set search_path = ''
as $$
  select e.id, e.name, s.name,
    case
      when oi.fulfillment_status = 'accepted' and o.is_late then 'late_production'
      when oi.fulfillment_status = 'accepted' then 'production'
      when o.delivery_method = 'mail' then 'shipping'
      else 'sorting'
    end as kind,
    sum(oi.quantity), count(distinct o.id)
  from public.order_items oi
  join public.orders o on o.id = oi.order_id
  join public.events e on e.id = o.event_id
  join public.schools s on s.id = e.school_id
  where oi.canceled_at is null
    and oi.fulfillment_status in ('accepted', 'in_production')
    and o.payment_status in ('paid', 'partially_refunded')
    and (oi.fulfillment_status = 'in_production' or o.is_late or e.production_fixed_at is not null)
  group by 1, 2, 3, 4
  order by 3, 2;
$$;

-- 同じお子さまに同じ商品が、別々の注文で2枚以上（家族が知らずに重ねて注文したかもしれない）。まだ届けていないものだけ
create or replace function public.admin_duplicate_orders()
returns table (event_id uuid, event_name text, child_name text, product_name text, order_nos text[])
language sql
stable
set search_path = ''
as $$
  select e.id, e.name, ch.full_name, min(oi.product_name_snapshot), array_agg(distinct o.order_no order by o.order_no)
  from public.order_items oi
  join public.orders o on o.id = oi.order_id
  join public.events e on e.id = o.event_id
  join public.children ch on ch.id = oi.child_id
  where oi.canceled_at is null and o.payment_status in ('pending', 'paid', 'partially_refunded')
    and coalesce(oi.fulfillment_status, 'accepted') = 'accepted'
    and o.created_at > now() - interval '60 days'
  group by e.id, e.name, ch.id, ch.full_name, oi.product_id
  having count(distinct o.id) > 1
  order by max(o.created_at) desc
  limit 20;
$$;

-- ---------------------------------------------------------------------
-- 3. 問い合わせ
-- ---------------------------------------------------------------------
create table public.inquiries (
  id uuid primary key default gen_random_uuid(),
  -- form：サイトの問い合わせ / mail：メール連携 / manual：管理者が貼り付けた・電話のメモ
  source text not null check (source in ('form', 'mail', 'manual')),
  dedupe_key text unique,
  from_name text not null default '',
  from_email text not null default '',
  subject text not null default '',
  body text not null,
  member_id uuid references public.members (id),
  order_id uuid references public.orders (id) on delete set null,
  status text not null default 'open' check (status in ('open', 'replied', 'closed')),
  category text not null default 'other',
  -- 調べたこと・気をつける点（画面に出す文）と、下書き
  findings jsonb not null default '[]',
  draft_subject text not null default '',
  draft_body text not null default '',
  -- rules：決まった形で作った下書き / ai：AI が書いた下書き
  drafted_by text not null default 'rules' check (drafted_by in ('rules', 'ai')),
  checked_at timestamptz,
  received_at timestamptz not null default now(),
  replied_at timestamptz,
  replied_by uuid,
  reply_body text,
  -- 終わってから1年たった問い合わせは、内容を消す（個人情報を持ち続けない）
  purged_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index inquiries_status_idx on public.inquiries (status, received_at desc);
create index inquiries_member_idx on public.inquiries (member_id);
alter table public.inquiries enable row level security;
create trigger inquiries_set_updated_at before update on public.inquiries for each row execute function public.set_updated_at();

-- 返信先（問い合わせのメールに「返信」したら、お客様に届くようにする）
alter table public.email_messages add column reply_to text;

insert into public.email_templates (key, subject, body, is_marketing, default_subject, default_body) values
('inquiry_reply', '{{subject}}', '{{message}}', false, '{{subject}}', '{{message}}'),
('staff_digest', '【管理画面】{{date}} 今日やること（{{count}}件）', E'おはようございます。今日やることをまとめました。\n\n{{todo_lines}}\n\n▼ 管理画面を開く\n{{admin_url}}\n\nこのメールは、設定の「朝のまとめメール」で止められます。', false,
 '【管理画面】{{date}} 今日やること（{{count}}件）', E'おはようございます。今日やることをまとめました。\n\n{{todo_lines}}\n\n▼ 管理画面を開く\n{{admin_url}}\n\nこのメールは、設定の「朝のまとめメール」で止められます。')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------
-- 4. AI の使用の記録（貼った文・お客様の文・返ってきた文は入れない）
-- ---------------------------------------------------------------------
create table public.ai_requests (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid,
  feature text not null,
  model text not null,
  outcome text not null check (outcome in ('ok', 'timeout', 'error', 'bad_shape', 'limit')),
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  duration_ms integer not null default 0,
  created_at timestamptz not null default now()
);
create index ai_requests_created_idx on public.ai_requests (created_at);
alter table public.ai_requests enable row level security;

insert into public.settings (key, value, is_public) values
('assist', '{"ai_enabled": false, "monthly_limit": 1000}', false),
('staff_digest', '{"enabled": false, "hour": 7}', false)
on conflict (key) do nothing;

revoke all on public.inquiries, public.ai_requests from anon, authenticated;
grant all on public.inquiries, public.ai_requests to service_role;
revoke execute on function public.class_name_key(text), public.sync_event_targets(uuid), public.events_sync_targets(), public.classes_sync_targets(),
  public.find_or_create_class(uuid, integer, text, integer, text, integer),
  public.register_school_child(uuid, text, text, integer, text, text, text, uuid, text, integer, integer, interval),
  public.merge_classes(uuid, uuid), public.school_year_counts(integer), public.admin_work_queue(), public.admin_duplicate_orders() from public, anon, authenticated;
grant execute on function public.class_name_key(text), public.sync_event_targets(uuid), public.events_sync_targets(), public.classes_sync_targets(),
  public.find_or_create_class(uuid, integer, text, integer, text, integer),
  public.register_school_child(uuid, text, text, integer, text, text, text, uuid, text, integer, integer, interval),
  public.merge_classes(uuid, uuid), public.school_year_counts(integer), public.admin_work_queue(), public.admin_duplicate_orders() to service_role;

-- ---------------------------------------------------------------------
-- 作り間違えたクラスを消す。途中で止まったら、行事の対象も元のまま残る
-- ---------------------------------------------------------------------
create or replace function public.delete_unused_class(p_school_id uuid, p_class_id uuid)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_class public.classes%rowtype;
begin
  select * into v_class from public.classes where id = p_class_id and school_id = p_school_id for update;
  if not found then return jsonb_build_object('result', 'missing'); end if;
  if exists (select 1 from public.child_enrollments where class_id = p_class_id)
     or exists (select 1 from public.order_items where class_id = p_class_id)
     or exists (select 1 from public.registration_codes where class_id = p_class_id) then
    return jsonb_build_object('result', 'used');
  end if;
  if exists (select 1 from public.event_targets et join public.events e on e.id = et.event_id where et.class_id = p_class_id and e.target_scope = 'classes')
     or exists (select 1 from public.product_targets where class_id = p_class_id) then
    return jsonb_build_object('result', 'targeted');
  end if;
  delete from public.event_targets where class_id = p_class_id;
  delete from public.classes where id = p_class_id;
  return jsonb_build_object('result', 'ok', 'grade_label', v_class.grade_label, 'name', v_class.name, 'fiscal_year', v_class.fiscal_year);
end;
$$;

-- ---------------------------------------------------------------------
-- 登録の取り消しのあとの片づけ：だれもつながっておらず、注文もないお子さまは、その年度の在籍を外す。
-- 自動でできたクラスにだれもいなくなったら、クラスも消す（間違えたクラス名が、ほかの保護者の選択肢に残らないように）
-- ---------------------------------------------------------------------
create or replace function public.drop_unused_enrollment(p_child_id uuid, p_fiscal_year integer)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_class public.classes%rowtype;
begin
  select c.* into v_class from public.child_enrollments ce join public.classes c on c.id = ce.class_id
  where ce.child_id = p_child_id and ce.fiscal_year = p_fiscal_year;
  if not found then return; end if;
  perform pg_advisory_xact_lock(hashtext('register:' || v_class.school_id::text || ':' || v_class.fiscal_year::text));
  if exists (select 1 from public.member_children where child_id = p_child_id and fiscal_year = p_fiscal_year and revoked_at is null)
     or exists (select 1 from public.order_items where child_id = p_child_id and class_id = v_class.id)
     or exists (select 1 from public.registration_codes where child_id = p_child_id) then
    return;
  end if;
  delete from public.child_enrollments where child_id = p_child_id and fiscal_year = p_fiscal_year;
  if v_class.auto_created then
    perform public.delete_unused_class(v_class.school_id, v_class.id);
  end if;
end;
$$;
revoke all on function public.delete_unused_class(uuid, uuid), public.drop_unused_enrollment(uuid, integer) from public, anon, authenticated;
grant execute on function public.delete_unused_class(uuid, uuid), public.drop_unused_enrollment(uuid, integer) to service_role;

-- ---------------------------------------------------------------------
-- 間違えて作った学校・園を消す：お子さま・行事がないときだけ、使われていないコードとクラスごと消す
-- ---------------------------------------------------------------------
create or replace function public.delete_unused_school(p_school_id uuid)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_name text;
begin
  select name into v_name from public.schools where id = p_school_id for update;
  if v_name is null then return null; end if;
  if exists (select 1 from public.events where school_id = p_school_id)
     or exists (select 1 from public.child_enrollments ce join public.classes c on c.id = ce.class_id where c.school_id = p_school_id)
     or exists (select 1 from public.order_items oi join public.classes c on c.id = oi.class_id where c.school_id = p_school_id)
     or exists (select 1 from public.registration_codes rc join public.classes c on c.id = rc.class_id where c.school_id = p_school_id) then
    return null;
  end if;
  delete from public.classes where school_id = p_school_id;
  delete from public.school_codes where school_id = p_school_id;
  delete from public.schools where id = p_school_id;
  return v_name;
end;
$$;
revoke all on function public.delete_unused_school(uuid) from public, anon, authenticated;
grant execute on function public.delete_unused_school(uuid) to service_role;

-- ---------------------------------------------------------------------
-- 行事のお知らせの宛先：一度に大勢が登録した直後でも遅くならない引き方にする（返す中身は前と同じ）
-- ---------------------------------------------------------------------
create or replace function public.event_audience(p_event_id uuid, p_unordered_only boolean)
returns table (member_id uuid, email text, full_name text, child_names text[], unordered_child_names text[])
language sql
stable
set search_path = ''
as $$
  with links as (
    select mc.member_id, mc.child_id,
           not exists (
             select 1 from public.order_items oi join public.orders o on o.id = oi.order_id
             where oi.child_id = mc.child_id and oi.canceled_at is null
               and o.event_id = p_event_id and o.payment_status in ('pending', 'paid', 'partially_refunded')
           ) as unordered
    from public.events e
    join public.member_children mc on mc.fiscal_year = e.fiscal_year and mc.revoked_at is null
    where e.id = p_event_id
      and exists (
        select 1 from public.child_enrollments ce
        join public.event_targets et on et.event_id = p_event_id and et.class_id = ce.class_id
        where ce.child_id = mc.child_id and ce.fiscal_year = e.fiscal_year
        offset 0
      )
  )
  select m.id, m.email, m.full_name,
         array_agg(c.full_name order by c.full_name_kana),
         coalesce(array_agg(c.full_name order by c.full_name_kana) filter (where l.unordered), '{}')
  from links l
  join public.members m on m.id = l.member_id
  join public.children c on c.id = l.child_id
  where m.marketing_opt_in
    and m.email_status = 'ok'
    and m.withdrawn_at is null
  group by m.id, m.email, m.full_name
  having not p_unordered_only or bool_or(l.unordered)
$$;

-- ---------------------------------------------------------------------
-- 公開ページの文：クラスは「選ぶ」から「学年を選んで、クラス名を入れる」に（管理画面で書き換えた文には触れない）
-- ---------------------------------------------------------------------
update public.settings
set value = replace(value::text,
    '登録コードを入力し、お子さまのクラスを選んで、お名前とふりがなを入力します。',
    '登録コードを入力し、お子さまの学年を選んで、クラス名・お名前・ふりがなを入力します。')::jsonb
where key = 'page_guide';
update public.settings
set value = replace(value::text, '幼稚園・保育園・こども園と小学校の行事', '幼稚園・保育園・こども園・小学校・中学校などの行事')::jsonb
where key = 'page_top';

-- よくある質問：クラスやお名前を間違えたときの直し方、画面の言葉にそろえる
update public.settings
set value = replace(replace(value::text,
    'マイページの「お子さまの登録」から、お一人ずつ登録してください。',
    'マイページの「お子さま」から、お一人ずつ登録してください。'),
    '同じ学校・園の皆さんで共通のコードなので、学校・園から配られたチラシやお知らせをもう一度ご確認ください。見つからないときは、お問い合わせください。',
    '同じ学校・園の皆さんで共通のコードなので、学校・園から配られたチラシやお知らせをもう一度ご確認ください。見つからないときは、学校・園の名前とお子さまの学年・クラス・お名前を書いて、お問い合わせください。')::jsonb
where key = 'page_faq';
update public.settings
set value = value || jsonb_build_array(jsonb_build_object(
    'q', 'お子さまのクラスやお名前を間違えて登録しました。',
    'a', 'ご注文の前なら、マイページの「お子さま」で「登録を取り消す」を押してから、もう一度登録してください。ご注文があるときは、お届けに関わるので、お問い合わせください。'))
where key = 'page_faq' and jsonb_typeof(value) = 'array' and not value @> '[{"q": "お子さまのクラスやお名前を間違えて登録しました。"}]';

-- 1通も送っていないのに「送信済み」と残っていた印を消す（年度の途中で始めたときに付いていた）
delete from public.settings s
where s.key = 'new_year_mail_sent_year'
  and not exists (select 1 from public.email_messages m where m.dedupe_key like 'new_year:%');

-- ---------------------------------------------------------------------
-- 電話・申込書の注文の人には「マイページで見られます」と書かない（マイページに入れないため）
-- ---------------------------------------------------------------------
update public.email_templates set
  body = replace(replace(body,
    E'ご注文の確認と、締切までのキャンセルは、マイページからできます。\n{{order_url}}', '{{order_check}}'),
    E'ご注文の内容は、マイページでもご確認いただけます。\n{{order_url}}', '{{order_check}}'),
  default_body = replace(replace(default_body,
    E'ご注文の確認と、締切までのキャンセルは、マイページからできます。\n{{order_url}}', '{{order_check}}'),
    E'ご注文の内容は、マイページでもご確認いただけます。\n{{order_url}}', '{{order_check}}')
where key in ('order_completed', 'payment_instructions');

-- ---------------------------------------------------------------------
-- 押し間違いを戻す：現金の入金・発送済み・納品済み。
-- ふだんの更新では戻せないまま（下の関数の中だけ、その注文に限って通す）
-- ---------------------------------------------------------------------
create or replace function public.check_payment_transition()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  ok boolean;
begin
  if new.payment_status = old.payment_status then
    return new;
  end if;
  if current_setting('app.undo_order', true) = old.id::text and old.payment_status = 'paid' and new.payment_status = 'pending' then
    return new;
  end if;
  ok := case old.payment_status
    when 'draft' then new.payment_status in ('paid', 'pending')
    when 'pending' then new.payment_status in ('paid', 'canceled')
    when 'paid' then new.payment_status in ('partially_refunded', 'refunded')
    when 'partially_refunded' then new.payment_status in ('refunded')
    else false
  end;
  if not ok then
    raise exception 'payment_status % -> % is not allowed', old.payment_status, new.payment_status
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create or replace function public.check_fulfillment_transition()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  ok boolean;
begin
  if new.fulfillment_status is not distinct from old.fulfillment_status then
    return new;
  end if;
  if current_setting('app.undo_order', true) = old.order_id::text
     and ((old.fulfillment_status in ('accepted', 'provided') and new.fulfillment_status is null)
       or (old.fulfillment_status in ('shipped', 'delivered') and new.fulfillment_status = 'in_production')) then
    return new;
  end if;
  ok := case
    when old.fulfillment_status is null then new.fulfillment_status in ('accepted', 'provided')
    when old.fulfillment_status = 'accepted' then new.fulfillment_status in ('in_production', 'canceled')
    when old.fulfillment_status = 'in_production' then new.fulfillment_status in ('delivered', 'shipped', 'canceled')
    else false
  end;
  if not ok then
    raise exception 'fulfillment_status % -> % is not allowed', old.fulfillment_status, new.fulfillment_status
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

-- 戻り値：ok／not_now（いまは戻せない：制作に入った・返金がある・状態が違う）
create or replace function public.undo_order_step(p_order_id uuid, p_step text)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then return 'not_now'; end if;
  perform set_config('app.undo_order', p_order_id::text, true);
  if p_step = 'cash' then
    if v_order.payment_method <> 'cash' or v_order.payment_status <> 'paid'
       or exists (select 1 from public.refunds r where r.order_id = p_order_id)
       or exists (select 1 from public.order_items oi where oi.order_id = p_order_id and (oi.canceled_at is not null or oi.fulfillment_status not in ('accepted', 'provided'))) then
      perform set_config('app.undo_order', '', true);
      return 'not_now';
    end if;
    update public.order_items set fulfillment_status = null where order_id = p_order_id;
    update public.orders set payment_status = 'pending', paid_at = null, paid_amount = null where id = p_order_id;
  elsif p_step in ('shipped', 'delivered') then
    if not exists (select 1 from public.order_items oi where oi.order_id = p_order_id and oi.canceled_at is null and oi.fulfillment_status = p_step) then
      perform set_config('app.undo_order', '', true);
      return 'not_now';
    end if;
    update public.order_items set fulfillment_status = 'in_production' where order_id = p_order_id and canceled_at is null and fulfillment_status = p_step;
    delete from public.shipments where order_id = p_order_id and kind = 'original';
  else
    perform set_config('app.undo_order', '', true);
    return 'not_now';
  end if;
  perform set_config('app.undo_order', '', true);
  return 'ok';
end;
$$;
revoke execute on function public.undo_order_step(uuid, text) from public, anon, authenticated;
grant execute on function public.undo_order_step(uuid, text) to service_role;
