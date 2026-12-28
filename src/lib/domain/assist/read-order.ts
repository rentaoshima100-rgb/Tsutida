// 電話のメモ・申込書の文から、代理注文の欄を埋める（AI なしの読み取り）

import { normalizePhone, normalizePostalCode } from "../contact";
import { isKana } from "../kana";
import type { SchoolKind } from "../status";
import { findClass, flat } from "./read-common";
import type { OrderDraft, ReadResult, Sources } from "./types";

export type OrderContext = {
  schoolKind: SchoolKind;
  /** 行事の対象の学年 */
  grades: string[];
  classes: { grade: string; name: string }[];
  products: { id: string; label: string; media: string; grades: string[] }[];
  /** null：選べる */
  fixedDelivery: "school" | "mail" | null;
};

const HONOR = "(?:くん|君|ちゃん|さん|様|さま)";
const FAMILY = "(?:お?母さん|お?父さん|母親|父親|(?<!祖父|祖)母(?!校|国)|(?<!祖)父(?!兄|母)|保護者(?!会)|祖母|祖父(?!母)|おばあちゃん|おじいちゃん|おばあさん|おじいさん|注文者|申込者|申込み者|お名前|氏名)";
const NAME = "[\\p{Script=Han}々ヶ]{1,4}[ ]?[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}々ーヶ]{1,6}";

function mediaOf(word: string): "dvd" | "bluray" {
  return /dvd/i.test(word) ? "dvd" : "bluray";
}

/** 名前の前にくっついたクラス（「2組の」「ばら組 」）を外す */
function tidyChild(raw: string): string {
  return raw.replace(/^.*[組年](?:生)?(?:の|\s)*/u, "").replace(/^の\s*/, "").trim();
}

type Quantity = { media: "dvd" | "bluray"; /** null：枚数が書いてない */ n: number | null; word: string };
const NOT = "(?:いらな|要らな|いりません|不要|なし|やめ|じゃな|ではな|でなく|でなくて|見れな|見られな|見(?:ら)?れん|見えな|再生でき|使えな|使わな|持って(?:い)?な|ありません|の違い|違いを|キャンセル|取り消|無理)";
const KANJI_NUM: Record<string, string> = { 一: "1", 二: "2", 三: "3", 四: "4", 五: "5", 六: "6", 七: "7", 八: "8", 九: "9", 十: "10" };

/**
 * 「DVD2枚」「BD 1」「2枚DVD」「両方1枚ずつ」「3000円×2枚」を読む。
 * 「DVDはいらない」「DVD1枚じゃなくて」は外す。枚数が書いてなければ null（呼ぶ側で「聞くこと」に出す）
 */
