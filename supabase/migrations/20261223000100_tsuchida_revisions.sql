-- =====================================================================
-- ツチダ映像の修正依頼（2026年12月22日・23日）
-- ①商品の種類の表示 ②システム利用料 ④⑦学校の種別 ⑥学校の重複登録 ⑩締切後の注文
-- 新しいアプリより先に入れること（古いアプリの注文の作成は、このあとも動く）
-- =====================================================================

-- ④⑦ 学校の種別に「中学校」「一般」を足す ------------------------------
alter table public.schools drop constraint schools_kind_check;
alter table public.schools add constraint schools_kind_check
  check (kind in ('preschool', 'elementary', 'junior_high', 'general'));

-- ② システム利用料 ------------------------------------------------------
-- 学校ごとの料率（%。小数第1位まで）。商品代金の合計にかけ、1円未満は切り捨てる。送料にはかけない
alter table public.schools add column system_fee_percent numeric(3, 1) not null default 5.0
  check (system_fee_percent between 0 and 20);

-- 注文のときの料率と額を残す（あとで学校の料率を変えても、取り消しの返金は注文時の料率で計算する）
alter table public.orders add column system_fee_percent numeric(3, 1) not null default 0
  check (system_fee_percent between 0 and 20);
alter table public.orders add column system_fee integer not null default 0 check (system_fee >= 0);

do $$
declare
  v_name text;
begin
  select conname into strict v_name
  from pg_constraint
  where conrelid = 'public.orders'::regclass and contype = 'c'
    and pg_get_constraintdef(oid) like '%total = (subtotal + shipping_fee)%';
  execute format('alter table public.orders drop constraint %I', v_name);
end;
$$;
alter table public.orders add constraint orders_total_sum_check
  check (total = subtotal + shipping_fee + system_fee);

-- ① 注文のときの商品の種類（DVD・Blu-ray）を明細に残す --------------------
alter table public.order_items add column media_snapshot text
  check (media_snapshot in ('dvd', 'bluray', 'photo_data'));
update public.order_items oi set media_snapshot = p.media from public.products p where p.id = oi.product_id;
alter table public.order_items alter column media_snapshot set not null;

-- ⑥ 同じ名前の学校を登録できないようにする --------------------------------
-- 全角・半角、大文字・小文字、空白の違いは同じ名前とみなす。
-- すでに重なって登録されている学校があるため、一意の索引ではなく、登録と名前の変更のときに確かめる
create or replace function public.school_name_key(p_name text)
returns text
language sql
immutable
set search_path = ''
as $$
  select lower(regexp_replace(normalize(p_name, NFKC), '\s', '', 'g'))
$$;

create or replace function public.reject_duplicate_school()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and public.school_name_key(new.name) = public.school_name_key(old.name) then
    return new;
  end if;
  -- 同時の登録を順に処理する
  perform pg_advisory_xact_lock(hashtext('schools.name'));
  if exists (
    select 1 from public.schools s
    where s.id <> new.id and public.school_name_key(s.name) = public.school_name_key(new.name)
  ) then
    raise exception 'school name already exists' using errcode = '23505';
  end if;
  return new;
end;
$$;

create trigger schools_reject_duplicate
  before insert or update of name on public.schools
  for each row execute function public.reject_duplicate_school();

