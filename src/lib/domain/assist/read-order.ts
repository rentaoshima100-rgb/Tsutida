// 電話のメモ・申込書の文から、代理注文の欄を埋める（AI なしの読み取り）

import { normalizePhone, normalizePostalCode } from "../contact";
import { isKana } from "../kana";
import type { SchoolKind } from "../status";
import { classMentions, EVENT_WORDS, findSchool, flat, type SchoolRef } from "./read-common";
import type { OrderDraft, ReadResult, Sources } from "./types";

export type OrderContext = {
  schoolKind: SchoolKind;
  /** 行事の対象の学年 */
  grades: string[];
  classes: { grade: string; name: string }[];
  products: { id: string; label: string; media: string; grades: string[] }[];
  /** いま開いている行事と、学校の一覧。違う行事のメモを貼ったときに気づけるように */
  event?: { schoolId: string; schoolName: string; name: string };
  schools?: SchoolRef[];
  /** null：選べる */
  fixedDelivery: "school" | "mail" | null;
};


// 決まり：はっきり読めたものだけを入れる。言い直し・前の注文の話・2通りに読める書き方があれば、入れずに「聞くこと」に出す。
// 電話メモは書き方が人によって違うので、全部を読もうとしない（黙って違う名前・枚数を入れるのがいちばん悪い）

/** 漢字（「渡辺智子様」の「様」は、名前に入れない） */
const HAN = "(?:(?!様)[\\p{Script=Han}々ヶ])";
const HIRA = "[ぁ-んー]";
const KATA = "[ァ-ヶー]";
/** 名前の終わり。ここで切れないとき（「りんと4年」）は、どこまでが名前か決められないので読まない */
const END = "(?=\\s*(?:くん|君|ちゃん|さん|様|さま|氏)|[\\s、。,()/:;☎〒→※「」『』]|$|より(?=[、連電お])|から|です|って|を|の(?:お?母|お?父|祖|保護|ママ|パパ))";
/** 名前と間違えやすい言葉（名字のあとに空白があって続く「電話」「学校」など） */
const NOT_NAME = "(?:電話|携帯|連絡|住所|送付|送り|受取|受け|支払|払|学校|幼稚園|保育|銀行|振込|郵送|現金|注文|申込|出席|番号|担任|先生|合計|全部|職場|自宅|本人|祖母|祖父|保護者|代金|商品|別姓|分[もをのは]|同姓|旧姓|枚|希望|変更|追加|運動会|発表会|体育|文化祭|合唱|卒業|卒園|学習|生活|(?:兄|弟|姉|妹|孫|娘|息子)の|双子|復唱|確認|繰り?返|以上|承り|了解|担当|留守|不在|配達|再配達|午前|午後)";
/** 名前のあとの敬称などを、名前の続きとして読まない */
const NOT_TAIL = "(?!さん|さま|くん|ちゃん|より[、連電お]|から|です|って)";
const NAME = `(?!${NOT_NAME})(?:${HAN}{1,4}[ ]?(?!${NOT_NAME})(?:${HAN}{1,3}|${NOT_TAIL}${HIRA}{1,6}?|${KATA}{1,6})|${HAN}{2,5}|${KATA}{2,10}(?:・${KATA}{2,10})+)${END}(?!\\s*[(][^)]*[^)ぁ-んァ-ヶー\\s][^)]*[)]\\s*${HAN})`;
/** カタカナの名字と間違えやすい言葉 */
const NOT_KATA = "(?!(?:ブルーレイ|ブルレイ|クラス|メール|アドレス|コンビニ|カード|フルネーム|ディスク|ママ|パパ|メモ|ナンバー|セット|サイン|ハイツ|コーポ|マンション|アパート|メゾン|レジデンス|ハウス|ビル|バレエ|ダンス)(?![ァ-ヶー]))";
/** 「スミス 花子」「ブラウン・さくら」「グエン ラン」。「母」「年少もも組」のすぐ後ろのときだけ読む（ほかの場所では、建物の名前などと見分けられない） */
const MIXED = `${NOT_KATA}${KATA}{2,10}[ ・](?!${NOT_NAME})${NOT_KATA}(?:${HAN}{1,3}|${NOT_TAIL}${HIRA}{2,6}?|${KATA}{2,10})${END}`;
const LABELED = `(?:${MIXED}|${NAME})`;
/** 名前のすぐ前にあっても、名前の続きではない英字・カタカナ */
const PLAIN_WORD = /^(?:dvd|bd|bds|dvds|ray|blu|tel|fax|line|mail|email|pta|id|no|ok|paypay|sns|ブルーレイ|ブルレイ|クラス|メール|アドレス|メールアドレス|コンビニ|カード|フルネーム|ディスク|ママ|パパ|メモ|ナンバー|セット|フリガナ|カナ|サッカー|バレエ|ダンス|スクール|キッズ)$/i;

/**
 * 「AIテスト 雪子」「田中Maria美咲」「田中 Maria」のように、名前の一部だけを読んでいないか。
 * 読めていない字が名前につながっていれば、そのひとまとまりを返す（欄には入れず、そのまま画面に出して人が決める）
 */
