-- =====================================================================
-- 登録コードを、学校・園ごと・年度ごとに全員共通の1つにする（⑧⑨。2026年12月23日）
-- ・コードは8文字。保護者は、コードのあとにお子さまのクラスと名前を入力する
-- ・これまでの1人1枚のコード（12文字。registration_codes）も、配ったものはそのまま使える
-- =====================================================================

create table public.school_codes (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools (id),
  fiscal_year integer not null check (fiscal_year between 2000 and 2100),
  -- Crockford Base32 の8文字（0〜9と、I・L・O・U を除く英大文字）。ハイフンなしで持つ
  code text not null unique check (code ~ '^[0-9A-HJKMNP-TV-Z]{8}$'),
  status text not null default 'active' check (status in ('active', 'revoked')),
  issued_at timestamptz not null default now(),
  revoked_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status = 'revoked') = (revoked_at is not null))
);
-- 使えるコードは、学校・園と年度ごとに1つだけ
create unique index school_codes_active_uniq on public.school_codes (school_id, fiscal_year) where status = 'active';

alter table public.school_codes enable row level security;
create trigger school_codes_set_updated_at
  before update on public.school_codes
  for each row execute function public.set_updated_at();

-- どの共通コードでつながったか
alter table public.member_children add column school_code_id uuid references public.school_codes (id);

-- ---------------------------------------------------------------------
-- コードの発行・変更：いまのコードを使えなくして、新しいコードにする
-- ---------------------------------------------------------------------
create or replace function public.replace_school_code(p_school_id uuid, p_fiscal_year integer, p_new_code text, p_staff_id uuid)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('school_code:' || p_school_id::text || ':' || p_fiscal_year::text));
  update public.school_codes
  set status = 'revoked', revoked_at = now()
  where school_id = p_school_id and fiscal_year = p_fiscal_year and status = 'active';
  insert into public.school_codes (school_id, fiscal_year, code, created_by)
  values (p_school_id, p_fiscal_year, p_new_code, p_staff_id)
  returning id into v_id;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------
