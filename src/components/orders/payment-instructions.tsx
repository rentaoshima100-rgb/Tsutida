import { formatYen } from "@/lib/domain/pricing";
import { formatJstDateTime } from "@/lib/domain/time";
import type { PaymentDetails } from "@/lib/server/payments/types";

// 払込票・振込先の案内（M05・M07）
export function PaymentInstructions({
  method,
  details,
  dueAt,
  amountDue,
  canSeeInMypage = true,
}: {
  method: string;
  details: PaymentDetails | null;
  dueAt: string | null;
  amountDue: number;
  /** 電話・申込書の注文は、マイページでは見られない */
  canSeeInMypage?: boolean;
}) {
  return (
    <section className="space-y-3 rounded-2xl border-2 border-ink p-5">
      <h2 className="text-lg font-bold">お支払いのご案内</h2>
      <p>
        <span className="font-bold">{dueAt ? `${formatJstDateTime(dueAt)}まで` : "期限まで"}</span>
        に、<span className="font-bold">{formatYen(amountDue)}</span>をお支払いください。期限を過ぎると、ご注文は自動で取り消されます（受付中であれば、もう一度ご注文いただけます）。
      </p>
      <p className="text-sm text-muted-foreground">{canSeeInMypage ? "この案内は、マイページの注文履歴からいつでも見られます。" : "お支払いが終わるまで、この案内をお手元に置いてください。"}</p>
      {details?.kind === "konbini" ? (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">ファミリーマート・ローソン・ミニストップ・セイコーマートで払えます（セブン-イレブンでは払えません）。払い方はお店ごとに違います。下の「払込票を開く」に、お店ごとの払い方と番号が載っています。</p>
          {details.stores.length > 0 ? (
            <ul className="divide-y divide-border rounded-xl border border-border">
              {details.stores.map((s) => (
                <li key={s.store} className="px-4 py-3">
                  <p className="font-bold">{s.store}</p>
                  {/* 番号ごとにまとまりで折り返す（「確認番号」の途中で改行させない） */}
                  <p className="flex flex-wrap gap-x-4 font-mono">
                    <span className="inline-block">お支払い番号 {s.paymentCode}</span>
                    {s.confirmationNumber ? <span className="inline-block">確認番号 {s.confirmationNumber}</span> : null}
                  </p>
                </li>
              ))}
            </ul>
          ) : null}
          {details.hostedVoucherUrl ? (
            <a href={details.hostedVoucherUrl} target="_blank" rel="noopener" className="tap font-bold text-brand underline underline-offset-4 print:hidden">
              払込票を開く（お店での払い方）
            </a>
          ) : null}
        </div>
      ) : null}
      {details?.kind === "bank_transfer" ? (
        <div className="space-y-2">
          {/* ATMやネットバンキングで同じ名前を選ぶので、ブラウザーの翻訳で変えない */}
          {details.bank ? (
            <dl className="grid grid-cols-[6rem_1fr] gap-y-1 rounded-xl bg-surface p-4">
              <dt className="font-bold">銀行</dt>
              <dd translate="no">{details.bank.bankName}</dd>
              <dt className="font-bold">支店</dt>
              <dd translate="no">{details.bank.branchName}</dd>
              <dt className="font-bold">口座</dt>
              <dd translate="no" className="font-mono">{details.bank.accountType === "toza" ? "当座" : "普通"} {details.bank.accountNumber}</dd>
              <dt className="font-bold">名義</dt>
              <dd translate="no">{details.bank.accountHolderName}</dd>
            </dl>
          ) : null}
          <p className="text-sm text-muted-foreground">この振込先は、あなた専用です。振込手数料はお客様のご負担です。</p>
          {details.hostedInstructionsUrl ? (
            <a href={details.hostedInstructionsUrl} target="_blank" rel="noopener" className="tap font-bold text-brand underline underline-offset-4 print:hidden">
              振込先の案内を開く
            </a>
          ) : null}
        </div>
      ) : null}
      {!details ? (
        <p className="text-sm text-muted-foreground">
          {method === "konbini" ? "払込票" : "振込先"}は、お送りしたメールでご確認ください。
        </p>
      ) : null}
    </section>
  );
}