function halfName(text: string, at: number, name: string): string | null {
  const LETTER = "[\\p{Script=Latin}\\p{Script=Katakana}ー・'’]";
  const before = new RegExp(`(\\p{Script=Han}{0,3})(${LETTER}+)( ?)$`, "u").exec(text.slice(0, at));
  const head = before && !PLAIN_WORD.test(before[2].replace(/^[ー・'’]+/, "")) && before[2].replace(/[ー・'’]/g, "").length > 1 ? before[0] : "";
  // 後ろは、つながっている英字か、「Maria」のように大文字で始まる言葉だけを見る（「DVD1枚」や建物の名前を、名前の続きにしない）
  const after = /^(?:\p{Script=Latin}+| (?!(?:Blu|Tel|Fax|Line|Mail|Dvd)\b)[A-Z][a-zà-ÿ]+(?: [A-Z][a-zà-ÿ]+)*)/u.exec(text.slice(at + name.length))?.[0] ?? "";
  return head || after ? `${head}${name}${after}`.trim() : null;
}

/** 「保護者 AIテスト 雪子」「年長きりん組 Maria Santos」のように、英字やカタカナで始まって読めなかった名前。見つからなければ null */
function unreadName(text: string): string | null {
  const hit = /^\s*(?:は|の|:|・)?\s*(?:お?名前(?:は|:))?\s*((?=[\p{Script=Latin}\p{Script=Katakana}])[\p{L}ー・'’ ]{2,24}?)(?=\s*(?:さん|様|くん|ちゃん|君)|\s*[\n、。,()\d☎〒/]|\s*$| (?:DVD|BD|Blu))/iu.exec(text)?.[1].trim();
  return hit && !PLAIN_WORD.test(hit.split(" ")[0]) && hit.length > 2 ? hit : null;
}

/** 名前の始まり。ほかの言葉の途中（「電話は」の「話は」）や、かっこの続きから読み始めない */
const START = "(?<![\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}ー々]|[\\p{Script=Han}][(][^()\\n]{0,30}[)])";
const KANA_IN = "\\s*[(]\\s*([ぁ-んァ-ヶー\\s]{2,30})\\s*[)]";
const FAMILY = "(?:お?母(?:さん|さま|様)|お?父(?:さん|さま|様)|おばあ(?:さま|様)|おじい(?:さま|様)|か?あさん|母親|父親|(?<!祖)母(?![校国屋])|(?<!祖)父(?![兄母])|ママ|パパ|保護者|祖母|祖父(?!母)|おばあちゃん|おじいちゃん|おばあさん|おじいさん|注文者|注文した人|頼んだ人|申込者|申し?込み者|申し?込み?|依頼主|注文(?=は|:))";
/** お子さまではない「ちゃん・くん」と、つなぎの言葉 */
const NOT_CHILD = /^(?:お?ばあ|お?じい|お?ば|お?じ|お?かあ|お?とう|お?母|お?父|お?兄|お?姉|双子|ふたご|赤|弟|妹|孫|上の子?|下の子?|お子|子|うち|本人|みな)$/;
/** 言い直し・前の注文の話・合計。どの数が本当の枚数か、文だけでは決められない */
const UNSURE = /→|⇒|->|やっぱり|やはり|じゃなくて|ではなく|でなくて|じゃなく|変更|変えて|変えた|訂正|間違|まちが|去年|昨年|前回|以前|前に|この前|こないだ|先月|先週|注文済|頼んだけど|頼んであ|もう\s*\d|あと\s*\d|追加|キャンセル|取り?消|合わせて|あわせて|合計|全部で|計\s*\d/;
/** 新しい注文ではなさそうな電話 */
const NOT_ORDER = /届かない|届いて(?:い)?な|届きません|まだ来(?:て|な)|再生でき|再生され|映らな|返金|(?:注文|頼んだ|申し込んだ)[^。\n]{0,14}(?:キャンセル|取り?消)|(?:キャンセル|取り消し)(?:したい|希望|してほし|をお願い)/;

const COUNT_WORD: Record<string, number> = { ひと: 1, ふた: 2, みっ: 3, よっ: 4, いつ: 5, むっ: 6, なな: 7, やっ: 8, ここの: 9 };
const MEDIA_WORD = "(?:DVD|blu-?ray|ブルーレイ|ブルレイ|(?<![A-Za-z])BD(?![A-Za-z])|両方|どっちも|どちらも)";

/**
 * 電話で言うとおりに書いた数と番号を、いつもの書き方にそろえる。
 * 「DVDを二つ」「お二つ」「ふたつ」→「2枚」、「090の1234の5678」「090、1234、5678」→「090-1234-5678」、「910の0019」→「910-0019」、「BD2 D1」→「BD2 DVD1」。
 * 「もう一つお願いが」「二つ目」のように、枚数ではない「つ」は変えない（DVD・Blu-ray のすぐ近くだけを見る）
 */
function spoken(text: string): string {
  const num = (w: string) => (/^\d+$/.test(w) ? w : String(COUNT_WORD[w] ?? KANJI_NUM[w]));
  const TSU = "お?(\\d{1,2}|[一二三四五六七八九]|ひと|ふた|みっ|よっ|いつ|むっ|なな|やっ|ここの)\\s?つ(?!目|め|の[部組]|ぶ)";
  let t = text
    .replace(/(?<![\d-])(0\d{1,4})\s*[の、,・]\s*(\d{1,4})\s*[の、,・]\s*(\d{3,4})(?!\d)/g, (all, a: string, b: string, c: string) => (/^\d{10,11}$/.test(a + b + c) ? `${a}-${b}-${c}` : all))
    .replace(/(?<![\d-])(\d{3})\s*の\s*(\d{4})(?![\d-])/g, "$1-$2")
    .replace(new RegExp(`(${MEDIA_WORD}[^\\d。\\n]{0,8}?)${TSU}`, "gi"), (_, a: string, n: string) => `${a}${num(n)}枚`)
    .replace(new RegExp(`${TSU}(?=\\s*の?\\s*${MEDIA_WORD})`, "gi"), (_, n: string) => `${num(n)}枚`)
    .replace(new RegExp(`(もう\\s?)${TSU}(?=\\s*(?:を?\\s*(?:くだ|下さ|お願いしま|おねがいしま|ほし|欲し|追加|注文)))`, "g"), (_, a: string, n: string) => `${a}${num(n)}枚`);
  if (/BD\s?\d/i.test(t)) t = t.replace(/(?<![A-Za-z])D\s?(?=\d{1,2}(?!\d))/g, "DVD");
  // 「お間違いないですか」は言い直しではない
  return t.replace(/お?間違い?(?:は)?(?:ない|なけれ|なく|ありません|ございません)/g, "");
}

/** 「全部で3枚」「合計3枚」。1枚ずつ足した数と同じかを確かめるのに使う */
const TOTAL = /(?:全部で|合計で?|合わせて|あわせて|計)\s*(\d{1,2})\s*(?:枚|本)/g;

const mediaOf = (word: string): "dvd" | "bluray" => (/dvd/i.test(word) ? "dvd" : "bluray");

type Quantity = { media: "dvd" | "bluray"; /** null：枚数が書いてない */ n: number | null; word: string };
const NOT = "(?:いらな|要らな|いりません|不要|なし|やめ|じゃな|ではな|でなく|でなくて|見れな|見られな|見(?:ら)?れん|見えな|再生でき|使えな|使わな|持って(?:い)?な|ありません|の違い|違いを|キャンセル|取り消|無理)";
const KANJI_NUM: Record<string, string> = { 一: "1", 二: "2", 三: "3", 四: "4", 五: "5", 六: "6", 七: "7", 八: "8", 九: "9", 十: "10" };

/** 「十二」→ 12、「二十」→ 20 */
function kanjiNumber(k: string): number {
  if (!k.includes("十")) return Number(KANJI_NUM[k]);
  const [a, b] = k.split("十");
  return (a ? Number(KANJI_NUM[a]) : 1) * 10 + (b ? Number(KANJI_NUM[b]) : 0);
}

/**
 * 「DVD2枚」「BD 1」「2枚DVD」「両方1枚ずつ」「3000円×2枚」を読む。
 * 「DVDはいらない」「DVD1枚じゃなくて」は外す。枚数が書いてなければ null（呼ぶ側で「聞くこと」に出す）
 */
function readQuantities(raw: string): { list: Quantity[]; /** 使わなかった「◯枚」。どの数か決められない印 */ extra: string[] } {
  // 漢数字の枚数を数字に。値段は枚数と間違えないよう外す（「3000円×2枚」の 2 は残す）
  const t = raw.replace(/([二三四五六七八九]?十[一二三四五六七八九]?|[一二三四五六七八九])\s*(枚|本)/g, (_, k: string, u: string) => `${kanjiNumber(k)}${u}`).replace(/¥?\s*\d[\d,]*\s*円/g, " ").replace(/2\s*枚(目|め)(以降|から)?/g, " ");
  const used: [number, number][] = [];
  const re = /(DVD|blu-?ray|ブルーレイ|ブルレイ|(?<![A-Za-z])BD(?![A-Za-z]))|(両方|どっちも|どちらも)/gi;
  const marks = [...t.matchAll(re)].map((m) => ({ at: m.index, end: m.index + m[0].length, media: m[2] ? (["dvd", "bluray"] as const) : ([mediaOf(m[1])] as const), word: m[0] }));
  const groups: { at: number; end: number; media: ("dvd" | "bluray")[]; word: string }[] = [];
  for (const m of marks) {
    const last = groups.at(-1);
    if (last && /^\s*(と|・|\/|も|、|,|&|と、)?\s*$/.test(t.slice(last.end, m.at)) && !last.media.includes(m.media[0])) {
      last.media.push(...m.media);
      last.end = m.end;
      last.word = t.slice(last.at, m.end);
    } else groups.push({ at: m.at, end: m.end, media: [...m.media], word: m.word });
  }
  const got = new Map<"dvd" | "bluray", { n: number | null; word: string; changed: boolean }>();
  const off = new Set<"dvd" | "bluray">();
  let usedTo = 0;
  groups.forEach((g, i) => {
    const next = groups[i + 1]?.at ?? t.length;
    const after = t.slice(g.end, next).split(/[。\n]/)[0];
    const phrase = after.split("、")[0];
    // 打ち消し：「DVDはいらない」「DVD1枚じゃなくて」。すぐ後ろの、読点までの間だけを見る
    if (new RegExp(`^[^、]{0,16}${NOT}`).test(phrase)) {
      for (const m of g.media) {
        off.add(m);
        got.delete(m);
      }
      used.push([g.at, g.end + phrase.length]);
      usedTo = g.end + phrase.length;
      return;
    }
    const behind = /^[^\d。]{0,12}?(?:x|×|\*)?\s*(\d{1,2})(?!\d|年|月|\/|組|時|-)\s*(枚|本|つ|セット)?/i.exec(after);
    const front = /(\d{1,2})\s*(?:枚|本)(?:ずつ)?\s*(?:の)?\s*$/.exec(t.slice(usedTo, g.at));
    let n: number | null = null;
    let word = g.word;
    if (behind && (behind[2] || behind[0].trim().length <= 5)) {
      n = Number(behind[1]);
      used.push([g.at, g.end + behind[0].length]);
      word = `${g.word}${behind[0]}`;
      usedTo = g.end + behind[0].length;
    } else if (front) {
      n = Number(front[1]);
      used.push([usedTo + front.index, g.end]);
      word = `${front[0]}${g.word}`;
      usedTo = g.end;
    }
    for (const m of g.media) {
      const old = got.get(m);
      // 同じ種類が2回出たら、枚数の書いてある方・あとに書いてある方を使う
      if (!old || n !== null) got.set(m, { n: n ?? old?.n ?? null, word: word.trim(), changed: Boolean(old && old.n !== null && n !== null && old.n !== n) });
      off.delete(m);
    }
  });
  const extra = [...t.matchAll(/(\d{1,2})\s*枚/g)].filter((m) => !used.some(([s, e]) => m.index >= s && m.index < e) && !/うち\s*$/.test(t.slice(Math.max(0, m.index - 4), m.index))).map((m) => m[0]);
  for (const v of got.values()) if (v.changed) extra.push(v.word);
  return { list: (["dvd", "bluray"] as const).filter((m) => got.has(m) && !off.has(m) && got.get(m)!.n !== 0).map((media) => ({ media, n: got.get(media)!.n, word: got.get(media)!.word })), extra };
}

/** 「コンビニは遠いので振込で」のように、打ち消した言葉を外して残ったもの */
function chosen<K extends string>(t: string, table: Record<K, RegExp>): { key: K; word: string }[] {
  const out: { key: K; word: string }[] = [];
  for (const key of Object.keys(table) as K[]) {
    for (const m of t.matchAll(table[key])) {
      const after = t.slice(m.index + m[0].length).split(/[。\n、]/)[0];
      if (new RegExp(`^(?:払い|振込)?(?:は|が|だと|も)?[^。]{0,8}(?:遠|近くにな|使わな|使えな|じゃな|ではな|でなく|無理|嫌|しな|できな|せず|なし|不要|やめ|いらな)`).test(after)) continue;
      out.push({ key, word: m[0] });
      break;
    }
  }
  return out;
}

/** 開いている行事と、メモに書いてある学校・行事が違うとき、その言葉を返す */
function otherEvent(t: string, ctx: OrderContext): string | null {
  if (!ctx.event) return null;
  const hit = ctx.schools ? findSchool(t, ctx.schools, { clear: true }) : null;
  if (hit && hit.school.id !== ctx.event.schoolId) return hit.school.name;
  const s = t.replace(/\s/g, "");
  const name = ctx.event.name.normalize("NFKC").replace(/\s/g, "");
  if (!EVENT_WORDS.some((w) => name.includes(w))) return null;
  const words = [...s.matchAll(new RegExp([...EVENT_WORDS].sort((a, b) => b.length - a.length).join("|"), "g"))].filter((m) => !/(去年|昨年|前回|この前|先月)の?$/.test(s.slice(Math.max(0, m.index - 6), m.index))).map((m) => m[0]);
  if (words.length === 0 || words.some((w) => name.includes(w) || EVENT_WORDS.some((x) => name.includes(x) && w.includes(x)))) return null;
  return words[0];
}

type Kid = OrderDraft["children"][number] & { at: number; from: number; classAt: number | null; classWord?: string; /** 一部だけしか読めなかった名前 */ half?: string };

export function readOrderMemo(text: string, ctx: OrderContext): ReadResult<OrderDraft> {
  const t = spoken(flat(text).replace(/([一二三四五六七八九])(?=\s*[年組])/g, (_, k: string) => KANJI_NUM[k]));
  const draft: OrderDraft = { children: [] };
  const sources: Sources = {};
  const asks: string[] = [];
  const warnings: string[] = [];

  const other = otherEvent(t, ctx);
  if (other) {
    return { draft, sources, asks: [`行事が違うようです。メモには「${other}」とありますが、いま開いているのは「${ctx.event!.schoolName} ${ctx.event!.name}」です。上で行事を選び直してから、もう一度貼ってください（欄には、まだ何も入れていません）`], warnings, by: "rules" };
  }

  // 連絡先
  let rest = t;
  const email = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.exec(t)?.[0];
  if (email) {
    draft.buyerEmail = email.toLowerCase();
    sources["メールアドレス"] = email;
    rest = rest.replace(email, " ");
  }
  // 〒の付いた番号を先に外してから、電話番号を全部読む（2つ目の電話番号を、郵便番号と間違えない）
  const marked = /(?:〒|郵便番号)\s*(?:は|:)?\s*(\d{3})\s?-?\s?(\d{4})(?!\d)/.exec(rest)?.[0];
  if (marked) rest = rest.replace(marked, " 〒 ");
  const phones = [...rest.matchAll(/(?<![\d-])0\d{1,4}[-(\s]?\d{1,4}[-)\s]?\d{3,4}(?![\d-])/g)].map((m) => m[0]).filter((w) => normalizePhone(w));
  if (phones.length) {
    draft.buyerPhone = phones[0].trim();
    sources["電話番号"] = phones[0].trim();
    if (phones.length > 1) warnings.push(`電話番号が${phones.length}つあります。はじめの ${phones[0].trim()} を入れました。ほかの番号（${phones.slice(1).map((w) => w.trim()).join("、")}）は、必要なら「メモ」に書いてください`);
    for (const w of phones) rest = rest.replace(w, " ☎ ");
  } else asks.push("電話番号");
  const postalWord = marked ?? /(?<![\d-])(\d{3})\s?-\s?(\d{4})(?![\d-])/.exec(rest)?.[0];
  const postal = postalWord?.replace(/[^\d-]/g, "");
  if (postalWord && postal && normalizePostalCode(postal)) {
    draft.postalCode = postal;
    sources["郵便番号"] = draft.postalCode;
    rest = rest.replace(postalWord, " ");
  }
  const CITY = "(?:(?:東京都|北海道|京都府|大阪府|\\p{Script=Han}{2,3}県)\\s?)?[\\p{Script=Han}\\p{Script=Hiragana}ヶ]{1,6}?(?:市|区|郡)";
  const BUILDING = "(?:\\s?[^\\s、。,\\d]{0,12}(?:ハイツ|マンション|コーポ|荘|アパート|ビル|メゾン|レジデンス|ハウス)[^\\s、。,]{0,14}(?:\\s?\\d{2,4}(?:号室?)?)?)?(?:\\s?[^\\s、,\\d]{1,8}方(?![\\p{Script=Han}\\p{Script=Hiragana}]))?";
  const full = new RegExp(`${CITY}(?:[^\\s、。,\\d]{0,24}|[^\\s、。,\\d]{0,24}\\s(?=\\d+(?:-\\d|丁目|番)))\\d[\\d-]*(?:丁目\\s?[\\d-]*)?(?:番地?の?[\\d-]*)?号?(?:の\\d+)?${BUILDING}`, "u").exec(rest)?.[0];
  const partial = full ? undefined : new RegExp(`${CITY}[^\\s、,\\d]{0,24}`, "u").exec(rest)?.[0];
  let address = (full ?? partial)?.replace(/^(?:住所|届け?先|送り?先)?(?:は|:)?\s*/, "");
  const places = [full ?? partial ?? ""];
  if (address && full) {
    const behind = rest.slice(rest.indexOf(full) + full.length);
    const room = /^[\s、]{1,2}([^\s、。,\d☎〒()]{0,14}(?:ハイツ|マンション|コーポ|荘|アパート|ビル|メゾン|レジデンス|ハウス)[^\s、。,\d☎〒()]{0,12}(?:\s?\d{1,4}(?:号室?)?)?|[^\s、。,\d☎〒()]{2,14}\s?\d{2,4}号室?|[ァ-ヶー]{3,}[^\s、。,\d☎〒()]{0,8}\s?\d{3,4}(?!\d|円|枚|-))/.exec(behind);
    if (room) {
      address = `${address.trim()} ${room[1].trim()}`;
      places.push(room[1]);
      rest = rest.replace(full + room[0], full);
    }
  }
  if (address) {
    draft.address = address.trim();
    sources["住所"] = address.trim();
    if (!full) asks.push("住所の番地");
    // 「西新町1枚田2-1」のように、番地のあとに字が続いているときは、途中で切れているかもしれない
    const follow = full ? /^[^\s、。,()☎〒\n]{1,12}/.exec(rest.slice(rest.indexOf(full) + full.length))?.[0] : undefined;
    if (follow) asks.push(`住所の続き（「${follow}」が読み切れませんでした）`);
    rest = rest.replace((full ?? partial)!, " 〒 ");
  }

  // 受け取りと支払い（打ち消した言葉は外す。2つ残ったら、決めずに聞く）
  const ways = chosen(rest, { mail: /郵送|自宅(?:へ|に)|送って|宅配/g, school: /(?:学校|園)(?:で|渡し|受け?取り?|か(?=郵送|自宅))|(?:受け?取り?|受け?渡し?)(?:方法)?\s*(?:は|:)?\s*(?:学校|園|幼稚園|保育園|こども園)(?=[\s、。\n]|で|$)/g });
  const wavering = /(?:郵送|学校|園|受け?取り)[^。\n]{0,20}(?:迷|決めて(?:い)?な|決まって(?:い)?な|未定|相談)|(?:学校|園)か[、\s]?郵送|郵送か[、\s]?(?:学校|園)/.test(rest);
  if (ctx.fixedDelivery) draft.deliveryMethod = ctx.fixedDelivery;
  else if (wavering) asks.push("受け取り方法（まだ決まっていないようです）");
  else if (ways.length === 1) {
    draft.deliveryMethod = ways[0].key;
    sources["受け取り"] = ways[0].word;
  } else if (ways.length > 1) asks.push(`受け取り方法（「${ways.map((w) => w.word).join("」「")}」と書いてあります）`);
  else if (address) {
    draft.deliveryMethod = "mail";
    sources["受け取り"] = "住所があるので郵送";
  } else asks.push("受け取り方法（学校・園か、郵送か）");
  if (draft.deliveryMethod === "mail" && (!address || !draft.postalCode)) asks.push(!address && !draft.postalCode ? "送り先の郵便番号と住所" : !address ? "送り先の住所" : "送り先の郵便番号");
  const pays = chosen(rest, { konbini: /コンビニ|払込票/g, bank_transfer: /銀行|振り?込み?|振込/g, cash: /現金|集金/g });
  if (pays.length === 1) {
    draft.paymentMethod = pays[0].key;
    sources["支払い方法"] = pays[0].word;
    if (draft.paymentMethod === "konbini" && !email) asks.push("メールアドレス（コンビニ払いに必要。なければ銀行振込か現金に変える）");
  } else asks.push(pays.length ? `支払い方法（「${pays.map((p) => p.word).join("」「")}」と書いてあります）` : "支払い方法");

  // 読み終えた言葉（支払い・受け取り）を、となりの名前にくっつけて読まないよう区切る
  rest = rest.replace(/コンビニ払?い?|払込票|銀行振?り?込?み?|振り?込み?|現金|集金|郵送|宅配|自宅|(?:学校|園)(?=で|渡|受|に)/g, "、");


  rest = rest.replace(/出席番号\s*\d{1,2}\s*番?/g, " ");

  // お子さま：クラスのすぐ後ろの名前、「ちゃん・くん」の付いた名前、「お子さま：◯◯」。
  // 「さん・様」だけの名前は、大人かもしれないので、お子さまにはしない（クラスのすぐ後ろのときだけ、お子さまとみなす）
  const mentions = classMentions(rest, ctx.schoolKind, ctx.classes);
  const kids: Kid[] = [];
  const known = (at: number) => kids.some((k) => at >= k.from && at < k.at + (k.name?.length ?? 1));
  const attached = new RegExp(`^\\s*[)]?\\s*[/、:]?\\s*(?:さん)?\\s*(?:の|に(?:おる|いる|通う|通っている))?\\s*(?:兄|弟|姉|妹|孫|息子|娘)?の?\\s*(${LABELED})(?:${KANA_IN})?\\s*(?:くん|君|ちゃん|さん|様)?(?:${KANA_IN})?`, "u");
  const attachedKana = new RegExp(`^\\s*(?:さん)?\\s*の?(?:[、\\s]*お?名前(?:が|は|:)[、\\s]*)?\\s*(${HIRA}{2,6}[ ]?${HIRA}{2,6}?)\\s*(?:くん|君|ちゃん|さん|様)`, "u");
  const revisedClass = mentions.length > 1 && /じゃなく|ではなく|でなく|→|訂正|間違/.test(rest.slice(mentions[0].end, mentions.at(-1)!.at));
  if (!revisedClass) {
    for (const c of mentions) {
      const lineStart = rest.lastIndexOf("\n", c.at - 1) + 1;
      const lineEnd = rest.indexOf("\n", c.end) < 0 ? rest.length : rest.indexOf("\n", c.end);
      // 「橋本 心春 5年1組」のように、名前のあとにクラスを書いたとき。次の行は保護者かもしれないので、先にこちらを見る
      const front = new RegExp(`(?:^|[\\s、。:・/])(${NAME.replace(END, "")})(?:${KANA_IN})?\\s*(?:くん|君|ちゃん|さん|様)?(?:${KANA_IN})?\\s*[(、/]?\\s*$`, "u").exec(rest.slice(lineStart, c.at));
      const back = attached.exec(rest.slice(c.end, lineEnd));
      if (!back && front && !/(?:校|園|所|会|式|祭|組)$/.test(front[1]) && !new RegExp(FAMILY, "u").test(rest.slice(lineStart, c.at))) {
        const at = lineStart + front.index + front[0].indexOf(front[1]);
        if (!known(at)) kids.push({ name: front[1].trim(), kana: (front[2] ?? front[3])?.trim(), quantities: {}, at, from: at, classAt: c.at });
        continue;
      }
      // クラスだけの行のときは、次の行のはじめの名前
      const alone = rest.slice(lineStart, c.at).trim() === "" && rest.slice(c.end, lineEnd).trim() === "";
      const m = back ?? attachedKana.exec(rest.slice(c.end, lineEnd)) ?? (alone ? attached.exec(rest.slice(c.end, c.end + 60)) : null);
      if (!m) continue;
      const at = c.end + m[0].indexOf(m[1]);
      if (known(at)) continue;
      kids.push({ name: m[1].trim(), kana: (m[2] ?? m[3])?.trim(), quantities: {}, at, from: c.at, classAt: c.at });
    }
  }
  const used = (c: (typeof mentions)[number]) => kids.some((k) => k.classAt === c.at);
  const nick = new RegExp(`(?<![\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}ー]|の)(?:${HAN}{1,4}[ ]?(?:${HAN}{1,3}|${HIRA}{1,6}|${KATA}{1,6})|${HIRA}{2,8}|${KATA}{2,8}|${HAN}{1,3})(?:${KANA_IN})?\\s*(?:くん|君|ちゃん)(?:${KANA_IN})?`, "gu");
  const nickAfter = new RegExp(`(?<=[の組とはが])(?:${HAN}{1,4}[ ]?(?:${HAN}{1,3}|${HIRA}{1,6}|${KATA}{1,6})|${HIRA}{2,8}|${KATA}{2,8}|${HAN}{1,3})(?:${KANA_IN})?\\s*(?:くん|君|ちゃん)(?:${KANA_IN})?`, "gu");
  for (const m of [...rest.matchAll(nick), ...rest.matchAll(nickAfter)].sort((a, b) => a.index - b.index)) {
    if (known(m.index)) continue;
    const kanaFamily = /^[ぁ-ん]/.test(m[0]) ? /(?:^|[\s、。組])([ぁ-ん]{2,5}) $/u.exec(rest.slice(0, m.index))?.[1] : undefined;
    const name = `${kanaFamily ? `${kanaFamily} ` : ""}${m[0].replace(/\s*[(].*$/u, "").replace(/\s*(?:くん|君|ちゃん)$/u, "")}`.trim();
    // 「うちのもなちゃん」「双子ちゃん」「おばあちゃん」は、名前としては読まない
    if (NOT_CHILD.test(name) || new RegExp(`^${NOT_NAME}`, "u").test(name) || /^[ぁ-ん]+の[ぁ-ん]{2,}$/u.test(name)) continue;
    const before = kids.filter((k) => k.at < m.index).sort((a, b) => b.at - a.at)[0];
    if (before?.name && !before.kana && /^[ぁ-んー\s]+$/u.test(name) && name.replace(/\s/g, "").length >= 4 && before.name.replace(/\s/g, "").length >= 3 && /[\p{Script=Han}]/u.test(before.name)
      && /^\s*(?:くん|君|ちゃん|さん|様)?\s*[、,(/]?\s*$/u.test(rest.slice(before.at + before.name.length, m.index))) {
      before.kana = name;
      continue;
    }
    kids.push({ name, kana: (m[1] ?? m[2])?.trim(), quantities: {}, at: m.index, from: m.index, classAt: null });
  }
  if (kids.length === 0) {
    const m = new RegExp(`(?:お子(?:さま|様|さん)|児童|園児|生徒|子供|子ども)(?:の?お?名前|名)?\\s*(?:は|:)\\s*(${LABELED})(?:${KANA_IN})?`, "u").exec(rest);
    if (m) kids.push({ name: m[1].trim(), kana: m[2]?.trim(), quantities: {}, at: m.index + m[0].indexOf(m[1]), from: m.index, classAt: null });
  }
  // クラスが2つ以上あって、名前の読めないものがあれば、名前を空けたまま1人として並べる（黙って1人減らさない）
  const label = (c: (typeof mentions)[number]) => `${c.grade}${c.className ?? ""}`;
  const kinds = [...new Set(mentions.filter((c) => c.className || !mentions.some((o) => o !== c && o.className && o.grade === c.grade)).map(label))];
  if (!revisedClass && kinds.length > 1) {
    for (const c of mentions) {
      if (!c.className || used(c) || mentions.some((o) => o !== c && label(o) === label(c) && (used(o) || o.at < c.at)) || kids.some((k) => k.classAt === null && k.at > c.end && !mentions.some((o) => o.at > c.at && o.at < k.at))) continue;
      kids.push({ quantities: {}, at: c.end, from: c.at, classAt: c.at });
    }
  }
  kids.sort((a, b) => a.at - b.at);
  // 敬称のあとに、かっこなしで書いたふりがな（「りこちゃん かとうりこ」）
  for (const k of kids) {
    if (k.kana || !k.name) continue;
    const loose = new RegExp(`^\\s*(?:くん|君|ちゃん|さん)?\\s*(${HIRA}{4,16})(?=[\\s、。]|$)`, "u").exec(rest.slice(k.at + k.name.length))?.[1];
    const tail = /[ぁ-んー]+$/u.exec(k.name)?.[0] ?? "";
    if (loose && tail && loose.endsWith(tail)) k.kana = loose;
    const said = new RegExp(`^\\s*(?:くん|君|ちゃん|さん|様)\\s*[、,]\\s*(${HIRA}{5,14})(?=\\s*[、,。\\n])`, "u").exec(rest.slice(k.at + k.name.length))?.[1];
    if (!k.kana && said && /[\p{Script=Han}]{3,}/u.test(k.name.replace(/\s/g, "")) && !/おねが|よろし|ありがと|ください|です|ます|ごちゅう|もうし|それ|こちら|いちまい|にまい/.test(said)) k.kana = said;
  }

  // 名前の一部しか読めていないお子さまは、名前を空けておく
  for (const k of kids) {
    const half = k.name ? halfName(rest, k.at, k.name) : null;
    if (!half) continue;
    k.half = half;
    delete k.name;
    delete k.kana;
  }

  // クラス：名前の前にあるもの。なければ、名前のすぐ後ろの（　）の中。1人だけなら文全体から
  const setClass = (k: Kid, c: (typeof mentions)[number]) => {
    k.grade = c.grade;
    if (c.className) k.className = c.className;
    k.classAt = c.at;
    k.classWord = c.word;
    k.from = Math.min(k.from, c.at);
  };
  for (const [i, k] of kids.entries()) {
    const prev = kids[i - 1];
    const own = mentions.find((c) => c.at === k.classAt);
    if (own) setClass(k, own);
    else if (!revisedClass && kids.length > 1) {
      const before = mentions.filter((c) => c.at < k.at && c.at > (prev?.at ?? -1) && !rest.slice(c.end, k.at).includes("\n")).at(-1);
      const next = kids[i + 1]?.at ?? rest.length;
      const after = mentions.find((c) => c.at > k.at && c.at < next && /^[^\n]{0,30}[(]\s*$/.test(rest.slice(k.at + (k.name?.length ?? 0), c.at)));
      if (before ?? after) setClass(k, (before ?? after)!);
    } else if (!revisedClass && kinds.length === 1) setClass(k, mentions.find((c) => c.className) ?? mentions[0]);
  }
  if (kids.length === 0) {
    const k: Kid = { quantities: {}, at: 0, from: 0, classAt: null };
    if (!revisedClass && kinds.length === 1) setClass(k, mentions.find((c) => c.className) ?? mentions[0]);
    k.from = 0;
    kids.push(k);
  }
  for (const k of kids) if (!k.name && !k.half && k.classAt !== null) k.half = unreadName(rest.slice(mentions.find((c) => c.at === k.classAt)?.end ?? rest.length)) ?? undefined;
  if (revisedClass) asks.push(`クラス（言い直しがあります：${kinds.map((x) => `「${x}」`).join("")}）`);
  else if (kinds.length > new Set(kids.filter((k) => k.grade).map((k) => `${k.grade}${k.className ?? ""}`)).size) asks.push(`お子さまは${kids.length}人で合っているか（クラスが ${kinds.map((x) => `「${x}」`).join("")} と${kinds.length}つ出てきます）`);
  else if (kids.length === 1 && /双子|ふたご|きょうだい|兄弟|姉妹|上の子|下の子|(?:2|二)人(?!目)|弟|(?<!従)妹/.test(rest)) asks.push("お子さまは1人で合っているか（きょうだいのことが書いてあります）");

  // 注文者：「母 ◯◯」「注文者：◯◯」、「◯◯さん（母）」、電話番号のすぐ前の名前。違う名前が2つ出てきたら決めない
  const childNames = kids.map((k) => k.name?.replace(/\s/g, "") ?? "").filter(Boolean);
  const buyers: { name: string; word: string }[] = [];
  /** 一部だけしか読めなかった注文者の名前 */
  let halfBuyer: string | null = null;
  const addBuyer = (m: RegExpMatchArray, word = m[0]) => {
    const n = m[1].trim();
    const half = halfName(rest, m.index! + m[0].indexOf(m[1]), m[1].trimEnd());
    if (half) {
      halfBuyer ??= half;
      return;
    }
    if (!childNames.includes(n.replace(/\s/g, "")) && !buyers.some((b) => b.name.replace(/\s/g, "") === n.replace(/\s/g, ""))) buyers.push({ name: n, word: word.replace("☎", "").trim() });
  };
  for (const m of rest.matchAll(new RegExp(`${FAMILY}\\s*(?:は|の|:|・)?\\s*(?:お?名前は|お?名前:)?\\s*(${LABELED})`, "gu"))) addBuyer(m);
  for (const m of rest.matchAll(new RegExp(`${START}(${NAME})\\s*(?:さん|様)?\\s*[(]\\s*(?:お?母|お?父|祖母|祖父|保護者|おばあ|おじい|ママ|パパ)[^)]{0,4}[)]`, "gu"))) addBuyer(m);
  // 「注文者 AIテスト 雪子」のように、だれかは書いてあって読み切れないときは、ほかの所の名前で埋めない
  if (buyers.length === 0 && !halfBuyer) {
    const kanaBuyer = `${HIRA}{2,6}[ ]?${HIRA}{2,6}?`;
    for (const m of rest.matchAll(new RegExp(`(?:${FAMILY}|お?名前)\\s*(?:は|の|が|:|・)?\\s*(${kanaBuyer})\\s*(?:さん|様|さま)`, "gu"))) if (!/^(?:さん|さま|の|が|は|から|より)/.test(m[1])) addBuyer(m);
    if (buyers.length === 0) for (const m of rest.matchAll(new RegExp(`(?:注文者|注文した人|申込者|依頼主|お?名前)\\s*(?:は|:)\\s*(${kanaBuyer})(?=[\\s、。,(]|$)`, "gu"))) addBuyer(m);
  }
  if (buyers.length === 0 && !halfBuyer) for (const m of rest.matchAll(new RegExp(`${START}(${NAME})\\s*(?:さん|様|さま)?\\s*(?:[(]\\d{2}[)])?\\s*[/、:]?\\s*(?:お?(?:携帯|電話番号|電話|TEL|連絡先))?\\s*(?:は|が|:)?\\s*☎`, "giu"))) addBuyer(m);
  if (buyers.length === 0 && !halfBuyer) {
    // お子さまと同じ名字の、もう1つの名前
    const family = childNames[0]?.slice(0, 2) ?? "";
    if (/^\p{Script=Han}{2}$/u.test(family)) for (const m of rest.matchAll(new RegExp(`(?<!\\p{Script=Han})(${family}[ ]?${HAN}{1,3})${END}(?!\\s*(?:くん|ちゃん|君))`, "gu"))) if (!childNames.some((n) => n.startsWith(m[1].replace(/\s/g, "")))) addBuyer(m, `${m[1]}（お子さまと同じ名字なので）`);
  }
  if (buyers.length === 0 && !halfBuyer) for (const m of rest.matchAll(new RegExp(FAMILY, "gu"))) halfBuyer ??= unreadName(rest.slice(m.index + m[0].length));
  if (buyers.length === 1) {
    draft.buyerName = buyers[0].name;
    sources["注文者"] = buyers[0].word;
  } else if (buyers.length === 0 && halfBuyer) asks.push(`注文者のお名前（「${halfBuyer}」のどこまでがお名前か読み切れないので、入れていません）`);
  else asks.push(buyers.length > 1 ? `注文者のお名前（${buyers.map((b) => `「${b.name}」`).join("")} が出てきます）` : new RegExp(FAMILY, "u").test(rest) ? "注文者のお名前（だれの保護者かしか書いてありません）" : "注文者のお名前");

  // 枚数：お子さまごとの範囲の中だけを見る。だれの・どの数か決められないときは、全員分を空けておく
  const many = kids.length > 1;
  const whos = kids.map((_, i) => (many ? `（${i + 1}人目）` : ""));
  // 「全部で3枚」「合計2枚」は、最後の確かめに使う（枚数そのものとしては読まない）
  const totals = [...new Set([...rest.matchAll(TOTAL)].map((m) => Number(m[1])))];
  const body = rest.replace(TOTAL, (m) => " ".repeat(m.length));
  const parts = kids.map((k, i) => body.slice(many ? k.from : 0, many && i + 1 < kids.length ? kids[i + 1].from : undefined));
  const all = readQuantities(body);
  const unsureLine = body.split(/[\n。]/).find((l) => UNSURE.test(l) && /DVD|BD|blu-?ray|ブルーレイ|枚/i.test(l));
  const each = /ずつ|各|それぞれ/.test(body);
  const own = parts.map((p) => readQuantities(p));
  let quantities: Quantity[][] | null = own.map((o) => o.list);
  let why = "";
  if (NOT_ORDER.test(rest)) {
    quantities = null;
    why = "新しい注文ではないかもしれないので、枚数は入れていません";
    warnings.push("新しい注文ではないかもしれません（届かない・取り消し・再生できないなど）。注文のことの相談なら、「問い合わせ」に貼ると、その注文を探せます");
  } else if (unsureLine) {
    quantities = null;
    why = `言い直しや前の注文の話があるので、入れていません：「${unsureLine.trim().slice(0, 40)}」`;
  } else if (!many && all.extra.length > 0) {
    quantities = null;
    why = `枚数がいくつか書いてあるので、入れていません：「${unsureOf(rest)}」`;
  } else if (many) {
    const stray = readQuantities(body.slice(0, kids[0].from));
    const shared = new Set(all.list.map((q) => `${q.media}${q.n}`)).size === all.list.length ? all.list : [];
    // 「運動会のDVDで、年長の蓮くんが1枚と、年少の結衣ちゃんが1枚」：種類を先に1つだけ言い、あとは人ごとに枚数だけ
    const only = stray.list.length === 1 && stray.list[0].n === null && stray.extra.length === 0 && own.every((o) => o.list.length === 0 && o.extra.length === 1) ? stray.list[0] : null;
    if (each && all.extra.length === 0 && own.filter((o) => o.list.length > 0).length <= 1) quantities = kids.map(() => shared);
    else if (only) quantities = own.map((o) => [{ media: only.media, n: Number(/\d+/.exec(o.extra[0])![0]), word: `${only.word}${o.extra[0]}` }]);
    else if (own.some((o) => o.list.length === 0 || o.extra.length > 0) || stray.list.length > 0) {
      quantities = null;
      why = "だれが何枚か、文からは決められないので、入れていません";
    }
  }
  if (quantities && totals.length > 0) {
    // 「DVDを全部で2枚」：種類が1つだけで枚数が書いてなければ、全部の数がその枚数
    if (totals.length === 1 && quantities.length === 1 && quantities[0].length === 1 && quantities[0][0].n === null) quantities[0][0] = { ...quantities[0][0], n: totals[0], word: `${quantities[0][0].word} 全部で${totals[0]}枚` };
    const sum = quantities.flat().reduce((n, x) => n + (x.n ?? 1), 0);
    if (totals.length > 1 || sum !== totals[0]) {
      quantities = null;
      why = `「全部で${totals.join("枚」「")}枚」と、読み取れた枚数（${sum}枚）が合わないので、入れていません`;
    }
  }
  if (!quantities) asks.push(`商品（DVDかBlu-rayか）と枚数（${why}）`);

  kids.forEach((k, i) => {
    const who = whos[i];
    if (k.grade) {
      sources[`クラス${who}`] = k.classWord ?? k.grade;
      if (!ctx.grades.includes(k.grade)) warnings.push(`${k.grade}は、この行事の対象ではありません${who}`);
    }
    if ((!k.grade || !k.className) && !revisedClass) asks.push(`お子さまの${!k.grade ? "学年とクラス" : "クラス"}${who}`);
    if (k.name) sources[`お子さま${who}`] = k.kana ? `${k.name}（${k.kana}）` : k.name;
    else asks.push(`お子さまのお名前${k.half ? `（「${k.half}」のどこまでがお名前か読み切れないので、入れていません）` : ""}${who}`);
    if (!k.kana) {
      if (k.name && isKana(k.name)) k.kana = k.name;
      else asks.push(`お子さまのふりがな${who}`);
    }
    const q = quantities?.[i] ?? [];
    for (const x of q) {
      const media = x.media === "dvd" ? "DVD" : "Blu-ray";
      if (x.n === null) asks.push(`${media}の枚数（書いてないので、1枚にしてあります）${who}`);
      const p = ctx.products.filter((y) => y.media === x.media && (y.grades.length === 0 || (k.grade !== undefined && y.grades.includes(k.grade))));
      if (p.length === 1) {
        k.quantities[p[0].id] = Math.min(x.n ?? 1, 20);
        sources[`枚数${who}`] = [sources[`枚数${who}`], x.word].filter(Boolean).join("、");
        if (x.n !== null && x.n > 5) warnings.push(`枚数が ${x.n} 枚と多めです${who}`);
      } else if (p.length > 1) asks.push(`${media}が2種類以上あります。どれかを選んでください${who}`);
      else warnings.push(`${media}は、この行事${k.grade ? `の${k.grade}` : ""}では売っていません${who}`);
    }
    if (quantities && q.length === 0) asks.push(`商品（DVDかBlu-rayか）と枚数${who}`);
  });
  draft.children = kids.slice(0, 6).map(({ grade, className, name, kana, quantities: q }) => ({ ...(grade ? { grade } : {}), ...(className ? { className } : {}), ...(name ? { name } : {}), ...(kana ? { kana } : {}), quantities: q }));
  if (kids.length > 6) warnings.push("お子さまが6人より多いので、7人目からは入れていません。注文を分けてください");
  // 同じことを2回聞かない
  const unused = unusedWords(text, [...Object.values(sources), ...kids.flatMap((k) => [k.name, k.kana, k.className]), ctx.event?.schoolName, ctx.event?.name, ...(ctx.schools ?? []).map((x) => x.name), ...phones, ...places].filter((w): w is string => Boolean(w)));
  return { draft, sources, asks: [...new Set(asks)], warnings: [...new Set(warnings)], ...(unused.length ? { unused } : {}), by: "rules" };
}

/** どの欄にも使わなかった言葉（「1/15まで留守」「サンライズ福井」）。黙って捨てず、画面に出して人が決める */
export function unusedWords(text: string, used: string[]): string[] {
  const key = (v: string) => spoken(flat(v)).replace(/[\s()・「」:]/g, "");
  const known = [...new Set(used.flatMap((w) => [w, ...w.split(/[、（(）)\s]/)]).map(key).filter(Boolean))].sort((a, b) => b.length - a.length);
  const out: string[] = [];
  /** 欄に入れた言葉を取り除いた残り */
  const without = (line: string) => [...known, ...EVENT_WORDS].reduce((left, w) => left.split(w).join(" "), key(line));
  const unread = (line: string) => {
    const left = without(line)
      .replace(/DVD|BD|blu-?ray|ブルーレイ|ブルレイ|メールアドレス|メール|アドレス|TEL|FAX|コンビニ|クラス|フルネーム|ディスク/gi, " ")
      .replace(/(?:全部で|合計|合わせて|計)?(?:\d{1,2}|[一二三四五六七八九十]+)(?:枚|本|つ|セット|人|名)(?:ずつ|目)?|[1-6]年(?:生|\d{1,2}組)?|年[少中長](?:さん|児)?|\d{1,2}組|〒?\d{3}-\d{4}|0\d{1,4}-\d{1,4}-\d{3,4}|\d{1,3}(?:,\d{3})*円/g, " ")
      .replace(/注文者?|申し?込み?(?:書|者)?|依頼|電話(?:番号)?|携帯|連絡先?|番号|住所|郵便|郵送|振込|振り込み|銀行|現金|集金|支払い?|払込票|受け?取り?|受け?渡し?|渡し|希望|確認|復唱|名前|氏名|保護者|母親?|父親?|祖母|祖父|兄弟?|姉妹?|弟|妹|孫|息子|娘|子供|双子|枚数|商品|届け?先?|送り?先?|送料|自宅|家|方法|学校|小学校|中学校|幼稚園|保育園|園|組|年度|今回|以上|承り?|了解|願い?|頂け?|致し|申し?|思い?|場合|分|用|様|君|氏|受付|担当|本日|先ほど|先程/g, " ")
      .replace(/[ぁ-んー\-/~〜.,☎〒→%*×x&+=<>\[\]…]/g, " ")
      .trim();
    // 漢字・カタカナ・数字のまとまりが2文字以上残ったら、読んでいない言葉があるとみなす
    return /[\p{Script=Han}\p{Script=Katakana}\d]{2,}/u.test(left);
  };
  for (const sentence of spoken(flat(text)).split(/[\s。!?！？]/)) {
    const parts = sentence.split("、");
    parts.forEach((line, i) => {
      if (!unread(line)) return;
      // 「1/15まで留守なので、そのあとに届けてほしい」は、理由だけ出しても何をすればよいか分からない。欄に入れた言葉のない続きは、つなげて出す
      const next = parts[i + 1]?.trim();
      const joined = next && /(?:ので|から|ため|たら|れば|けど|けれど|が|て)$/.test(line.trim()) && !unread(next) && without(next) === key(next) && !/\d/.test(next);
      out.push((joined ? `${line.trim()}、${next}` : line.trim()).slice(0, 60));
    });
  }
  return [...new Set(out)].slice(0, 5);
}

/** 枚数の書いてある行を短く */
function unsureOf(rest: string): string {
  return (rest.split(/[\n。]/).filter((l) => /\d\s*枚/.test(l)).join(" ") || rest).trim().slice(0, 40);
}