-- コードの確認（総当たり対策つき）。戻り値の result：ok / locked / invalid / revoked / member_not_found
-- 携帯電話の回線では多くの人が同じIPになるので、IPごとの上限は会員ごとの10倍にする
-- ---------------------------------------------------------------------
create or replace function public.check_school_code(
  p_member_id uuid,
  p_code text,
  p_ip_hash text,
  p_max_failures integer default 5,
  p_window interval default interval '15 minutes'
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_code public.school_codes%rowtype;
  v_by_member integer;
  v_by_ip integer;
begin
  if not exists (select 1 from public.members m where m.id = p_member_id and m.withdrawn_at is null) then
    return jsonb_build_object('result', 'member_not_found');
  end if;
  select count(*) filter (where a.member_id = p_member_id),
         count(*) filter (where p_ip_hash is not null and a.ip_hash = p_ip_hash)
    into v_by_member, v_by_ip
  from public.code_attempts a
  where a.succeeded = false
    and a.created_at > now() - p_window
    and (a.member_id = p_member_id or a.ip_hash = p_ip_hash);
  if v_by_member >= p_max_failures or v_by_ip >= p_max_failures * 10 then
    return jsonb_build_object('result', 'locked');
  end if;

  select * into v_code from public.school_codes where code = p_code;
  if not found or v_code.status = 'revoked' then
    insert into public.code_attempts (member_id, ip_hash, succeeded) values (p_member_id, p_ip_hash, false);
    return jsonb_build_object('result', case when v_code.id is null then 'invalid' else 'revoked' end);
  end if;
  return jsonb_build_object(
    'result', 'ok', 'school_code_id', v_code.id, 'school_id', v_code.school_id, 'fiscal_year', v_code.fiscal_year
  );
end;
$$;

-- ---------------------------------------------------------------------
-- 共通コードでのお子さまの登録
-- ・同じクラスに同じふりがなのお子さまがいれば、同じお子さまとしてつなぐ（ご家族それぞれの登録・代理注文）
-- ・p_target_child_id：すでに登録しているお子さまの、新しい年度の登録
-- 戻り値の result：linked / already_linked / limit_reached / class_required / needs_name / other_class /
--                  child_not_linked と、check_school_code の ok 以外
-- ---------------------------------------------------------------------
create or replace function public.register_school_code(
  p_member_id uuid,
  p_code text,
  p_class_id uuid,
  p_full_name text,
  p_full_name_kana text,
  p_target_child_id uuid,
  p_ip_hash text,
  p_max_accounts integer,
  p_max_failures integer default 5,
  p_window interval default interval '15 minutes'
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_check jsonb;
  v_class public.classes%rowtype;
  v_full_name text := btrim(coalesce(p_full_name, ''));
  v_kana text := btrim(coalesce(p_full_name_kana, ''));
  v_key text;
  v_child_id uuid;
  v_candidates uuid[];
  v_enrolled record;
  v_count integer;
  v_notify uuid[];
  v_created_child boolean := false;
begin
  v_check := public.check_school_code(p_member_id, p_code, p_ip_hash, p_max_failures, p_window);
  if v_check ->> 'result' <> 'ok' then
    return v_check;
  end if;

  select * into v_class from public.classes
  where id = p_class_id
    and school_id = (v_check ->> 'school_id')::uuid
    and fiscal_year = (v_check ->> 'fiscal_year')::integer;
  if not found then
    return jsonb_build_object('result', 'class_required');
  end if;

  -- 同じお子さまを2件作らないよう、同じ学校・園の登録は順に処理する
  perform pg_advisory_xact_lock(hashtext('register:' || v_class.school_id::text || ':' || v_class.fiscal_year::text));

  if p_target_child_id is not null then
    if not exists (
      select 1 from public.member_children mc
      where mc.member_id = p_member_id and mc.child_id = p_target_child_id and mc.revoked_at is null
    ) then
      return jsonb_build_object('result', 'child_not_linked');
    end if;
    select c.full_name, c.full_name_kana into v_full_name, v_kana from public.children c where c.id = p_target_child_id;
  end if;
  v_key := public.kana_name_key(v_kana);
  if v_full_name = '' or v_key = '' then
    return jsonb_build_object('result', 'needs_name');
  end if;

  -- (1) この会員が、同じ学校・園の別のクラスで、同じお子さまを登録している（クラスの選び間違い）
  select c.grade_label || ' ' || c.name as label, ce.child_id into v_enrolled
  from public.member_children mc
  join public.child_enrollments ce on ce.child_id = mc.child_id and ce.fiscal_year = mc.fiscal_year
  join public.classes c on c.id = ce.class_id
  join public.children ch on ch.id = ce.child_id
  where mc.member_id = p_member_id
    and mc.revoked_at is null
    and mc.fiscal_year = v_class.fiscal_year
    and c.school_id = v_class.school_id
    and c.id <> v_class.id
    and ch.name_key = v_key
  limit 1;
  if found then
    return jsonb_build_object('result', 'other_class', 'child_id', v_enrolled.child_id, 'class_label', v_enrolled.label);
  end if;

  -- (2) 同じクラスに、同じふりがなのお子さまがいる
  select ce.child_id into v_child_id
  from public.child_enrollments ce
  join public.children ch on ch.id = ce.child_id
  where ce.class_id = v_class.id and ce.fiscal_year = v_class.fiscal_year and ch.name_key = v_key
  order by ce.created_at
  limit 1;

  -- (3) 選んだお子さまの、この年度の在籍がまだない（別の学校・園の在籍があれば、別のお子さまとして作る）
  if v_child_id is null and p_target_child_id is not null and not exists (
    select 1 from public.child_enrollments ce
    where ce.child_id = p_target_child_id and ce.fiscal_year = v_class.fiscal_year
  ) then
    v_child_id := p_target_child_id;
  end if;

  -- (4) 同じ学校・園の前年度に、同じふりがなのお子さまが1人だけいて、今年度の在籍がまだない
  if v_child_id is null then
    select array_agg(distinct ce.child_id) into v_candidates
    from public.child_enrollments ce
    join public.classes c on c.id = ce.class_id
    join public.children ch on ch.id = ce.child_id
    where c.school_id = v_class.school_id
      and ce.fiscal_year = v_class.fiscal_year - 1
      and ch.name_key = v_key
      and not exists (
        select 1 from public.child_enrollments ce2
        where ce2.child_id = ce.child_id and ce2.fiscal_year = v_class.fiscal_year
      );
    if coalesce(array_length(v_candidates, 1), 0) = 1 then
      v_child_id := v_candidates[1];
    else
      insert into public.children (full_name, full_name_kana) values (v_full_name, v_kana)
      returning id into v_child_id;
      v_created_child := true;
    end if;
  end if;

  insert into public.child_enrollments (child_id, fiscal_year, class_id)
  values (v_child_id, v_class.fiscal_year, v_class.id)
  on conflict (child_id, fiscal_year) do nothing;

  if exists (
    select 1 from public.member_children mc
    where mc.member_id = p_member_id and mc.child_id = v_child_id
      and mc.fiscal_year = v_class.fiscal_year and mc.revoked_at is null
  ) then
    return jsonb_build_object('result', 'already_linked', 'child_id', v_child_id, 'fiscal_year', v_class.fiscal_year);
  end if;

  select count(*), coalesce(array_agg(mc.member_id), '{}') into v_count, v_notify
  from public.member_children mc
  where mc.child_id = v_child_id and mc.fiscal_year = v_class.fiscal_year and mc.revoked_at is null;
  if v_count >= p_max_accounts then
    return jsonb_build_object('result', 'limit_reached', 'child_id', v_child_id);
  end if;

  insert into public.member_children (member_id, child_id, fiscal_year, school_code_id)
  values (p_member_id, v_child_id, v_class.fiscal_year, (v_check ->> 'school_code_id')::uuid);
  insert into public.code_attempts (member_id, ip_hash, succeeded) values (p_member_id, p_ip_hash, true);

  return jsonb_build_object(
    'result', 'linked',
    'child_id', v_child_id,
    'fiscal_year', v_class.fiscal_year,
    'class_id', v_class.id,
    'created_child', v_created_child,
    'notify_member_ids', to_jsonb(v_notify)
  );
end;
$$;

-- ---------------------------------------------------------------------
-- お子さまの登録の直し（管理画面）：名前・ふりがな・クラス。
-- クラスを変えたら、まだ納品・発送していない注文のクラスも合わせる（仕分け・ラベルに使うため）
-- ---------------------------------------------------------------------
create or replace function public.correct_child(
  p_child_id uuid,
  p_fiscal_year integer,
  p_class_id uuid,
  p_full_name text,
  p_full_name_kana text
)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_old public.classes%rowtype;
  v_new public.classes%rowtype;
  v_items integer := 0;
begin
  select c.* into v_old
  from public.child_enrollments ce join public.classes c on c.id = ce.class_id
  where ce.child_id = p_child_id and ce.fiscal_year = p_fiscal_year
  for update of ce;
  if not found then
    raise exception 'enrollment not found' using errcode = 'P0001';
  end if;
  select * into v_new from public.classes where id = p_class_id;
  if not found or v_new.school_id <> v_old.school_id or v_new.fiscal_year <> p_fiscal_year then
    raise exception 'class is not in the same school and year' using errcode = 'P0001';
  end if;

  update public.children set full_name = btrim(p_full_name), full_name_kana = btrim(p_full_name_kana)
  where id = p_child_id;

  if v_new.id <> v_old.id then
    update public.child_enrollments set class_id = v_new.id
    where child_id = p_child_id and fiscal_year = p_fiscal_year;
    update public.order_items oi
    set class_id = v_new.id, grade_label_snapshot = v_new.grade_label, class_name_snapshot = v_new.name
    from public.orders o
    join public.events e on e.id = o.event_id
    where o.id = oi.order_id
      and oi.child_id = p_child_id
      and oi.class_id = v_old.id
      and e.fiscal_year = p_fiscal_year
      and oi.canceled_at is null
      and coalesce(oi.fulfillment_status, 'accepted') in ('accepted', 'in_production');
    get diagnostics v_items = row_count;
  end if;
  return v_items;
end;
$$;

-- ---------------------------------------------------------------------
-- 公開ページとメールの文（管理画面で書き換えた文には触れない。初期の文のところだけを変える）
-- ---------------------------------------------------------------------
update public.settings
set value = replace(replace(replace(value::text,
    '学校・園から、お子さま1人に1枚の「登録コード」のカードが配られます。',
    '学校・園から配られるチラシやカードに、8文字の「登録コード」が書いてあります。学校・園ごと、年度ごとに1つで、皆さん共通のコードです。'),
    '**会員登録**　カードのQRコードを読み取り', '**会員登録**　チラシやカードのQRコードを読み取り'),
    'お子さまのお名前（ふりがな）を入力します。ご家族が先に登録している場合は、同じ登録コードとお子さまのふりがなを入力すると、同じお子さまにつながります。',
    '登録コードを入力し、お子さまのクラスを選んで、お名前とふりがなを入力します。ご家族がそれぞれ登録するときも、同じクラスとふりがなを入力すると、同じお子さまにつながります。')::jsonb
where key = 'page_guide';

update public.settings
set value = replace(replace(replace(replace(value::text,
    '学校・園から、お子さま1人に1枚お配りするカードに書かれたコードです。行事の映像にはお子さまが写っているため、このコードをお持ちのご家庭だけが、',
    '学校・園から配られるチラシやカードに書かれた、8文字のコードです。学校・園ごと、年度ごとに1つで、皆さん共通です。行事の映像にはお子さまが写っているため、このコードをお持ちのご家庭だけが、'),
    'お問い合わせから、学校・園の名前とお子さまの学年・クラスをお知らせください。新しいコードを発行します。すでに登録が済んでいるアカウントは、そのままお使いいただけます。',
    '同じ学校・園の皆さんで共通のコードなので、学校・園から配られたチラシやお知らせをもう一度ご確認ください。見つからないときは、お問い合わせください。すでに登録が済んでいるアカウントは、コードがなくてもそのままお使いいただけます。'),
    'はい。同じ登録コードと、お子さまのふりがなを入力すると、ご家族のアカウントも同じお子さまにつながります',
    'はい。同じ登録コードを入力し、同じクラスとお子さまのふりがなを入れると、ご家族のアカウントも同じお子さまにつながります'),
    'お子さまごとに登録コードをお配りしています。マイページの「お子さまの登録」から、人数分のコードを入力してください。1回のご注文で、お子さまごとに分けて注文できます。',
    'マイページの「お子さまの登録」から、お一人ずつ登録してください。同じ学校・園なら、登録コードは同じものです。同じ行事なら、1回のご注文で、お子さまごとに分けて注文できます。')::jsonb
where key = 'page_faq';

update public.settings
set value = replace(value::text,
    '登録コードは、ご家族以外の方に渡さないでください。',
    '登録コードは、その学校・園に在籍するお子さまのご家族以外の方に教えないでください。')::jsonb
where key = 'legal_terms';

update public.email_templates
set body = replace(body, 'カードがお手元に届きましたら、', '登録コードの書かれたチラシやカードがお手元に届きましたら、')
where key = 'new_year_code';

-- 関数の実行権限をそろえ直す（0900 と同じ内容） --------------------------
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on all functions in schema public to service_role;

grant execute on function
  public.can_view_event(uuid),
  public.has_order_for_event(uuid),
  public.can_read_event(uuid),
  public.is_my_child(uuid),
  public.is_my_child_year(uuid, integer),
  public.is_my_class(uuid),
  public.is_my_school(uuid),
  public.is_my_order(uuid),
  public.kana_name_key(text),
  public.jst_date(timestamptz),
  public.jst_end_of_day(date)
to authenticated;
