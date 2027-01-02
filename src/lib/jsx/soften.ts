import { Fragment, type ReactNode } from "react";
import { jsx, jsxs } from "react/jsx-runtime";
import { phrases } from "@/lib/typography/phrases";

// 画面に出す日本語の文に、「行が変わってよい所」の印（<wbr>）を付ける。
// CSS の word-break: keep-all（globals.css）と組みになっていて、印のない所では、言葉の途中で行が変わらない

const JAPANESE = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;
/** 日本語がなくても、途中で折れると読みにくいもの（電話番号・メールアドレス・「Blu-ray」など） */
const LATIN = /\d-\d|[\w.+-]+@[\w.-]+|Blu-ray/;
/** 文の切れ目になりやすい終わり方・始まり方。太字やリンクの前後で行を変えてよいかを決める */
const ENDS = /[をがはにでともへのてたや、。」）：　\s]$/u;
const STARTS = /^[\p{Script=Han}\p{Script=Katakana}（「お]/u;

const WHOLE = { className: "whitespace-nowrap" };
/** 折ってよい所の印。aria-hidden がないと、読み上げソフトに渡すボタンやリンクの名前に空白が入る（「年度の 切り替え」） */
const BREAK = { "aria-hidden": true };

/**
 * 文ごとの短い印。文が変わると印も変わるので、React は中の文字を書きかえずに、<span> ごと新しくする。
 * ブラウザーの翻訳は、画面の文字を自分の部品（<font>）に差しかえる。React がもとの文字を消そう・書きかえようとすると、
 * 「ページを表示できませんでした」になるか、古い文のまま変わらなくなる。<span> ごと替えれば、どちらも起きない
 */
function stamp(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

/**
 * 1つの文。before・after：すぐ前・すぐ後ろに、太字やリンクなどが続いている。
 * at：ほかの要素と並んでいるときの場所。並んでいる文字は、短くても <span> で包む（上の stamp の理由）
 */
export function soften(text: string, before = false, after = false, at?: string): ReactNode {
  const key = `${at ?? ""}${stamp(text)}`;
  const short = () => (at === undefined || !text.trim() ? text : jsx("span", { children: text }, key));
  if (!JAPANESE.test(text) && !LATIN.test(text)) return short();
  const parts = phrases(text);
  const head = before && STARTS.test(text);
  const tail = after && ENDS.test(text);
  if (parts.length === 1 && !parts[0].whole && !head && !tail) return short();
  const out: ReactNode[] = [];
  if (head) out.push(jsx("wbr", BREAK));
  let run = "";
  parts.forEach((p, i) => {
    if (i > 0) {
      if (run) out.push(run);
      run = "";
      out.push(jsx("wbr", BREAK));
    }
    if (p.whole) out.push(jsx("span", { ...WHOLE, children: p.text }));
    else run += p.text;
  });
  if (run) out.push(run);
  if (tail) out.push(jsx("wbr", BREAK));
  // role="text"：iPhone の読み上げ（VoiceOver）が、印のところで文を細かく切って読まないようにする
  return jsxs("span", { role: "text", children: out }, key);
}

const isText = (c: unknown): c is string | number => typeof c === "string" || typeof c === "number";
const isNothing = (c: unknown) => c === null || c === undefined || c === "" || typeof c === "boolean";

/**
 * 要素の中身のうち、文字だけを直す。隣り合う文字（「合計は」「3,150円」「です」）は、つなげて1つの文として分ける。
 * ほかの要素が並んでいるときは、直したあとも並びの数は変えない（数が変わると、React が入力欄などを作り直して、打った内容が消える）。
 * inside：ほかの並びの中に置かれるもの（Fragment や、入れ子の並び）。となりに何があるか分からないので、文字はいつも <span> で包む
 */
export function softenChildren(children: unknown, inside = false): unknown {
  if (typeof children === "string") return soften(children, false, false, inside ? "t" : undefined);
  if (!Array.isArray(children)) return children;
  // 文字だけの並び（「2」「枚」）は、1つの文字にする
  if (!inside && children.some(isText) && children.every((c) => isText(c) || isNothing(c))) return soften(children.filter(isText).join(""));
  let out: unknown[] | null = null;
  for (let i = 0; i < children.length; i++) {
    if (Array.isArray(children[i])) {
      const inner = softenChildren(children[i], true);
      if (inner !== children[i]) (out ??= [...children])[i] = inner;
      continue;
    }
    if (!isText(children[i]) || isNothing(children[i])) continue;
    let end = i;
    let text = "";
    for (let j = i; j < children.length && (isText(children[j]) || isNothing(children[j])); j++) {
      if (isNothing(children[j])) continue;
      text += children[j];
      end = j;
    }
    const soft = soften(text, children.slice(0, i).some((c) => !isText(c) && !isNothing(c)), children.slice(end + 1).some((c) => !isNothing(c)), `t${i}-`);
    if (soft !== text || end > i) {
      out ??= [...children];
      out[i] = soft;
      for (let j = i + 1; j <= end; j++) out[j] = null;
    }
    i = end;
  }
  return out ?? children;
}

/** 文字を直す要素。入力欄・選択肢・表の骨組み・図（SVG）などは、そのまま */
const HOSTS = new Set("a b blockquote button caption dd div dt em figcaption h1 h2 h3 h4 h5 label legend li main output p pre s section small span strong summary td th".split(" "));

/** 要素の props を、文字を直したものにする。extra：HTML の要素のほかに、中の文字を直すもの（Fragment・Link） */
export function softened<P>(type: unknown, props: P, extra: Set<unknown>): P {
  const children = (props as { children?: unknown } | null)?.children;
  if (children === undefined || children === null || !(typeof type === "string" ? HOSTS.has(type) : extra.has(type))) return props;
  const soft = softenChildren(children, type === Fragment);
  return soft === children ? props : { ...props, children: soft };
}
