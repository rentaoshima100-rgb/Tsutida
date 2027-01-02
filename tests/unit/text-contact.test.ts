import { describe, expect, it } from "vitest";
import { normalizePhone, normalizePostalCode, normalizeTrackingNo } from "@/lib/domain/contact";
import { parseCsv } from "@/lib/domain/csv";
import { safeAdminPath } from "@/lib/domain/paths";
import { hasEmoji, printable, searchPatterns, toSjisText } from "@/lib/domain/text";
import { endOfMinute, fromJstLocalInput, toJstLocalInput } from "@/lib/domain/time";
import { firstError, z } from "@/lib/zod";

describe("電話番号と郵便番号の打ち方", () => {
  it("ふつうの打ち方は、全角・空白・長音記号・いろいろなハイフンでも通る", () => {
    for (const [input, want] of [
      ["090-1234-5678", "090-1234-5678"], ["０９０－１２３４－５６７８", "090-1234-5678"], ["０９０　１２３４　５６７８", "090 1234 5678"],
      ["０９０ー１２３４ー５６７８", "090-1234-5678"], ["090−1234−5678", "090-1234-5678"], ["09012345678", "09012345678"], ["0776-12-3456", "0776-12-3456"],
      ["(0776) 12-3456", "(0776) 12-3456"], ["+81 90-1234-5678", "+81 90-1234-5678"],
    ]) expect([input, normalizePhone(input)]).toEqual([input, want]);
  });
  it("桁が足りない・多い・数字でないものは断る", () => {
    for (const input of ["", "0776-12-345", "090-1234-567", "090-1234-56789", "あいう", "電話なしなしなしなし", "1234567890", "12-34"]) expect([input, normalizePhone(input)]).toEqual([input, null]);
  });
  it("郵便番号は、どの打ち方でも 910-0000 の形になる", () => {
    for (const input of ["910-0138", "9100138", "９１００１３８", "〒910-0138", "〒９１０ー０１３８", "910 0138", " 910−0138 "]) expect([input, normalizePostalCode(input)]).toEqual([input, "910-0138"]);
    for (const input of ["", "91001", "91001380", "あいう", "910-013a"]) expect([input, normalizePostalCode(input)]).toEqual([input, null]);
  });
});

describe("追跡番号の打ち方", () => {
  it("全角・長音記号・空白でも通り、同じ形にそろう", () => {
    for (const input of ["1234-5678-9012", "１２３４－５６７８－９０１２", "1234ー5678ー9012", "1234−5678−9012", "1234 - 5678 - 9012"]) expect([input, normalizeTrackingNo(input)]).toEqual([input, "1234-5678-9012"]);
    expect(normalizeTrackingNo("１２３４５６７８９０１２")).toBe("123456789012");
    expect(normalizeTrackingNo("1234 5678 9012")).toBe("123456789012");
    expect(normalizeTrackingNo("RR123456789JP")).toBe("RR123456789JP");
  });
  it("番号でないものは断る", () => {
    for (const input of ["", "あとで", "日本郵便", "1234567", "ABCDEFGHIJ", "1234-5678-9012-3456-7890-1234-5678", "3月9日に発送"]) expect([input, normalizeTrackingNo(input)]).toEqual([input, null]);
  });
});

describe("印刷物・CSVの文字", () => {
  it("異体字の印と絵文字だけを取り、名前の字は残す", () => {
    expect(printable("渡邉\u{E0102} 葛\u{E0100}城")).toBe("渡邉 葛城");
    expect(printable("運動会🌟（午前の部）")).toBe("運動会（午前の部）");
    for (const name of ["髙橋 﨑", "𠮷野 々", "Nguyễn Thị", "Müller", "1. かけっこ・玉入れ（約5分）", "①〜③ ♪"]) expect(printable(name)).toBe(name);
  });
  it("改行は残す（収録内容）", () => expect(printable("開会式\nかけっこ\n閉会式")).toBe("開会式\nかけっこ\n閉会式"));
  it("Shift_JIS に無い横棒・波線・𠮷を、同じ見た目の字に置き換える", async () => {
    const iconv = (await import("iconv-lite")).default;
    const text = toSjisText("福井市二の宮５丁目１８−１〜２ 𠮷田 髙橋 —");
    expect(text).toContain("吉田");
    expect(iconv.encode(text, "CP932").toString("latin1")).not.toContain("?");
  });
  it("名前の絵文字を見つける。ふつうの名前は見つけない", () => {
    expect(hasEmoji("はなこ😊")).toBe(true);
    for (const n of ["佐藤 花子", "𠮷﨑 凛々子", "Ann-Marie", "たなか １号"]) expect(hasEmoji(n)).toBe(false);
  });
});

