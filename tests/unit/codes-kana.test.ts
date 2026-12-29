import { describe, expect, it } from "vitest";
import { CODE_ALPHABET, formatCode, generateSchoolCode, isSchoolCode, normalizeCode, registrationUrl } from "@/lib/domain/codes";
import { isKana, nameKey, tidyKana } from "@/lib/domain/kana";
import { memberItemStatus } from "@/lib/domain/status";

describe("登録コード（9.8）", () => {
  it("共通コードは8文字の Crockford Base32", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const code = generateSchoolCode();
      expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{8}$/);
      expect(normalizeCode(code)).toBe(code);
      seen.add(code);
    }
    expect(seen.size).toBe(200);
    expect(CODE_ALPHABET).toHaveLength(32);
    expect(CODE_ALPHABET).not.toMatch(/[ILOU]/);
  });
  it("乱数から決まった値を作る（ビットの使い方の確認）", () => {
    expect(generateSchoolCode(() => new Uint8Array(5))).toBe("00000000");
    expect(generateSchoolCode(() => new Uint8Array(5).fill(255))).toBe("ZZZZZZZZ");
  });
  it("入力の揺れを吸収する", () => {
    expect(normalizeCode("sakv-ra26")).toBe("SAKVRA26");
    expect(normalizeCode("ｓａｋｖ－ｒａ２６")).toBe("SAKVRA26");
    expect(normalizeCode("hikar126")).toBe("H1KAR126"); // I → 1
    expect(normalizeCode("SAKVRA2")).toBeNull(); // 7文字
    expect(normalizeCode("SAKVRA266")).toBeNull(); // 9文字
    expect(isSchoolCode("SAKVRA26")).toBe(true);
    expect(isSchoolCode("TEST0M000001")).toBe(false);
    // 以前の12文字のコードも受け付ける
    expect(normalizeCode("test-0m00-0001")).toBe("TEST0M000001");
    expect(normalizeCode("ＴＥＳＴ　０Ｍ００　０００１")).toBe("TEST0M000001");
    expect(normalizeCode("TESTOMOOOOO1")).toBe("TEST0M000001"); // O → 0
    expect(normalizeCode("TEST0M00000I")).toBe("TEST0M000001"); // I → 1
    expect(normalizeCode("TEST0M00000l")).toBe("TEST0M000001"); // l → 1
    expect(normalizeCode("TEST0M00001")).toBeNull(); // 11文字
    expect(normalizeCode("TEST0M00000U")).toBeNull(); // U は使わない
  });
  it("カードの表記とQRのURL", () => {
    expect(formatCode("SAKVRA26")).toBe("SAKV-RA26");
    expect(formatCode("TEST0M000001")).toBe("TEST-0M00-0001");
    expect(registrationUrl("https://order.t-eizou.com", "SAKVRA26", "abc")).toBe("https://order.t-eizou.com/r?openExternalBrowser=1&event=abc#SAKVRA26");
    expect(registrationUrl("https://order.t-eizou.com/", "TEST0M000001")).toBe(
      "https://order.t-eizou.com/r?openExternalBrowser=1#TEST0M000001",
    );
  });
});

describe("ふりがなの照合キー（9.9）", () => {
  it("カタカナ・半角・空白の違いを吸収する", () => {
    expect(nameKey("ヤマダ　タロウ")).toBe("やまだたろう");
    expect(nameKey("ﾔﾏﾀﾞ ﾀﾛｳ")).toBe("やまだたろう");
    expect(nameKey(" やまだ たろう ")).toBe("やまだたろう");
    expect(nameKey("ヴィヴィ")).toBe("ゔぃゔぃ");
    expect(nameKey("サクラ")).toBe(nameKey("さくら"));
  });
  it("外国の名前の「・」は、空白と同じに扱う", () => {
    expect(isKana("カルロス・ソウザ・シルバ")).toBe(true);
    expect(tidyKana("カルロス・ソウザ ・シルバ")).toBe("カルロス ソウザ シルバ");
    expect(nameKey(tidyKana("カルロス・ソウザ・シルバ"))).toBe(nameKey("かるろす そうざ しるば"));
    expect(isKana("・")).toBe(false);
  });
  it("ふりがなとして受け付ける文字", () => {
    expect(isKana("やまだ たろう")).toBe(true);
    expect(isKana("ヤマダ　タロー")).toBe(true);
    expect(isKana("山田")).toBe(false);
    expect(isKana("yamada")).toBe(false);
    expect(isKana("   ")).toBe(false);
  });
});

describe("マイページの表示（8章）", () => {
  const base = { canceledAt: null, paymentDueAt: null };
  it("状態の組み合わせ", () => {
    expect(memberItemStatus({ ...base, paymentStatus: "paid", fulfillmentStatus: "accepted" }).label).toBe(
      "ご注文を受け付けました",
    );
    expect(memberItemStatus({ ...base, paymentStatus: "paid", fulfillmentStatus: "in_production" }).label).toBe("制作中");
    expect(memberItemStatus({ ...base, paymentStatus: "paid", fulfillmentStatus: "delivered" }).label).toBe(
      "学校・園にお届けしました",
    );
    expect(
      memberItemStatus({
        ...base,
        paymentStatus: "pending",
        fulfillmentStatus: null,
        paymentDueAt: "2026-11-13T14:59:00Z",
      }).label,
    ).toBe("お支払い待ち（11月13日（金）まで）");
    expect(memberItemStatus({ ...base, paymentStatus: "canceled", fulfillmentStatus: null }).label).toBe("取り消し");
    expect(
      memberItemStatus({
        ...base,
        paymentStatus: "partially_refunded",
        fulfillmentStatus: "canceled",
        canceledAt: "2026-11-10T00:00:00Z",
      }).label,
    ).toBe("取り消し（返金済み）");
  });
});
