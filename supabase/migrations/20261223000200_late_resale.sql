-- =====================================================================
-- 締切後の自動再販売（2026年11月17日の要望）
-- ・商品ごとに「再販売する／販売しない（見られなくする）」を選べる。初期値は「再販売する」
-- ・締切後の価格は、通常の価格に決まった額（初期値1,000円）を足したものを最初から入れる
-- =====================================================================

alter table public.products add column late_sale boolean not null default true;

-- 締切後の価格が空の商品は、通常の価格のまま売れてしまうので、足した額を入れておく
update public.products set late_price = price + 1000 where late_price is null and kind = 'disc';

insert into public.settings (key, value, is_public) values
  ('late_price_add', '1000'::jsonb, false)
on conflict (key) do nothing;

-- 「商品と価格」のページの締切後の価格（初期の文のままのところだけを変える）
update public.settings
set value = replace(replace(value::text,
    '| DVD | 3,000円 | 2,500円 | 3,500円 |', '| DVD | 3,000円 | 2,500円 | 4,000円 |'),
    '| Blu-ray | 3,500円 | 3,000円 | 4,000円 |', '| Blu-ray | 3,500円 | 3,000円 | 4,500円 |')::jsonb
where key = 'page_products';