describe("名前の検索", () => {
  const hit = (q: string, ...columns: string[]) => searchPatterns(q).some((p) => columns.some((c) => new RegExp(p, "i").test(c)));
  it("空白なし・全角の空白・カタカナ・半角カナ・全角の注文番号でも見つかる", () => {
    for (const q of ["山田 花", "山田花", "山田　花", "やまだはな", "ヤマダ", "ﾔﾏﾀﾞ", "やまだ　はな", "山田"]) expect([q, hit(q, "山田 花", "やまだ はな")]).toEqual([q, true]);
    for (const q of ["Ｔ０００００１３", "t0000013", "T0000013 "]) expect([q, hit(q, "T0000013")]).toEqual([q, true]);
  });
  it("記号だけの検索で、全件を出さない", () => { for (const q of ["%", "*", "  ", "\"", "[", "\\", "-"]) expect(searchPatterns(q)).toEqual([]); });
  it("別の人は出ない", () => {
    expect(hit("佐藤", "山田 花", "やまだ はな")).toBe(false);
    expect(hit("山田", "山本 美田")).toBe(false);
    expect(hit("保護者100", "保護者1020", "保護者2100")).toBe(false);
  });
  it("電話番号は、ハイフンの有無や全角に関係なく見つかる", () => {
    for (const q of ["09055556666", "090-5555-6666", "０９０－５５５５－６６６６", "5555-6666", "55556666"]) for (const saved of ["090-5555-6666", "09055556666", "090 5555 6666"]) expect([q, saved, hit(q, saved)]).toEqual([q, saved, true]);
  });
  it("メールの記号（. + _ -）は、その字のまま探す", () => {
    expect(hit("a.b+c_d-e@example.com", "a.b+c_d-e@example.com")).toBe(true);
    expect(hit("a.b", "axb@example.com")).toBe(false);
  });
});

describe("CSV の読み取り", () => {
  it("引用符の中のカンマ・改行・二重引用符、タブ区切り、BOM、空の行", () => {
    expect(parseCsv('\uFEFF注文番号,住所\r\nT1,"福井市1-2-3, コーポ105"\r\n\r\nT2,"1行目\n2行目 ""別館"""')).toEqual([["注文番号", "住所"], ["T1", "福井市1-2-3, コーポ105"], ["T2", '1行目\n2行目 "別館"']]);
    expect(parseCsv("T1\t1234\nT2\t5678")).toEqual([["T1", "1234"], ["T2", "5678"]]);
    expect(parseCsv("")).toEqual([]);
  });
});

describe("締切の時刻", () => {
  it("「23:59まで」の締切は 23:59:59 まで受け付け、画面の表示と保存の形は変わらない", () => {
    const end = endOfMinute(fromJstLocalInput("2026-12-31T23:59"));
    expect(end.toISOString()).toBe("2026-12-31T14:59:59.000Z");
    expect(toJstLocalInput(end.toISOString())).toBe("2026-12-31T23:59");
    expect(endOfMinute(end).getTime()).toBe(end.getTime());
  });
});

describe("入力の間違いの文", () => {
  it("英語のまま出さない", () => {
    const schema = z.object({ name: z.string().min(1).max(60), n: z.coerce.number().int().min(0).max(300), kind: z.enum(["a", "b"]), mail: z.string().email(), id: z.string().uuid() });
    const ok = { name: "あ", n: 1, kind: "a", mail: "a@example.com", id: crypto.randomUUID() };
    for (const bad of [{ name: "" }, { name: "あ".repeat(61) }, { n: 999 }, { n: -1 }, { n: "abc" }, { n: 1.5 }, { kind: "x" }, { mail: "x" }, { id: "x" }, { name: undefined }]) {
      const r = schema.safeParse({ ...ok, ...bad });
      expect(r.success).toBe(false);
      if (!r.success) expect([JSON.stringify(bad), /[a-z]{4,}/i.test(firstError(r.error, { name: "名前", n: "人数", kind: "種別", mail: "メール", id: "番号" }))]).toEqual([JSON.stringify(bad), false]);
    }
  });
});

describe("ログインのあとの戻り先", () => {
  it("管理画面の中だけを通す", () => {
    expect(safeAdminPath("https://example.com/admin/events/abc?tab=1")).toBe("/admin/events/abc?tab=1");
    expect(safeAdminPath("/admin")).toBe("/admin");
    for (const bad of [null, "", "/", "/administrator", "/admin/login?next=/admin", "//evil.example/admin", "/admin//evil.example", "/events", "javascript:alert(1)", "/admin/../events"]) expect(safeAdminPath(bad) ?? "", String(bad)).toMatch(/^(\/admin)?$/);
  });
});
