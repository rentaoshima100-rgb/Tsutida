import { describe, expect, it } from "vitest";
import { CODE_ALPHABET, formatCode, generateSchoolCode, normalizeCode, registrationUrl } from "@/lib/domain/codes";
import { isKana, nameKey, tidyKana } from "@/lib/domain/kana";
import { schoolNameKey } from "@/lib/domain/schools";
import { memberItemStatus, productLabel, type FulfillmentStatus, type PaymentStatus } from "@/lib/domain/status";

const toFull = (s: string) => s.replace(/[!-~]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0));

describe("登録コードの入力のゆれ（1,000個のコード × 8通り）", () => {
  const codes = Array.from({ length: 1000 }, () => generateSchoolCode());
  it("どの打ち方でも、同じコードになる", () => {
    for (const code of codes) {
      const variants = [
        code, code.toLowerCase(), formatCode(code), ` ${formatCode(code)} `, toFull(code), toFull(formatCode(code).toLowerCase()),
        code.split("").join(" "), code.replace(/0/g, "O").replace(/1/g, "l"),
      ];
      for (const v of variants) expect(normalizeCode(v), v).toBe(code);
    }
  });
  it("使う文字だけでできていて、1,000個で重ならない", () => {
    expect(new Set(codes).size).toBe(1000);
    for (const c of codes) expect([...c].every((x) => CODE_ALPHABET.includes(x))).toBe(true);
  });
  it.each(["", "ABC", "SAKVRA2", "SAKVRA262", "SAKVRA2!", "さくら2626あ", "SAKURA26", "        "])("受け付けない：「%s」", (v) => {
    expect(normalizeCode(v)).toBeNull();
  });
  it("QRのURLは、どのコードでも # の後ろだけにコードが入る", () => {
    for (const c of codes.slice(0, 50)) {
      const u = new URL(registrationUrl("https://example.com/", c, "00000000-0000-4000-8000-000000001001"));
      expect(u.hash).toBe(`#${c}`);
      expect(u.pathname + u.search).not.toContain(c);
    }
  });
});

describe("ふりがなの入力のゆれ", () => {
  it.each([
    ["さとう ゆい", "さとうゆい"], ["さとう　ゆい", "さとうゆい"], ["サトウ ユイ", "さとうゆい"], ["ｻﾄｳ ﾕｲ", "さとうゆい"], [" さとう  ゆい ", "さとうゆい"],
    ["ｶﾞﾝﾌﾟ ﾁｬｲ", "がんぷちゃい"], ["ヴァイオレット", "ゔぁいおれっと"], ["りょう", "りょう"], ["らいおねる　じゅにあ", "らいおねるじゅにあ"], ["おー のの", "おーのの"],
    ["か\u3099んだ", "がんだ"], // 濁点が別の文字で入る端末
  ])("「%s」→「%s」", (input, key) => {
    expect(isKana(input)).toBe(true);
    expect(nameKey(input)).toBe(key);
    expect(nameKey(tidyKana(input))).toBe(key);
  });
  it.each(["佐藤 ゆい", "Sato Yui", "さとう1", "", "　", "さとう・ゆい", "さとう(ゆい)", "さとう😀"])("ふりがなとして受け付けない：「%s」", (v) => {
    expect(isKana(v)).toBe(false);
  });
  it("何度そろえても、結果は変わらない", () => {
    for (const s of ["ｻﾄｳ　 ﾕｲ", "ヴァ ヾ", "がぎぐ げご"]) {
      expect(tidyKana(tidyKana(s))).toBe(tidyKana(s));
      expect(nameKey(nameKey(s))).toBe(nameKey(s));
    }
  });
});

describe("学校の名前と商品名", () => {
  it("書き方の違いは同じ学校、別の学校は別", () => {
    for (const v of ["みどり第2小学校", "みどり第２小学校", "みどり 第2 小学校", "みどり　第２小学校"]) expect(schoolNameKey(v)).toBe("みどり第2小学校");
    expect(schoolNameKey("みどり第一小学校")).not.toBe(schoolNameKey("みどり第二小学校"));
  });
  it.each([
    ["運動会", "dvd", "運動会（DVD）"], ["運動会 ＤＶＤ", "dvd", "運動会 ＤＶＤ"], ["運動会 ブルーレイ", "bluray", "運動会 ブルーレイ"],
    ["運動会 Blu ray", "bluray", "運動会 Blu ray"], ["運動会 DVD", "bluray", "運動会 DVD（Blu-ray）"], ["", "dvd", "（DVD）"],
  ])("「%s」（%s）→「%s」", (name, media, want) => expect(productLabel(name, media)).toBe(want));
});

describe("マイページの状態の言葉（すべての組み合わせ）", () => {
  const pays: PaymentStatus[] = ["draft", "pending", "paid", "partially_refunded", "refunded", "canceled"];
  const fulls: (FulfillmentStatus | null)[] = [null, "accepted", "in_production", "delivered", "shipped", "canceled", "provided"];
  it("空の言葉や undefined が出ない。取り消した明細に「お届けしました」と出ない", () => {
    for (const p of pays) for (const f of fulls) for (const canceledAt of [null, "2026-12-01T00:00:00Z"]) for (const due of [null, "2026-12-05T14:59:00Z"]) {
      const s = memberItemStatus({ paymentStatus: p, fulfillmentStatus: f, canceledAt, paymentDueAt: due });
      expect(s.label.length).toBeGreaterThan(1);
      expect(s.label).not.toMatch(/undefined|null|NaN/);
      if (canceledAt || p === "canceled") expect(s.tone).toBe("canceled");
    }
  });
});
