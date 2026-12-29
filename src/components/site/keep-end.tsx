import { Children, cloneElement, Fragment, isValidElement } from "react";

// 送りがな（助詞は入れない。「郵送を選べます」を「選べます」で切るため）
const OKURI = "(?:(?![をはがへのとにもや])[ぁ-ん])";
const HAN = "\\p{Script=Han}";
/**
 * 文の終わり（「入力します。」「お受け取りください。」「サイトです。」）。前の漢字と送りがなも含めて、ひとまとまりにする。
 * 「くだ／さい。」のように、言葉の途中で行が変わって、最後の行に2文字だけ残るのを防ぐ
 */
const END = new RegExp(
  `(?:[おご]?${HAN}{1,2}${OKURI}{0,2}${HAN}{1,2}${OKURI}{0,4}|[おご]?${HAN}{1,2}${OKURI}{0,4}|[ァ-ヶー]{1,5}|[ぁ-ん]{1,4})?(?:ください|ませんでした|ません|ました|ます|でした|です)[。）」]*\\s*$`,
  "u",
);

/** 名詞で終わるとき（「リレー、閉会式」「締切後のご注文」「たんぽぽこども園」）。5文字より長くつづく漢字は、そのまま */
const NOUN = new RegExp(`(?:(?<!${HAN})[おご]?${HAN}{2,4}|(?<![ァ-ヶー])[ァ-ヶー]{2,6}|こども園)[。）」]*\\s*$`, "u");

/** いちばん長いときの文字数。せまい枠からはみ出さないように止める */
const MOST = 11;

export function splitEnd(text: string): [string, string] {
  // 「（土日祝日を除く）」「（郵送のみ）」のような短いかっこ書きは、まとめて次の行へ送る
  const note = /（[^（）]{1,9}）[）。]*\s*$/.exec(text);
  if (note) return [text.slice(0, note.index), note[0]];
  const m = END.exec(text);
  if (!m) {
    const noun = NOUN.exec(text);
    return noun ? [text.slice(0, noun.index), noun[0]] : [text, ""];
  }
  const tail = m[0].trimEnd().replace(/^[をはがへのとにも]+|^で(?!き)/, "");
  const end = m.index + m[0].trimEnd().length;
  const start = end - Math.min(tail.length, MOST);
  return [text.slice(0, start), text.slice(start)];
}

/** 文章の最後の言葉を、途中で折らない。CSS の word-break: auto-phrase は iPhone で効かないので、文字のほうで止める */
export function KeepEnd({ children }: { children: React.ReactNode }) {
  const list = Children.toArray(children);
  // 「（{お届け予定}）。」のように、文字がいくつかに分かれていても、つなげて見る
  let from = list.length;
  while (from > 0 && ["string", "number"].includes(typeof list[from - 1])) from--;
  const last = from < list.length ? list.slice(from).join("") : list.at(-1);
  if (typeof last !== "string") {
    // 最後が太字やリンクなどのときは、その中の最後の文字を見る
    if (!isValidElement<{ children?: React.ReactNode }>(last) || typeof last.type !== "string" || typeof last.props.children !== "string") return <>{children}</>;
    return <>{list.slice(0, -1)}{cloneElement(last, undefined, <KeepEnd>{last.props.children}</KeepEnd>)}</>;
  }
  const [head, tail] = splitEnd(last);
  return <>{list.slice(0, from).map((c, i) => <Fragment key={i}>{c}</Fragment>)}{head}{tail ? <span className="whitespace-nowrap">{tail}</span> : null}</>;
}
