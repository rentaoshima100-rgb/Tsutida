import { CalendarDays, Clock, Truck } from "lucide-react";
import { formatYen } from "@/lib/domain/pricing";
import { DELIVERY_METHOD_LABEL, MEDIA_LABEL } from "@/lib/domain/status";
import { formatDateOnly, formatJstDateTime } from "@/lib/domain/time";
import { Notice } from "@/components/site/notice";

// 行事のページ（M02）と見本の商品ページ（G04）で同じ部品を使う（5章）

export type EventViewData = {
  name: string;
  schoolName: string;
  heldOn: string | null;
  contents: string | null;
  jacketUrl: string | null;
  deadlineAt: string;
  lateUntil: string | null;
  deliveryMethod: "school" | "mail" | "either";
  deliveryNote: string | null;
  lateDeliveryNote: string | null;
  products: {
    id: string;
    name: string;
    media: "dvd" | "bluray" | "photo_data";
    price: number;
    secondPrice: number | null;
    latePrice: number | null;
    canceled: boolean;
  }[];
  childNames: string[];
  /** 締切後の受付中（郵送だけ・締切後の価格） */
  isLate: boolean;
  /** 郵送のときの送料 */
  shippingFee: number;
  /** システム利用料の料率（%） */
  systemFeePercent: number;
};

export function EventView({ data, playbackNote, notice, sample, children }: { data: EventViewData; playbackNote: string; /** いちばん上に出す案内（締切後・注文済みなど） */ notice?: React.ReactNode; /** 見本の動画（出すときだけ） */ sample?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <article className="space-y-6">
      <header className="space-y-2">
        <p className="text-sm font-bold text-muted-foreground">{data.schoolName}</p>
        <h1 className="text-2xl font-bold">{data.name}</h1>
        {data.childNames.length > 0 ? (
          <p className="text-[0.95rem]">対象のお子さま：{data.childNames.map((n, i) => <span key={i} className="inline-block">{n}さん{i < data.childNames.length - 1 ? "、" : ""}</span>)}</p>
        ) : null}
      </header>

      {notice}
      {sample}

      <div className={data.jacketUrl ? "grid gap-6 sm:grid-cols-[minmax(0,15rem)_1fr]" : ""}>
        {/* ジャケットの画像がない行事では、空の枠を出さない（大事な締切と価格が、下に押し出されるため） */}
        {data.jacketUrl ? (
          <div className="overflow-hidden rounded-xl border border-border bg-surface">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={data.jacketUrl} alt={`${data.name}のジャケット`} className="aspect-[3/4] w-full object-cover" />
          </div>
        ) : null}
        <div className="space-y-4">
          {/* 画面を拡大して見ている人（幅が320pxより狭くなる）には、項目の名前と中身を縦に並べる。文字を大きくしている人には、日付が入りきらないときだけ、次の行に送る */}
          <dl className="space-y-3 text-[0.95rem]">
            {data.heldOn ? (
              <div className="flex flex-wrap gap-x-3 gap-y-0.5 max-[20rem]:flex-col">
                <dt className="flex min-w-24 shrink-0 items-center gap-1.5 self-start font-bold sm:min-w-28"><CalendarDays className="size-4" aria-hidden />開催日</dt>
                <dd className="flex-1">{formatDateOnly(data.heldOn)}</dd>
              </div>
            ) : null}
            <div className="flex flex-wrap gap-x-3 gap-y-0.5 max-[20rem]:flex-col">
              <dt className="flex min-w-24 shrink-0 items-center gap-1.5 self-start font-bold sm:min-w-28"><Clock className="size-4" aria-hidden />締切</dt>
              <dd className="flex-1">
                {formatJstDateTime(data.deadlineAt)}
                {data.lateUntil ? (
                  <span className="block text-muted-foreground">締切後のご注文は {formatJstDateTime(data.lateUntil)} まで（郵送のみ）</span>
                ) : null}
              </dd>
            </div>
            <div className="flex flex-wrap gap-x-3 gap-y-0.5 max-[20rem]:flex-col">
              <dt className="flex min-w-24 shrink-0 items-center gap-1.5 self-start font-bold sm:min-w-28"><Truck className="size-4" aria-hidden />受け取り</dt>
              <dd className="flex-1">
                {/* 締切後は、いま注文したときの受け取り方法とお届け予定だけを出す */}
                {data.isLate ? DELIVERY_METHOD_LABEL.mail : DELIVERY_METHOD_LABEL[data.deliveryMethod]}
                {data.isLate || data.deliveryMethod !== "school" ? <span className="block">郵送の送料：{formatYen(data.shippingFee)}</span> : null}
                {(data.isLate ? data.lateDeliveryNote : data.deliveryNote) ? <span className="block text-muted-foreground">{data.isLate ? data.lateDeliveryNote : data.deliveryNote}</span> : null}
              </dd>
            </div>
          </dl>
          {data.contents ? (
            <div>
              <h2 className="font-bold">収録内容</h2>
              <p className="mt-1 whitespace-pre-line text-[0.95rem] leading-7">{data.contents}</p>
            </div>
          ) : null}
        </div>
      </div>

      <section aria-labelledby="prices" className="space-y-3">
        <h2 id="prices" className="text-lg font-bold">商品と価格（税込）</h2>
        <ul className="divide-y divide-border rounded-xl border border-border">
          {data.products.map((p) => (
            <li key={p.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3">
              <span className="font-bold">
                {p.name}
                <span className="ml-2 rounded bg-surface px-1.5 py-0.5 text-xs font-bold text-muted-foreground">{MEDIA_LABEL[p.media]}</span>
              </span>
              {p.canceled ? (
                <span className="ml-auto font-bold text-danger">販売中止</span>
              ) : data.isLate ? (
                <span className="ml-auto text-right">
                  <span className="text-lg font-bold">{formatYen(p.latePrice ?? p.price)}</span>
                  <span className="block text-sm text-muted-foreground">締切後の価格（1枚ごと）</span>
                </span>
              ) : (
                <span className="ml-auto text-right">
                  <span className="text-lg font-bold">{formatYen(p.price)}</span>
                  {p.secondPrice && p.secondPrice !== p.price ? (
                    <span className="block text-sm text-muted-foreground">2枚目から {formatYen(p.secondPrice)}</span>
                  ) : null}
                  {data.lateUntil && p.latePrice ? (
                    <span className="block text-sm text-muted-foreground">締切後のご注文 {formatYen(p.latePrice)}</span>
                  ) : null}
                </span>
              )}
            </li>
          ))}
        </ul>
        {data.systemFeePercent > 0 ? (
          <p className="text-sm text-muted-foreground">
            このほかに、システム利用料として商品代金の{data.systemFeePercent}%がかかります（1円未満は切り捨て）。金額は、ご注文を確定する前の画面に出ます。
          </p>
        ) : null}
      </section>

      {playbackNote ? <Notice tone="warning" title="再生できる機器について">{playbackNote}</Notice> : null}

      {children}
    </article>
  );
}
