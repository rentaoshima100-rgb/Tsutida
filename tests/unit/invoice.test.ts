import { describe, expect, it } from "vitest";
import { includedTax, normalizeInvoiceNumber } from "@/lib/domain/invoice";

describe("インボイスの登録番号", () => {
  // 国税庁の法人番号の例（検査用数字の計算が同じ）
  it("T＋13桁を整え、検査用数字が合わなければ null", () => {
    expect(normalizeInvoiceNumber("T7000012050002")).toBe("T7000012050002");
    expect(normalizeInvoiceNumber("ｔ７０００-０１２０-５０００-２")).toBe("T7000012050002");
    expect(normalizeInvoiceNumber("7000012050002")).toBe("T7000012050002");
    expect(normalizeInvoiceNumber("T7000012050003")).toBeNull(); // 1文字の打ち間違い
    expect(normalizeInvoiceNumber("T700001205000")).toBeNull(); // 12桁
    expect(normalizeInvoiceNumber("登録なし")).toBeNull();
  });
  it("税込の金額に含まれる消費税額（10%、1円未満は切り捨て）", () => {
    expect(includedTax(3300)).toBe(300);
    expect(includedTax(3650)).toBe(331); // 331.8…
    expect(includedTax(0)).toBe(0);
  });
});
