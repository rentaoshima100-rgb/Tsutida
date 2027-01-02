import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { keyLabel } from "@/app/admin/(console)/audit/detail";
import { AUDIT_ACTION_LABEL } from "@/lib/server/audit";

const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(p) ? [p] : []; });
const source = files("src").map((f) => readFileSync(f, "utf8"));

describe("操作の記録に、英語の名前のまま出さない", () => {
  it("書き込んでいる操作には、ぜんぶ日本語の名前がある", () => {
    const used = new Set(source.flatMap((s) => [...s.matchAll(/writeAudit\(\{[\s\S]{0,400}?action: ([^,]+(?:\? "[^"]+" : "[^"]+")?),/g)].flatMap((m) => [...m[1].matchAll(/"([a-z_]+\.[a-z_]+)"/g)].map((x) => x[1]))));
    expect(used.size).toBeGreaterThan(30);
    expect([...used].filter((a) => !(a in AUDIT_ACTION_LABEL))).toEqual([]);
  });
  // 実際の記録に出てくる項目（E2E を通したあとの audit_logs から集めたもの）と、コードで書き込んでいるもの
  it.each("address after after_total alreadyDelivered amount amount_received before before_total body bulk business_info canceled capacity changed child_id children class_id classes compare contact_inbox contents copied_from corrected count deadline_at deleted_product delivery_method delivery_note email enabled event_id failed file fiscal_year from from_address from_name full_name full_name_kana grade_label grade_order grades held_on hours invoice_number item_id items jacket kind late late_delivery_note late_enabled late_price late_sale late_until length line_no mail_sender maintainer_email manual media memo method name new_code_id noMail note notify orders parts payment_status permitted phone postal_code price products queued reason recipients refund refund_id refunded remaining reopened reply_to representative reset sale_starts_at scene school_id second_price seconds shipped shipped_on shipping_fee skipped snapsnap_url sort_order sound start status step subject system_fee_percent target_grades target_scope targets title to total tracking_no url value was window year assist ai_enabled monthly_limit staff_digest digest_on hour".split(" "))("%s", (key) => {
    expect(keyLabel(key)).toMatch(/[ぁ-んァ-ヶ一-龠]/);
  });
});
