import { Fragment, isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { jsx, jsxs } from "@/lib/jsx/jsx-runtime";

/** 印の aria-hidden は、読みやすいように省いて比べる（付いていることは、下の1つの試験で確かめる） */
const raw = (e: unknown) => renderToStaticMarkup(e as ReactElement);
const html = (e: unknown) => raw(e).replaceAll('<wbr aria-hidden="true"/>', "<wbr/>");
const plain = (h: string) => h.replace(/<[^>]+>/g, "");

describe("画面の文に、折ってよい印を付ける", () => {
  it("文節のあいだに <wbr> が入り、文字は変わらない。短い言葉と英語だけの文字は、そのまま", () => {
    const t = "締切を過ぎると取り消せません。";
    expect(html(jsx("p", { children: t }))).toBe('<p><span role="text">締切を<wbr/>過ぎると<wbr/>取り消せません。</span></p>');
    expect(html(jsx("p", { children: "行事" }))).toBe("<p>行事</p>");
    expect(html(jsx("p", { children: "DVD" }))).toBe("<p>DVD</p>");
    expect(html(jsx("p", { children: "0776-00-0000" }))).toBe('<p><span role="text"><span class="whitespace-nowrap">0776-00-0000</span></span></p>');
  });
  it("分かれて書いた文字は、つなげて1つの文として分ける。並びの数は変えない（入力欄が作り直されないように）", () => {
    const input = jsx("input", { name: "a" });
    const el = jsxs("label", { children: ["合計は", 3150, "円です。", input, null] }) as ReactElement<{ children: unknown[] }>;
    expect(el.props.children).toHaveLength(5);
    expect(el.props.children[3]).toBe(input);
    expect([el.props.children[1], el.props.children[2]]).toEqual([null, null]);
    expect(plain(html(el))).toBe("合計は3150円です。");
    expect(html(el)).toContain('<span class="whitespace-nowrap">3150円です。</span>');
  });
  it("リンクや太字の前後でも、切れ目のよい所だけ折れる", () => {
    const b = jsx("b", { children: "お問い合わせ" });
    expect(html(jsxs("p", { children: ["ご不明な点は、", b, "から。"] }))).toBe('<p><span role="text">ご不明な<wbr/>点は、<wbr/></span><b>お問い合わせ</b><span>から。</span></p>');
  });
  it("要素と並んでいる文字は、短くても <span> で包む（ブラウザーの翻訳で、画面が止まらないように）。空白だけは、そのまま", () => {
    const i = jsx("i", {});
    expect(html(jsxs("button", { children: [i, "から"] }))).toBe("<button><i></i><span>から</span></button>");
    expect(html(jsxs("p", { children: [i, 3, " ", i] }))).toBe("<p><i></i><span>3 </span><i></i></p>");
    expect(html(jsxs("p", { children: [i, " ", i] }))).toBe("<p><i></i> <i></i></p>");
    expect(html(jsxs(Fragment, { children: ["から", i] }))).toBe("<span>から</span><i></i>");
    expect(html(jsx(Fragment, { children: "から" }))).toBe("<span>から</span>");
    // 部品に渡した中身（入れ子の並び）も同じ
    expect(html(jsxs("div", { children: [i, ["から", i]] }))).toBe("<div><i></i><span>から</span><i></i></div>");
  });
  it("文字だけの並び（「DVD」「2」）は、1つの文字にまとめる", () => {
    const el = jsxs("span", { children: ["DVD ", 2, null, false] }) as ReactElement<{ children: unknown }>;
    expect(el.props.children).toBe("DVD 2");
  });
  it("文が変わると、<span> の印も変わる（中の文字を書きかえずに、<span> ごと新しくする）。入力欄の場所は変わらない", () => {
    const input = jsx("input", { name: "a" });
    const at = (t: string) => (jsxs("label", { children: [t, input] }) as ReactElement<{ children: ReactElement[] }>).props.children;
    const [a, b] = [at("1枚"), at("2枚")];
    expect(a[0].key).not.toBe(b[0].key);
    expect(at("1枚")[0].key).toBe(a[0].key);
    expect([a[1], b[1]]).toEqual([input, input]);
    const one = (t: string) => (jsx("p", { children: t }) as ReactElement<{ children: ReactElement }>).props.children;
    expect(one("締切を過ぎると取り消せません。").key).not.toBe(one("締切を過ぎたので取り消せません。").key);
  });
  it("入力欄の中・選択肢・題・図の文字には付けない。Fragment の中には付ける", () => {
    const t = "締切を過ぎると取り消せません。";
    for (const tag of ["option", "title", "textarea", "text"]) expect((jsx(tag as "title", { children: t }) as ReactElement<{ children: unknown }>).props.children).toBe(t);
    expect(html(jsx(Fragment, { children: t }))).toContain("<wbr/>");
    expect((jsx(() => null, { children: t }) as ReactElement<{ children: unknown }>).props.children).toBe(t);
  });
  it("印は、読み上げソフトに渡さない（渡すと、ボタンの名前が「年度の 切り替え」のように切れる）", () => {
    expect(raw(jsx("button", { children: "年度の切り替え" }))).toBe('<button><span role="text">年度の<wbr aria-hidden="true"/>切り替え</span></button>');
  });
  it("map で並べた子には、手を付けない", () => {
    const list = ["あ", "い"].map((t) => jsx("li", { children: t }, t));
    const ul = jsx("ul", { children: list }) as ReactElement<{ children: unknown }>;
    expect(ul.props.children).toBe(list);
    expect(isValidElement(list[0])).toBe(true);
  });
});