-- 注文の作成（システム利用料と商品の種類を足した） ------------------------
create or replace function public.create_order(p_order jsonb, p_items jsonb)
returns table (order_id uuid, order_no text)
language plpgsql
set search_path = ''
as $$
declare
  v_id uuid;
  v_no text;
  v_item jsonb;
  v_line integer := 0;
  v_member uuid := nullif(p_order ->> 'member_id', '')::uuid;
  v_sum integer;
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'order has no items' using errcode = 'P0001';
  end if;

  select coalesce(sum((i ->> 'amount')::integer), 0) into v_sum from jsonb_array_elements(p_items) i;
  if v_sum <> (p_order ->> 'subtotal')::integer
     or (p_order ->> 'total')::integer <> v_sum + (p_order ->> 'shipping_fee')::integer
          + coalesce((p_order ->> 'system_fee')::integer, 0) then
    raise exception 'order amounts do not add up' using errcode = 'P0001';
  end if;

  if v_member is not null then
    -- 同じ会員の同時の注文を順に処理する
    perform 1 from public.members where id = v_member for update;
    if p_order ->> 'payment_method' = 'bank_transfer' and exists (
      select 1 from public.orders o
      where o.member_id = v_member and o.payment_method = 'bank_transfer' and o.payment_status = 'pending'
    ) then
      raise exception 'pending_bank_transfer_exists' using errcode = 'P0001';
    end if;
  end if;

  insert into public.orders (
    event_id, member_id, channel, is_late, delivery_method,
    ship_name, ship_postal_code, ship_address, ship_phone,
    buyer_name, buyer_kana, buyer_phone, buyer_email,
    payment_method, payment_status, subtotal, shipping_fee, system_fee_percent, system_fee, total,
    payment_due_at, created_by, memo
  ) values (
    (p_order ->> 'event_id')::uuid,
    v_member,
    p_order ->> 'channel',
    coalesce((p_order ->> 'is_late')::boolean, false),
    p_order ->> 'delivery_method',
    p_order ->> 'ship_name',
    p_order ->> 'ship_postal_code',
    p_order ->> 'ship_address',
    p_order ->> 'ship_phone',
    p_order ->> 'buyer_name',
    p_order ->> 'buyer_kana',
    p_order ->> 'buyer_phone',
    p_order ->> 'buyer_email',
    p_order ->> 'payment_method',
    coalesce(p_order ->> 'payment_status', 'draft'),
    (p_order ->> 'subtotal')::integer,
    (p_order ->> 'shipping_fee')::integer,
    coalesce((p_order ->> 'system_fee_percent')::numeric, 0),
    coalesce((p_order ->> 'system_fee')::integer, 0),
    (p_order ->> 'total')::integer,
    nullif(p_order ->> 'payment_due_at', '')::timestamptz,
    nullif(p_order ->> 'created_by', '')::uuid,
    p_order ->> 'memo'
  )
  returning orders.id, orders.order_no into v_id, v_no;

  for v_item in select value from jsonb_array_elements(p_items) loop
    v_line := v_line + 1;
    insert into public.order_items (
      order_id, line_no, product_id, child_id, class_id,
      grade_label_snapshot, class_name_snapshot, quantity,
      product_name_snapshot, media_snapshot, price_snapshot, second_price_snapshot, late_price_snapshot, amount
    )
    select
      v_id,
      v_line,
      p.id,
      (v_item ->> 'child_id')::uuid,
      (v_item ->> 'class_id')::uuid,
      v_item ->> 'grade_label_snapshot',
      v_item ->> 'class_name_snapshot',
      (v_item ->> 'quantity')::integer,
      p.name, p.media, p.price, p.second_price, p.late_price,
      (v_item ->> 'amount')::integer
    from public.products p
    where p.id = (v_item ->> 'product_id')::uuid
      and p.event_id = (p_order ->> 'event_id')::uuid
      and p.status = 'on_sale';
    if not found then
      raise exception 'product is not on sale for this event' using errcode = 'P0001';
    end if;
  end loop;

  return query select v_id, v_no;
end;
$$;

-- 支払い済みの注文の明細の取り消し（システム利用料も計算し直す） ----------
drop function public.apply_paid_cancellation(uuid, uuid[], jsonb, integer, integer, integer, text, text, uuid);

