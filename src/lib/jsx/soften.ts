import type { ReactNode } from "react";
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

/** 1つの文。before・after：すぐ前・すぐ後ろに、太字やリンクなどが続いている */
export function soften(text: string, before = false, after = false, key?: string): ReactNode {
  if (!JAPANESE.test(text) && !LATIN.test(text)) return text;
  const parts = phrases(text);
  const head = before && STARTS.test(text);
  const tail = after && ENDS.test(text);
  if (parts.length === 1 && !parts[0].whole && !head && !tail) return text;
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
const isNothing = (c: unknown) => c === null || c === undefined || typeof c === "boolean";

/**
 * 要素の中身のうち、文字だけを直す。隣り合う文字（「合計は」「3,150円」「です」）は、つなげて1つの文として分ける。
 * 直したあとも並びの数は変えない（数が変わると、React が入力欄などを作り直して、打った内容が消える）
 */
export function softenChildren(children: unknown): unknown {
  if (typeof children === "string") return soften(children);
  if (!Array.isArray(children)) return children;
  let out: unknown[] | null = null;
  for (let i = 0; i < children.length; i++) {
    if (!isText(children[i])) continue;
    let end = i;
    let text = "";
    for (let j = i; j < children.length && (isText(children[j]) || isNothing(children[j])); j++) {
      if (!isText(children[j])) continue;
      text += children[j];
      end = j;
    }
    const soft = soften(text, children.slice(0, i).some((c) => !isText(c) && !isNothing(c)), children.slice(end + 1).some((c) => !isNothing(c)), `text-${i}`);
    if (soft !== text) {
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
  const soft = softenChildren(children);
  return soft === children ? props : { ...props, children: soft };
}
