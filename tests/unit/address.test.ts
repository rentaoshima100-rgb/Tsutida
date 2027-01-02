import { describe, expect, it } from "vitest";
import { addressProblem } from "@/lib/domain/contact";

// よそのAIのテスト（2026-12-31）：住所が「😀」だけでも、注文と支払いまで進めた
describe("届けられない住所", () => {
  it.each(["", "　", "〒910-0001", "910-0001"])("空：%s", (v) => expect(addressProblem(v)?.kind).toBe("empty"));
  it.each(["😀", "福井市大願寺1-2-3 😀"])("絵文字：%s", (v) => expect(addressProblem(v)?.kind).toBe("emoji"));
  it.each(["1", "a", "abc 123", "あ", "ーーー", "大願寺1-2-3", "同じ", "町田1-2"])("市区町村がない：%s", (v) => expect(addressProblem(v)?.kind).toBe("city"));
  it.each(["福井市", "福井県福井市", "三重県四日市市", "福井県坂井市丸岡町", "新潟県十日町市"])("番地がない：%s", (v) => expect(addressProblem(v)?.kind).toBe("number"));
  it.each([
    "福井市大願寺1-2-3", "福井県福井市大願寺１丁目２－３ コーポ大願寺105", "福井県福井市大願寺一丁目二番三号", "〒910-0001 福井市大願寺1ー2ー3",
    "福井県吉田郡永平寺町志比5-15", "福井県大野市上庄 番地なし", "石川県羽咋郡宝達志水町無番地", "東京都千代田区丸の内1-1", "北海道札幌市中央区北1条西2丁目", "京都府京都市中京区〇〇町751 シュデン201",
    "ふくい市ちゅうおう1の2の3", "福井市二の宮5丁目18-1 <b>ハイツ</b> 2F", "4-101-2 Higashi-Morita, Fukui-shi, Fukui", "Fukui City Daiganji 1-2-3",
  ])("届く住所は止めない：%s", (v) => expect(addressProblem(v)).toBeNull());
});
