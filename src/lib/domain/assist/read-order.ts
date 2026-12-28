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
const FAMILY = "(?:お?母さん|お?父さん|母親|父親|母|父|保護者|祖母|祖父|おばあちゃん|おじいちゃん|おばあさん|おじいさん|注文者|申込者|申込み者|お名前|氏名)";
const NAME = "[\\p{Script=Han}々ヶ]{1,4}[ ]?[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}々ーヶ]{1,6}";

function mediaOf(word: string): "dvd" | "bluray" {
  return /dvd/i.test(word) ? "dvd" : "bluray";
}

/** 名前の前にくっついたクラス（「2組の」「ばら組 」）を外す */
function tidyChild(raw: string): string {
  return raw.replace(/^.*[組年](?:生)?(?:の|\s)*/u, "").replace(/^の\s*/, "").trim();
}

/** 「DVD2枚」「BD 1」「両方1枚ずつ」 */
function readQuantities(t: string): { media: "dvd" | "bluray"; n: number; word: string }[] {
  const out: { media: "dvd" | "bluray"; n: number; word: string }[] = [];
  const both = /(?:DVD\s*(?:と|・|\/|も)\s*(?:blu-?ray|ブルーレイ|BD)(?:も)?|両方|どっちも|どちらも)\s*(?:を)?\s*(?:(?:各|それぞれ)\s*)?(\d{1,2})?\s*(?:枚|本|つ)?/i.exec(t);
  if (both) {
    const n = Number(both[1] ?? 1);
    return [{ media: "dvd", n, word: both[0].trim() }, { media: "bluray", n, word: both[0].trim() }];
  }
  const re = /(DVD|blu-?ray|ブルーレイ|ブルレイ|(?<![A-Za-z])BD(?![A-Za-z]))\s*(?:を|が|は|:|：|x|×|\*)?\s*(?:(\d{1,2})(?!\d|円|,)\s*(?:枚|本|つ)?)?/gi;
  for (let m = re.exec(t); m; m = re.exec(t)) {
    const media = mediaOf(m[1]);
    if (out.some((o) => o.media === media)) continue;
    out.push({ media, n: m[2] ? Number(m[2]) : 1, word: m[0].trim() });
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
  const phoneWord = /(?<![\d-])0\d{1,4}[-(\s]?\d{1,4}[-)\s]?\d{3,4}(?![\d-])/.exec(rest)?.[0];
  const phone = phoneWord ? normalizePhone(phoneWord) : null;
  if (phone) {
    draft.buyerPhone = phoneWord!.trim();
    sources["電話番号"] = phoneWord!.trim();
    rest = rest.replace(phoneWord!, " ");
  } else asks.push("電話番号");
  const postalWord = /〒?\s*(?<!\d)(\d{3})\s?-\s?(\d{4})(?!\d)/.exec(rest)?.[0];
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

  // 受け取りと支払い
  const mail = /郵送|自宅(へ|に)|送って|宅配/.exec(rest);
  const hand = /学校(で|渡し|受け?取り?)|園(で|渡し|受け?取り?)/.exec(rest);
  if (ctx.fixedDelivery) draft.deliveryMethod = ctx.fixedDelivery;
  else if (mail || (address && !hand)) {
    draft.deliveryMethod = "mail";
    sources["受け取り"] = mail?.[0] ?? "住所があるので郵送";
  } else if (hand) {
    draft.deliveryMethod = "school";
    sources["受け取り"] = hand[0];
  } else asks.push("受け取り方法（学校・園か、郵送か）");
  if (draft.deliveryMethod === "mail" && (!address || !draft.postalCode)) asks.push(!address && !draft.postalCode ? "送り先の郵便番号と住所" : !address ? "送り先の住所" : "送り先の郵便番号");
  const pay = /(コンビニ|払込票)|(銀行|振り?込み?|振込)|(現金|集金)/.exec(rest);
  if (pay) {
    draft.paymentMethod = pay[1] ? "konbini" : pay[2] ? "bank_transfer" : "cash";
    sources["支払い方法"] = pay[0];
    if (draft.paymentMethod === "konbini" && !email) asks.push("メールアドレス（コンビニ払いに必要。なければ銀行振込か現金に変える）");
  } else asks.push("支払い方法");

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
    for (const x of q) {
      const p = ctx.products.filter((y) => y.media === x.media && (y.grades.length === 0 || (k.grade !== undefined && y.grades.includes(k.grade))));
      if (p.length === 1) {
        k.quantities[p[0].id] = x.n;
        sources[`枚数${who}`] = [...new Set([...(sources[`枚数${who}`] ? [sources[`枚数${who}`]] : []), x.word])].join("、");
        if (x.n > 5) warnings.push(`枚数が ${x.n} 枚と多めです${who}`);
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