function readQuantities(raw: string): Quantity[] {
  // 漢数字の枚数を数字に。値段は枚数と間違えないよう外す（「3000円×2枚」の 2 は残す）
  const t = raw.replace(/([一二三四五六七八九十])\s*(枚|本)/g, (_, k: string, u: string) => `${KANJI_NUM[k]}${u}`).replace(/¥?\s*\d[\d,]*\s*円/g, " ").replace(/2\s*枚(目|め)(以降|から)?/g, " ");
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
      usedTo = g.end + phrase.length;
      return;
    }
    const behind = /^[^\d。]{0,12}?(?:x|×|\*)?\s*(\d{1,2})(?!\d|年|月|\/|組|時|-)\s*(枚|本|つ|セット)?/i.exec(after);
    const front = /(\d{1,2})\s*(?:枚|本)(?:ずつ)?\s*(?:の)?\s*$/.exec(t.slice(usedTo, g.at));
    let n: number | null = null;
    let word = g.word;
    if (behind && (behind[2] || behind[0].trim().length <= 5)) {
      n = Number(behind[1]);
      word = `${g.word}${behind[0]}`;
      usedTo = g.end + behind[0].length;
    } else if (front) {
      n = Number(front[1]);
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
  return (["dvd", "bluray"] as const).filter((m) => got.has(m) && !off.has(m)).map((media) => ({ media, n: got.get(media)!.n, word: got.get(media)!.changed ? `${got.get(media)!.word}（あとに書いてある方）` : got.get(media)!.word }));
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

export function readOrderMemo(text: string, ctx: OrderContext): ReadResult<OrderDraft> {
  const t = flat(text);
  const draft: OrderDraft = { children: [] };
  const sources: Sources = {};
  const asks: string[] = [];
  const warnings: string[] = [];

  // 連絡先
  let rest = t;
  const email = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.exec(t)?.[0];
  if (email) {
    draft.buyerEmail = email.toLowerCase();
    sources["メールアドレス"] = email;
    rest = rest.replace(email, " ");
  }
  // 〒の付いた番号を先に外してから、電話番号を全部読む（2つ目の電話番号を、郵便番号と間違えない）
  const marked = /〒\s*(\d{3})\s?-?\s?(\d{4})(?!\d)/.exec(rest)?.[0];
  if (marked) rest = rest.replace(marked, " 〒 ");
  const phones = [...rest.matchAll(/(?<![\d-])0\d{1,4}[-(\s]?\d{1,4}[-)\s]?\d{3,4}(?![\d-])/g)].map((m) => m[0]).filter((w) => normalizePhone(w));
  if (phones.length) {
    draft.buyerPhone = phones[0].trim();
    sources["電話番号"] = phones[0].trim();
    if (phones.length > 1) warnings.push(`電話番号が${phones.length}つあります。はじめの ${phones[0].trim()} を入れました。ほかの番号（${phones.slice(1).map((w) => w.trim()).join("、")}）は、必要なら「メモ」に書いてください`);
    for (const w of phones) rest = rest.replace(w, " 、 ");
  } else asks.push("電話番号");
  const postalWord = marked ?? /(?<![\d-])(\d{3})\s?-\s?(\d{4})(?![\d-])/.exec(rest)?.[0];
  if (postalWord && normalizePostalCode(postalWord.replace(/[〒\s]/g, ""))) {
    draft.postalCode = postalWord.replace(/[〒\s]/g, "");
    sources["郵便番号"] = draft.postalCode;
    rest = rest.replace(postalWord, " ");
  }
  const CITY = "(?:(?:東京都|北海道|京都府|大阪府|\\p{Script=Han}{2,3}県)\\s?)?[\\p{Script=Han}\\p{Script=Hiragana}ヶ]{1,6}?(?:市|区|郡)";
  const BUILDING = "(?:\\s?[^\\s、,\\d]{0,12}(?:ハイツ|マンション|コーポ|荘|アパート|ビル|メゾン|レジデンス|ハウス)[^\\s、,]{0,14}(?:\\s?\\d{2,4}(?:号室?)?)?)?";
  const full = new RegExp(`${CITY}[^\\s、,\\d]{0,24}\\d[\\d-]*(?:丁目\\s?[\\d-]*)?(?:番地?の?[\\d-]*)?号?(?:の\\d+)?${BUILDING}`, "u").exec(rest)?.[0];
  const partial = full ? undefined : new RegExp(`${CITY}[^\\s、,\\d]{0,24}`, "u").exec(rest)?.[0];
  const address = (full ?? partial)?.replace(/^(?:住所|届け?先|送り?先)?(?:は|:)?\s*/, "");
  if (address) {
    draft.address = address.trim();
    sources["住所"] = address.trim();
    if (!full) asks.push("住所の番地");
    rest = rest.replace((full ?? partial)!, " ");
  }

  // 受け取りと支払い（打ち消した言葉は外す。2つ残ったら、決めずに聞く）
  const ways = chosen(rest, { mail: /郵送|自宅(?:へ|に)|送って|宅配/g, school: /学校(?:で|渡し|受け?取り?)|園(?:で|渡し|受け?取り?)/g });
  if (ctx.fixedDelivery) draft.deliveryMethod = ctx.fixedDelivery;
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

  // 注文者（母・父・注文者のあとの名前）
  const buyer = new RegExp(`${FAMILY}\\s*(?:は|の|:|：)?\\s*(?:お?名前は)?\\s*(${NAME})`, "u").exec(rest);
  if (buyer) {
    draft.buyerName = buyer[1].replace(new RegExp(`${HONOR}$`, "u"), "").trim();
    sources["注文者"] = buyer[0].trim();
    rest = `${rest.slice(0, buyer.index)} ${rest.slice(buyer.index + buyer[0].length)}`;
  }

  // お子さま：名前（敬称つき、またはクラスのすぐ後ろ）とふりがな
  type Kid = OrderDraft["children"][number] & { at: number };
  const kids: Kid[] = [];
  const nameRe = new RegExp(`(${NAME}|[\\p{Script=Hiragana}\\p{Script=Katakana}ー]{2,8})\\s*(?:[(（]\\s*([ぁ-んァ-ヶー\\s]{2,30})\\s*[)）])?\\s*${HONOR}\\s*(?:[(（]\\s*([ぁ-んァ-ヶー\\s]{2,30})\\s*[)）])?`, "gu");
  for (let m = nameRe.exec(rest); m; m = nameRe.exec(rest)) {
    const name = tidyChild(m[1]);
    if (!name || new RegExp(FAMILY, "u").test(name) || /[組年]$/.test(name) || name === draft.buyerName) continue;
    // 敬称のあとに、かっこなしで書いたふりがな（「りこちゃん かとうりこ」）
    const loose = /^\s*([ぁ-んー]{4,16})(?=[\s、。\n]|$)/u.exec(rest.slice(m.index + m[0].length))?.[1];
    const tail = /[ぁ-んー]+$/u.exec(name)?.[0] ?? "";
    kids.push({ name, kana: (m[2] ?? m[3] ?? (loose && loose.endsWith(tail) ? loose : undefined))?.trim(), quantities: {}, at: m.index });
  }
  if (kids.length === 0) {
    // 敬称がないとき：「6年2組 中村さくら（なかむらさくら）」
    const cls = new RegExp(`(?:組|年[長中少])\\s*[)）]?\\s*(${NAME})\\s*(?:[(（]\\s*([ぁ-んァ-ヶー\\s]{2,30})\\s*[)）])?`, "gu");
    for (let m = cls.exec(rest); m; m = cls.exec(rest)) if (!/[組枚円]$/.test(m[1])) kids.push({ name: tidyChild(m[1]), kana: m[2]?.trim(), quantities: {}, at: m.index });
  }
  // 注文者：「母」などの言葉がなくても、お子さまと同じ名字のもう1つの名前があれば、その人にする
  if (!draft.buyerName) {
    const kid = kids[0]?.name?.replace(/\s/g, "") ?? "";
    const family = kid.slice(0, 2);
    const same = /^\p{Script=Han}{2}$/u.test(family) ? [...rest.matchAll(new RegExp(`(?<!\\p{Script=Han})${family}[ ]?\\p{Script=Han}{1,3}(?!\\p{Script=Han}|[ぁ-ん]*(?:くん|ちゃん|君))`, "gu"))].map((m) => m[0]).filter((n) => !kids.some((k) => k.name?.replace(/\s/g, "").startsWith(n.replace(/\s/g, "")))) : [];
    if (same.length === 1) {
      draft.buyerName = same[0].trim();
      sources["注文者"] = `${same[0].trim()}（お子さまと同じ名字なので）`;
    } else asks.push(new RegExp(FAMILY).test(rest) ? "注文者のお名前（だれの保護者かしか書いてありません）" : "注文者のお名前");
  }
  if (kids.length === 0) kids.push({ quantities: {}, at: 0 });
  // それぞれのお子さまの近くにあるクラスと枚数を読む
  const starts = kids.map((k) => k.at);
  const common = readQuantities(rest);
  kids.forEach((k, i) => {
    // 前のお子さまの行より後ろから、次のお子さまの前まで
    const lineStart = rest.lastIndexOf("\n", k.at - 1) + 1;
    const from = i === 0 ? 0 : Math.max(lineStart, starts[i - 1] + (kids[i - 1].name?.length ?? 0));
    const nextLine = i + 1 < kids.length ? Math.max(rest.lastIndexOf("\n", starts[i + 1] - 1), k.at + (k.name?.length ?? 0)) : rest.length;
    const near = rest.slice(from, nextLine > k.at ? nextLine : undefined);
    const cls = findClass(near, ctx.schoolKind, ctx.classes) ?? (kids.length === 1 ? findClass(rest, ctx.schoolKind, ctx.classes) : null);
    const who = kids.length > 1 ? `（${i + 1}人目）` : "";
    if (cls) {
      k.grade = cls.grade;
      if (cls.className) k.className = cls.className;
      sources[`クラス${who}`] = cls.word;
      if (!ctx.grades.includes(cls.grade)) warnings.push(`${cls.grade}は、この行事の対象ではありません${who}`);
    }
    if (!k.grade || !k.className) asks.push(`お子さまの${!k.grade ? "学年とクラス" : "クラス"}${who}`);
    if (k.name) sources[`お子さま${who}`] = k.kana ? `${k.name}（${k.kana}）` : k.name;
    else asks.push(`お子さまのお名前${who}`);
    if (!k.kana) {
      if (k.name && isKana(k.name)) k.kana = k.name;
      else asks.push(`お子さまのふりがな${who}`);
    }
    const own = readQuantities(near);
    const each = /ずつ|各|それぞれ/.test(rest);
    const q = own.length ? own : kids.length === 1 || each ? common : [];
    for (const x of q) if (x.n === null) asks.push(`${x.media === "dvd" ? "DVD" : "Blu-ray"}の枚数（書いてないので、1枚にしてあります）${who}`);
    for (const x of q) {
      const p = ctx.products.filter((y) => y.media === x.media && (y.grades.length === 0 || (k.grade !== undefined && y.grades.includes(k.grade))));
      if (p.length === 1) {
        k.quantities[p[0].id] = Math.min(x.n ?? 1, 20);
        sources[`枚数${who}`] = [...new Set([...(sources[`枚数${who}`] ? [sources[`枚数${who}`]] : []), x.word])].join("、");
        if (x.n !== null && x.n > 5) warnings.push(`枚数が ${x.n} 枚と多めです${who}`);
      } else if (p.length > 1) asks.push(`${x.media === "dvd" ? "DVD" : "Blu-ray"}が2種類以上あります。どれかを選んでください${who}`);
      else warnings.push(`${x.media === "dvd" ? "DVD" : "Blu-ray"}は、この行事${k.grade ? `の${k.grade}` : ""}では売っていません${who}`);
    }
    if (Object.keys(k.quantities).length === 0 && q.length === 0) asks.push(`商品（DVDかBlu-rayか）と枚数${who}`);
  });
  draft.children = kids.slice(0, 6).map(({ at: _at, ...k }) => k);
  if (kids.length > 6) warnings.push("お子さまが6人より多いので、7人目からは入れていません。注文を分けてください");
  // 同じことを2回聞かない
  return { draft, sources, asks: [...new Set(asks)], warnings: [...new Set(warnings)], by: "rules" };
}