create or replace function public.apply_paid_cancellation(
  p_order_id uuid,
  p_item_ids uuid[],
  p_lines jsonb,
  p_subtotal integer,
  p_shipping_fee integer,
  p_system_fee integer,
  p_expected_total integer,
  p_reason text,
  p_method text,
  p_actor uuid
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_new_total integer := p_subtotal + p_shipping_fee + p_system_fee;
  v_refund_amount integer;
  v_refund_id uuid;
  v_n integer;
  v_remaining integer;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found or v_order.payment_status not in ('paid', 'partially_refunded') then
    raise exception 'order is not refundable' using errcode = 'P0001';
  end if;
  if v_order.total <> p_expected_total then
    raise exception 'order changed while cancelling' using errcode = '40001';
  end if;

  select count(*) into v_n
  from public.order_items oi
  where oi.order_id = p_order_id
    and oi.id = any (p_item_ids)
    and oi.canceled_at is null
    and oi.fulfillment_status in ('accepted', 'in_production', 'provided');
  if v_n <> coalesce(array_length(p_item_ids, 1), 0) or v_n = 0 then
    raise exception 'items cannot be cancelled' using errcode = 'P0001';
  end if;

  v_refund_amount := v_order.total - v_new_total;
  if v_refund_amount <= 0 then
    raise exception 'nothing to refund' using errcode = 'P0001';
  end if;

  update public.order_items oi
  set canceled_amount = oi.amount,
      amount = 0,
      fulfillment_status = case when oi.fulfillment_status = 'provided' then 'provided' else 'canceled' end,
      canceled_at = now()
  where oi.order_id = p_order_id and oi.id = any (p_item_ids);

  update public.order_items oi
  set amount = (l ->> 'amount')::integer
  from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) l
  where oi.order_id = p_order_id and oi.id = (l ->> 'id')::uuid and oi.canceled_at is null;

  select count(*) into v_remaining
  from public.order_items where order_id = p_order_id and canceled_at is null;

  if (select coalesce(sum(amount), 0) from public.order_items where order_id = p_order_id and canceled_at is null)
     <> p_subtotal then
    raise exception 'remaining line amounts do not add up' using errcode = 'P0001';
  end if;

  update public.orders
  set subtotal = p_subtotal,
      shipping_fee = p_shipping_fee,
      system_fee = p_system_fee,
      total = v_new_total,
      payment_status = case when v_remaining = 0 then 'refunded' else 'partially_refunded' end
  where id = p_order_id;

  insert into public.refunds (order_id, amount, reason, item_ids, method, status, created_by)
  values (
    p_order_id, v_refund_amount, p_reason, p_item_ids, p_method,
    case when p_method = 'manual' then 'succeeded' else 'pending' end,
    p_actor
  )
  returning id into v_refund_id;

  return v_refund_id;
end;
$$;

-- メールの文面：送料の次にシステム利用料を足す ----------------------------
update public.email_templates
set body = replace(body, '送料：{{shipping_fee}}', E'送料：{{shipping_fee}}\nシステム利用料：{{system_fee}}')
where body like '%送料：{{shipping_fee}}%' and body not like '%{{system_fee}}%';

-- ⑩ 締切後の注文：受付期限を待たずに制作し、毎月まとめて発送する ----------
-- 管理画面で書き換えた文面には触れない（初期の文のままのところだけを変える）
update public.settings
set value = '"ご入金を確認したご注文を、毎月まとめて発送します"'::jsonb
where key = 'late_delivery_note_default' and value = '"受付期限から約2週間後に発送します"'::jsonb;

update public.events
set late_delivery_note = 'ご入金を確認したご注文を、毎月まとめて発送します'
where late_delivery_note = '受付期限から約2週間後に発送します';

update public.settings
set value = replace(replace(replace(replace(replace(value::text,
    '締切後のご注文は、受付期限から約2週間後に発送します', '締切後のご注文は、ご入金を確認したものから、毎月まとめて発送します'),
    '締切後のご注文は受付期限まで）', '締切後のご注文は制作に入るまで）'),
    '明細ごとに取り消せます', '商品ごとに取り消せます'),
    '（2枚目以降の価格と送料を含む）', '（2枚目以降の価格・送料・システム利用料を含む）'),
    '| 商品代金以外の必要料金 | 郵送の場合の送料', '| 商品代金以外の必要料金 | システム利用料（商品代金にかかる料率を、行事のページとご注文の確認画面に表示します）、郵送の場合の送料')::jsonb
where key in ('page_guide', 'page_products', 'page_faq', 'legal_tokushoho', 'legal_cancel');

update public.settings
set value = replace(value::text, '\n## ディスクの仕様', '\n## システム利用料\n\n商品代金の合計に、システム利用料（5%が目安です。学校・園によって変わることがあります）がかかります。送料にはかかりません。金額は、ご注文を確定する前の画面で確認できます。\n\n## ディスクの仕様')::jsonb
where key = 'page_products' and value::text not like '%システム利用料%';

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
