-- =====================================================================
-- 2026-12-26 の点検（件数を増やした試験と、保護者・土田さんの役での操作）で見つかったことの直し
-- =====================================================================

-- 1. 支払い待ちの銀行振込は1会員1件まで。create_order の確認だけだと、2つの画面で同時に注文したときにすり抜けるので、DB でも止める
create unique index orders_one_pending_bank_transfer_idx
  on public.orders (member_id)
  where payment_method = 'bank_transfer' and payment_status = 'pending' and member_id is not null;

-- 1b. 同じ確認画面からの確定は1回だけ。電波が悪くて読み込み直し、もう一度押したときなどに、払込票が2枚出ないようにする
alter table public.orders add column request_key uuid;
create unique index orders_request_key_idx on public.orders (request_key) where request_key is not null;

-- 2. 新しい年度の登録：前の年度に同じふりがなの別のお子さまがいても、1人にまとめない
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

  -- (4) 同じ学校・園の前年度に、同じ名前・同じふりがなのお子さまが1人だけいて、今年度の在籍がまだない
  if v_child_id is null then
    select array_agg(distinct ce.child_id) into v_candidates
    from public.child_enrollments ce
    join public.classes c on c.id = ce.class_id
    join public.children ch on ch.id = ce.child_id
    where c.school_id = v_class.school_id
      and ce.fiscal_year = v_class.fiscal_year - 1
      and ch.name_key = v_key
      -- ふりがなが同じでも、漢字の名前が違えば別のお子さま（よその家庭のお子さまの名前を見せない）
      and public.school_name_key(ch.full_name) = public.school_name_key(v_full_name)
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

-- 3. 社内用の欄を、会員の権限では読めないようにする（画面では使っていない。直接 DB に聞かれたときの備え）
revoke select on public.orders, public.schools, public.refunds, public.order_items from authenticated;
grant select (id, order_id, line_no, product_id, child_id, class_id, grade_label_snapshot, class_name_snapshot, product_name_snapshot, media_snapshot, quantity,
  price_snapshot, second_price_snapshot, late_price_snapshot, amount, fulfillment_status, canceled_at, canceled_amount, created_at, updated_at) on public.order_items to authenticated;
grant select (id, order_no, event_id, member_id, channel, is_late, delivery_method, ship_name, ship_postal_code, ship_address, ship_phone,
  payment_method, payment_status, subtotal, shipping_fee, system_fee_percent, system_fee, total, paid_amount, amount_received,
  payment_due_at, paid_at, canceled_at, payment_details, created_at, updated_at) on public.orders to authenticated;
grant select (id, name, kind, system_fee_percent) on public.schools to authenticated;
grant select (id, order_id, amount, item_ids, method, status, created_at, updated_at) on public.refunds to authenticated;

-- 4. メールの文面
-- ・「明日です」「あと3日です」の決め打ちをやめて、送る日に合わせた言葉にする（定期処理が遅れて当日に送ったときに、1日勘違いさせない）
-- ・締切後の注文では「締切までのキャンセル」ではなく「制作に入るまでのキャンセル」にする
update public.email_templates set
  subject = replace(subject, '締切は明日です', '締切は{{deadline_when}}です'),
  body = replace(replace(body, '締切は、明日です。', '締切は、{{deadline_when}}です。'), '締切まで、あと3日です。', '締切まで、{{deadline_when}}です。')
where key in ('deadline_d1', 'deadline_d3');
update public.email_templates set subject = replace(subject, '期限は明日です', '期限は{{due_when}}です') where key = 'payment_due_reminder';
update public.email_templates set body = replace(body, '締切までのキャンセルは', '{{cancel_until}}のキャンセルは') where key = 'order_completed';

-- はじめの文面。差し込みを消して保存しても、あとから書き戻せるように、また「はじめの文面に戻す」のために残す
alter table public.email_templates add column default_subject text, add column default_body text;
update public.email_templates set default_subject = subject, default_body = body;

-- 5. 確認番号を入れる前の会員登録を探す（書き直したときに、最後に入れた内容で登録し直すため。サーバーの処理からだけ呼べる）
create or replace function public.pending_signup(p_email text)
returns table (user_id uuid, code_sent_at timestamptz, signup_id text)
language sql
stable
security definer
set search_path = ''
as $$
  select u.id, u.confirmation_sent_at, u.raw_user_meta_data ->> 'signup_id'
  from auth.users u
  where u.email = lower(p_email) and u.email_confirmed_at is null and u.raw_user_meta_data ->> 'signup_kind' = 'member'
    and not exists (select 1 from public.members m where m.id = u.id)
  limit 1;
$$;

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
