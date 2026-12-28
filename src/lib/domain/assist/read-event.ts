// 学校からのメール・LINE・メモから、「行事を作る」の欄を埋める（AI なしの読み取り）。
// 決まり：はっきり書いてあることだけを入れる。2通りに読めるときは入れずに「聞くこと」に出す。
// 黙って間違えるのがいちばん悪い（違う日に公開される・買えない家庭が出る・違う値段で売る）

import { graduatingGrade } from "../grades";
import { formatYen } from "../pricing";
import { MEDIA_LABEL } from "../status";
import { dateInYear, EVENT_WORDS, findDates, findSchool, findTargetGrades, flat, type FoundDate, type SchoolRef } from "./read-common";
import type { EventDraft, ReadResult, Sources } from "./types";

type Media = "dvd" | "bluray";
type Disc = NonNullable<EventDraft["discs"]>[number];
const num = (s: string) => Number(s.replace(/[,，]/g, ""));

// ---- 商品と価格 ------------------------------------------------------------

type DiscRead = { discs: Disc[]; notSold: Media[]; /** 売るのか売らないのか、文から決められないもの */ unsure: { media: Media; word: string }[]; /** 値段が2つ以上書いてあるもの */ clash: Partial<Record<Media, number[]>>; /** 「2枚目の割引なし」と書いてある */ noSecond: boolean; onlyOne: Media | null; words: string[]; warnings: string[]; secondSaid: boolean };

/** 文を前から順に見て、「どの種類の」「1枚目か2枚目からか」を持ちながら、値段を拾う */
export function readDiscs(t: string): DiscRead {
  const re = /(DVD|blu-?ray|ブルーレイ|ブルレイ|BD)|((?:2|二)\s*(?:枚|点|本)\s*(?:目|め))|(締め?切り?(?:の?後|のあと|を過ぎ)|期限の?後|再販売)|(送料|郵送料|郵送費|利用料|手数料|集金|参加費|会費)|(?:¥\s*)?(\d{1,3}(?:,\d{3})+|\d{2,5})\s*円\s*(引|びき|オフ|OFF|割引|安|値引)?|([。\n])/gi;
  const tokens = [...t.matchAll(re)];
  const out: DiscRead = { discs: [], notSold: [], unsure: [], clash: {}, noSecond: /(?:2\s*枚目|二枚目|割引|割り引き)[^。\n円]{0,8}(?:なし|無し|ありません|しない|不要)/.test(t), onlyOne: null, words: [], warnings: [], secondSaid: false };
  const seen = new Set<Media>();
  const price: Partial<Record<Media, number>> = {};
  const second: Partial<Record<Media, number>> = {};
  const seconds: { media: Media[]; amount: number; off: boolean; sticky: boolean }[] = [];
  let cur = new Set<Media>();
  let mode: "first" | "second" | "late" = "first";
  let sticky = false;
  let fee = false;
  let secondCount = 0;
  let lastMedia = -1;
  const setFirst = (amount: number) => {
    if (amount < 300) return;
    for (const m of cur) {
      if (price[m] !== undefined && price[m] !== amount) out.clash[m] = [...new Set([...(out.clash[m] ?? [price[m]]), amount])];
      else price[m] = amount;
    }
  };
  tokens.forEach((m, i) => {
    const at = m.index;
    const end = at + m[0].length;
    if (m[1]) {
      const media: Media = /dvd/i.test(m[1]) ? "dvd" : "bluray";
      const rest = t.slice(end, end + 30).split(/[。\n]/)[0].split(/DVD|blu-?ray|ブルーレイ|BD/i)[0];
      // 「何が」なしなのかを見る。「3,500円 2枚目割引なし」「送料なし」は、売らないという意味ではない
      const no = "(?:いりません|要りません|いらな|要らな|不要|なし(?=[で。、)\\s]|$|に(?!ついて))|無し|やめ|作りません|作らな|作ら(?:なくて|ず)|売りません|売らな|販売しません|販売しな|販売は(?:なし|しな)|扱わな|扱いません|扱いは?な|扱わず|結構です|けっこうです|見送|ありません)";
      if (new RegExp(`^\\s*[)）」]?\\s*(?:版|の方|のほう|の販売|の取り?扱い|の分|については?)?(?:は|も)?[、\\s]?\\s*(?:今回は?|今年は?|特に|もう)?\\s*${no}`).test(rest)) {
        out.notSold.push(media);
        cur = new Set();
        return;
      }
      const phrase = rest.split("、")[0];
      if (!/\d\s*円|\d{3}|割引|送料|予約/.test(phrase) && new RegExp(no).test(phrase)) {
        out.unsure.push({ media, word: `${m[0]}${phrase}`.trim().slice(0, 30) });
        cur = new Set();
        return;
      }
      if (/^\s*(のみ|だけ)/.test(rest)) out.onlyOne = media;
      const joined = lastMedia >= 0 && /^\s*(と|・|\/|、|,|&|や|も|および|及び|or)?\s*$/i.test(t.slice(lastMedia, at));
      cur = joined ? new Set([...cur, media]) : new Set([media]);
      lastMedia = end;
      seen.add(media);
      if (mode === "second" && !sticky) mode = "first";
      // 「DVD3000」のように「円」がないとき
      const bare = /^\s*(?:は|が|を|:)?\s*(\d{1,2},\d{3}|[1-9]\d{3})(?![\d,]*\s*円|\s*[年月/.\-:]|\d)/.exec(t.slice(end, end + 12));
      if (bare && mode === "first") {
        setFirst(num(bare[1]));
        out.words.push(`${m[1]} ${bare[1]}`);
      }
      return;
    }
    if (m[2]) {
      mode = "second";
      secondCount++;
      const next = tokens[i + 1];
      sticky = Boolean(next?.[1]) && /^[^、。\n]{0,6}$/.test(t.slice(end, next.index));
      return;
    }
    if (m[3]) { mode = "late"; return; }
    if (m[4]) { fee = true; return; }
    if (m[7]) {
      mode = "first";
      sticky = false;
      fee = false;
      return;
    }
    const amount = num(m[5]);
    if (fee) { fee = false; return; }
    if (mode === "late") return;
    if (mode === "second") {
      seconds.push({ media: [...cur], amount, off: Boolean(m[6]), sticky });
      out.words.push(`2枚目から ${m[0].trim()}`);
      return;
    }
    if (m[6] || cur.size === 0) return;
    setFirst(amount);
    out.words.push(`${[...cur].map((x) => MEDIA_LABEL[x]).join("・")} ${m[0].trim()}`);
  });

  out.secondSaid = secondCount > 0;
  for (const s of seconds) {
    const all = [...seen];
    const apply = s.sticky || secondCount > 1 ? s.media : s.off || all.length === 1 || s.media.length === all.length ? all : null;
    if (!apply) {
      out.warnings.push(`2枚目からの価格 ${formatYen(s.amount)} が、DVD と Blu-ray のどちらのことか分かりませんでした`);
      continue;
    }
    for (const m of apply) {
      const p = price[m];
      if (p === undefined) continue;
      const v = s.off ? p - s.amount : s.amount;
      if (v <= 0 || v > p) out.warnings.push(`${MEDIA_LABEL[m]}の2枚目からの価格が、うまく計算できませんでした`);
      else second[m] = v;
    }
  }
  out.discs = (["dvd", "bluray"] as const).filter((m) => seen.has(m) && !out.notSold.includes(m) && !out.unsure.some((u) => u.media === m)).map((media) => ({ media, price: out.clash[media] ? null : (price[media] ?? null), secondPrice: out.clash[media] ? null : (second[media] ?? null) }));
  if (out.onlyOne) for (const m of ["dvd", "bluray"] as const) if (m !== out.onlyOne && !seen.has(m) && !out.notSold.includes(m)) out.notSold.push(m);
  return out;
}

// ---- 日付 ------------------------------------------------------------------

/** 日付のすぐ後ろの、曜日と時刻 */
const WT = "\\s*(?:\\(\\s*([月火水木金土日])(?:曜日?)?(?:・祝)?\\s*\\)|の?([月火水木金土日])曜日?)?\\s*(?:(午前|午後|朝|夜)?\\s*(\\d{1,2})\\s*(?::(\\d{2})|時\\s*(?:(\\d{1,2})分|(半))?))?\\s*";
const AFTER = new RegExp(`^${WT}`);
const GAP = new RegExp(`^${WT}(?:から|より|~|〜|-)\\s*$`);
const EVENT = EVENT_WORDS.join("|");
const HELD_AFTER = new RegExp(`^(?:に|から|より)?\\s*(?:行い|行う|行な|行わ|開催|実施|やり|やっ|あり(?:まし|ます)|ある|あっ|でした|撮影|本番)|^\\)?\\s*の?\\s*(?:20\\d{2}年度|令和\\d+年度)?\\s*(?:${EVENT})`);
const HELD_BEFORE = new RegExp(`(?:${EVENT}|開催日|日時|日程|当日|期日|本番)\\s*(?:は|が|を|の日|:)?\\s*[(（:]?\\s*$`);
const SALE_BEFORE = /(販売|受付|受け付け|注文|発売|申し?込み?)(の|は|を)?(開始|期間)?(日)?\s*(は|が|を|:)?\s*$/;
const SALE_AFTER = /^(から|より|に)?\s*(販売|受付|受け付け|注文|発売|スタート|開始|売り)|^(から|より)/;
const END_BEFORE = /(締め?切り?|しめきり|〆切|期限)(日)?\s*(は|が|を|:|の)?\s*$/;
const END_AFTER = /^(まで|締め?切|〆切|が締|しめきり)/;
const OTHER = /(返事|返信|打ち?合わせ|納品|お渡し|届け|届く|発送|支払|振り?込|請求|入金|閉庁|閉園|休み|休業|休校|休園|連休|不在|会議|下見|受け取りま|電話|訪問|伺)/;

type Role = "held" | "sale" | "end" | "other" | "?";
type Spot = FoundDate & { role: Role; weekday: string | null; time: string | null };

function readDates(t: string): { spots: Spot[]; pairs: [number, number][] } {
  const spots: Spot[] = findDates(t).map((d) => {
    const tail = t.slice(d.end, d.end + 30);
    const m = AFTER.exec(tail)!;
    let time: string | null = null;
    if (m[4]) {
      let h = Number(m[4]);
      if ((m[3] === "午後" || m[3] === "夜") && h < 12) h += 12;
      if (h <= 23) time = `${String(h).padStart(2, "0")}:${(m[5] ?? m[6] ?? (m[7] ? "30" : "00")).padStart(2, "0")}`;
    }
    return { ...d, role: "?", weekday: m[1] ?? m[2] ?? null, time };
  });
  const lineOf = (from: number, to: number) => {
    const s = Math.max(t.lastIndexOf("。", from - 1), t.lastIndexOf("\n", from - 1)) + 1;
    const e = [t.indexOf("。", to), t.indexOf("\n", to)].filter((x) => x >= 0);
    return { s, e: e.length ? Math.min(...e) : t.length };
  };
  const pairs: [number, number][] = [];
  const inPair = new Set<number>();
  for (let i = 1; i < spots.length; i++) {
    if (inPair.has(i - 1) || !GAP.test(t.slice(spots[i - 1].end, spots[i].index))) continue;
    inPair.add(i - 1);
    inPair.add(i);
    const { s, e } = lineOf(spots[i - 1].index, spots[i].end);
    // 「12月29日から1月3日まで閉庁日のため」は、販売の期間ではない
    const off = OTHER.test(`${t.slice(Math.max(s, spots[i - 1].index - 14), spots[i - 1].index)}${t.slice(spots[i].end, Math.min(e, spots[i].end + 16))}`);
    spots[i - 1].role = off ? "other" : "sale";
    spots[i].role = off ? "other" : "end";
    if (!off) pairs.push([i - 1, i]);
  }
  spots.forEach((d, i) => {
    if (inPair.has(i)) return;
    const { s, e } = lineOf(d.index, d.end);
    const before = t.slice(Math.max(s, d.index - 18), d.index);
    const after = t.slice(d.end, Math.min(e, d.end + 34)).replace(AFTER, "");
    if (HELD_BEFORE.test(before) || HELD_AFTER.test(after)) d.role = "held";
    else if (OTHER.test(before.slice(-10)) || OTHER.test(after.slice(0, 12))) d.role = "other";
    else if (END_BEFORE.test(before) || END_AFTER.test(after)) d.role = "end";
    else if (SALE_BEFORE.test(before) || SALE_AFTER.test(after)) d.role = "sale";
  });
  return { spots, pairs };
}

const WEEK = ["日", "月", "火", "水", "木", "金", "土"];
const weekdayOf = (iso: string) => WEEK[new Date(`${iso}T00:00:00Z`).getUTCDay()];
const jaDate = (iso: string) => `${Number(iso.slice(0, 4))}年${Number(iso.slice(5, 7))}月${Number(iso.slice(8))}日（${weekdayOf(iso)}）`;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

/** 年の書いてない日に、いちばん自然な年を付ける。base から見て min〜max 日の中にある年を選ぶ */
function pickYear(d: FoundDate, base: string, min: number, max: number): string | null {
  if (d.year) return dateInYear(d, d.year);
  const y = Number(base.slice(0, 4));
  return [y - 1, y, y + 1].map((x) => dateInYear(d, x)).filter((x): x is string => x !== null && daysBetween(base, x) >= min && daysBetween(base, x) <= max).sort((a, b) => Math.abs(daysBetween(base, a)) - Math.abs(daysBetween(base, b)))[0] ?? null;
}

/**
 * 年の書いてない開催日。ふつうは、販売開始・締切の少し前から直後まで。曜日が書いてあれば、曜日の合う年だけにする。
 * 自然な年が1つに決まらないときは null（1年前の日付を黙って入れない）
 */
function heldDate(d: Spot, ctx: { today: string; sale: string | null; end: string | null }): string | null {
  if (d.year) return dateInYear(d, d.year);
  const base = ctx.sale ?? ctx.end;
  const y = Number(ctx.today.slice(0, 4));
  const all = [y - 1, y, y + 1].map((x) => dateInYear(d, x)).filter((x): x is string => x !== null);
  const near = all.filter((x) => (base ? daysBetween(x, base) >= -45 && daysBetween(x, base) <= 200 : daysBetween(ctx.today, x) >= -120 && daysBetween(ctx.today, x) <= 330));
  const fit = d.weekday ? near.filter((x) => weekdayOf(x) === d.weekday) : near;
  return fit.length === 1 ? fit[0] : null;
}

/** 返信メールの下に付いた、前のやりとりを外す。引用しかないときは、そのまま読む */
function withoutQuote(t: string): { fresh: string; quoted: boolean } {
  const cut = /\n\s*(?:-{3,}\s*(?:Original Message|元のメッセージ|転送|Forwarded)|_{5,}\n|On .{5,80} wrote:|(?:20\d{2}年.{3,60}|.{0,60}<[^>\n]+@[^>\n]+>.{0,20}):\s*\n\s*>)/i.exec(t);
  const head = cut && !/Forwarded|転送/i.test(cut[0]) ? t.slice(0, cut.index) : t;
  const fresh = head.split("\n").filter((l) => !/^\s*>/.test(l)).join("\n");
  if (fresh.replace(/\s/g, "").length < 15) return { fresh: t, quoted: false };
  return { fresh, quoted: fresh.length < t.length - 5 };
}

// ---- 行事名 ----------------------------------------------------------------

/** 「秋季大運動会」「修学旅行報告会」のように、行事の言葉の前後に続く字も名前に入れる（学校名・年度・「の」の前は入れない） */
function wholeName(s: string, at: number, word: string): string {
  const after = /^(?:報告会|発表会|音楽会|大会|鑑賞会|交流会|まつり|祭り?|会|展)/u.exec(s.slice(at + word.length))?.[0] ?? "";
  const run = /(?:[\p{Script=Han}\p{Script=Katakana}ー々]{1,8}|(?<=[「『\s\n:(])[ぁ-んー]{2,8}|(?<=[「『])[^「『」』\n]{1,12})$/u.exec(s.slice(Math.max(0, at - 14), at))?.[0] ?? "";
  const before = run.replace(/^.*(?:学校|幼稚園|保育園|保育所|こども園|学園|年度|今年|来年|毎年|昨年|去年|先日|前回|今回|園児|児童|生徒|行事名?|件名|名称|期間|開催|販売|撮影|予定|当日|の)/u, "");
  return `${/^(?:第\d+回|本|今|各|小|中|園|校|全校|全園|[一二三四五六]年)$/.test(before) ? "" : before}${word}${after}`;
}

/** 文に出てくる行事。お礼などで出た前の行事は、ほかに行事があれば外す */
function readEventNames(t: string): { name: string | null; several: string[] } {
  const s = t.replace(/ /g, "");
  const hits = [...s.matchAll(new RegExp([...EVENT_WORDS].sort((a, b) => b.length - a.length).join("|"), "g"))].map((m) => ({ word: wholeName(s, m.index, m[0]), before: s.slice(Math.max(0, m.index - 10), m.index), after: s.slice(m.index + m[0].length, m.index + m[0].length + 24) }));
  // 「秋季大運動会」と「運動会」は同じ行事。長い方を使う
  const uniq = (h: typeof hits) => { const w = [...new Set(h.map((x) => x.word))]; return w.filter((x) => !w.some((y) => y !== x && y.includes(x))); };
  if (uniq(hits).length <= 1) return { name: uniq(hits)[0] ?? null, several: [] };
  const past = (h: (typeof hits)[number]) => /(先日|前回|昨年度?|去年|先月|この前|前)の?$/.test(h.before) || /^(では|の際|のとき|の時|は|の撮影)?[^。\n]{0,12}(お世話にな|ありがとう)/.test(h.after);
  const rest = hits.filter((h) => !past(h));
  if (uniq(rest).length === 1) return { name: uniq(rest)[0], several: [] };
  const disc = rest.filter((h) => /^(の|\([^)]*\)の?)?(DVD|ブルーレイ|BD|ディスク|映像|販売)/i.test(h.after));
  if (uniq(disc).length === 1 && !/[①②③]|(?:^|\n)\s*[・●■◆(]?\s*[12][.)．、:]/.test(t)) return { name: uniq(disc)[0], several: [] };
  return { name: null, several: uniq(rest.length ? rest : hits) };
}

// ---- 全体 ------------------------------------------------------------------

export function readEventNote(text: string, ctx: { schools: SchoolRef[]; schoolId?: string; today: string }): ReadResult<EventDraft> {
  // 返信メールの下に残った、前のやりとりは読まない（古い日付・値段が入ってしまうため）
  const { fresh, quoted } = withoutQuote(flat(text));
  const t = fresh;
  const draft: EventDraft = {};
  const sources: Sources = {};
  const asks: string[] = [];
  const warnings: string[] = [];

  const { name, several } = readEventNames(t);
  const { spots, pairs } = readDates(t);
  const disc = readDiscs(t);
  if (quoted) warnings.push("前のメールの引用は、読んでいません。引用の中に決まったことがあれば、その部分だけを貼ってください");
  if (!name && several.length === 0 && pairs.length === 0 && disc.discs.length === 0 && !spots.some((s) => s.role === "sale")) {
    return { draft: {}, sources: {}, asks: ["行事の案内としては読み取れませんでした。下の欄に、そのまま入力してください"], warnings, by: "rules" };
  }

  // 学校・園
  const found = findSchool(t, ctx.schools) ?? (quoted ? findSchool(flat(text), ctx.schools) : null);
  const school = found?.school ?? ctx.schools.find((s) => s.id === ctx.schoolId) ?? null;
  if (found) {
    draft.schoolId = found.school.id;
    sources["学校・園"] = found.school.name.replace(/\s/g, "").includes(found.word) && found.word.length >= found.school.name.replace(/\s/g, "").length ? found.school.name : `${found.school.name}（文では「${found.word}」）`;
    if (ctx.schoolId && ctx.schoolId !== found.school.id) warnings.push(`文に「${found.word}」とあったので、学校・園を「${found.school.name}」に変えました`);
  } else if (!school) asks.push("どの学校・園か（登録がなければ、先に登録してください）");
  else if (/(小学校|中学校|幼稚園|保育園|保育所|こども園)/.test(t)) asks.push(`学校・園が「${school.name}」で合っているか（文に別の名前が書いてあるかもしれません）`);

  // 1通に2つの行事があるときは、まぜてしまわないよう、日付と名前は入れない
  const multi = several.length > 1 || pairs.length > 1 && new Set(pairs.map(([a, b]) => `${spots[a].month}/${spots[a].day}-${spots[b].month}/${spots[b].day}`)).size > 1;
  if (multi) asks.push(`行事が2つ以上書いてあるようです${several.length ? `（${several.join("・")}）` : ""}。1つずつに分けて貼ってください（日付・価格・対象は入れていません）`);
  if (name && !multi) {
    draft.name = name;
    sources["行事名"] = name;
  } else if (!multi) asks.push(several.length ? `行事の名前（${several.join("・")} が出てきます）` : "行事の名前");

  // 日付
  const show = (label: string, s: Spot, iso: string, time?: string | null) => {
    sources[label] = `${jaDate(iso)}${time ? ` ${time}` : ""}（文では「${s.word}」）`;
    if (s.weekday && s.weekday !== weekdayOf(iso)) warnings.push(`${label}の曜日が合いません。文では「${s.word}（${s.weekday}）」ですが、${jaDate(iso)}です`);
  };
  const same = (list: Spot[]) => new Set(list.map((s) => `${s.month}/${s.day}`)).size;
  const sales = spots.filter((s) => s.role === "sale");
  const ends = spots.filter((s) => s.role === "end");
  let sale: string | null = null;
  let end: string | null = null;
  if (!multi && same(sales) === 1) sale = pickYear(sales[0], ctx.today, -60, 300);
  if (!multi && same(ends) === 1) end = pickYear(ends[0], sale ?? ctx.today, sale ? 0 : -10, 300);
  if (sale && end && sale >= end) {
    warnings.push(`販売開始「${sales[0].word}」が、締切「${ends[0].word}」より後になります。日付を確かめてください`);
    sale = end = null;
  }
  if (sale) {
    draft.saleDate = sale;
    if (sales[0].time) draft.saleTime = sales[0].time;
    show("販売開始", sales[0], sale, sales[0].time);
  } else if (!multi) asks.push(same(sales) > 1 ? "販売をいつから始めるか（日付がいくつかあります）" : "販売をいつから始めるか");
  if (end) {
    draft.deadlineDate = end;
    if (ends[0].time) draft.deadlineTime = ends[0].time;
    show("締切", ends[0], end, ends[0].time);
    if (/^\s*(くらい|ぐらい|ごろ|頃|あたり)/.test(t.slice(ends[0].end, ends[0].end + 6))) warnings.push(`締切が「${ends[0].word}くらい」とあいまいです。日付を決めてください`);
  } else if (!multi) asks.push(same(ends) > 1 ? "締切の日（日付がいくつかあります）" : "締切の日");
  const helds = spots.filter((s) => s.role === "held");
  const loose = spots.filter((s) => s.role === "?");
  const why: string[] = [];
  const heldSpot = multi ? null : same(helds) === 1 ? helds[0] : helds.length === 0 && same(loose) === 1 ? loose[0] : null;
  if (heldSpot) {
    const iso = heldDate(heldSpot, { today: ctx.today, sale, end });
    if (iso) {
      draft.heldOn = iso;
      show("開催日", heldSpot, iso);
      if (heldSpot.role === "?") warnings.push(`「${heldSpot.word}」を開催日として入れました。違えば直してください`);
      else if (!heldSpot.year && !heldSpot.weekday) warnings.push(`開催日の年は書いてないので、${iso.slice(0, 4)}年にしました。違えば直してください`);
    } else why.push(`「${heldSpot.word}${heldSpot.weekday ? `（${heldSpot.weekday}）` : ""}」は、何年のことか決められませんでした`);
  }
  // 使い道の分からない日付が残っていれば、見落としに気づけるように出す
  if (!multi && helds.length > 0 && loose.length > 0) warnings.push(`使い道の分からない日付があります：${[...new Set(loose.map((x) => x.word))].join("、")}`);
  if (!draft.heldOn && !multi) asks.push(why.length ? `開催日（${why[0]}）` : same(helds) > 1 || same(loose) > 1 ? "開催日（日付がいくつかあって、決められませんでした）" : "開催日");

  // 対象
  if (school && !multi) {
    const target = findTargetGrades(t, school.kind);
    const last = graduatingGrade(school.kind);
    const graduation = Boolean(name && /卒業|卒園/.test(name));
    if (target.scope) {
      draft.scope = target.scope;
      draft.grades = target.grades;
      sources["対象"] = `${target.scope === "all" ? "全員" : `${target.grades.join("・")}だけ`}（文では「${target.words.join("」「")}」）`;
    }
    if (target.split) warnings.push(`学年でディスクが分かれているようです（${target.words.join("／")}）。下の「学年でディスクが分かれているとき」で選んでください`);
    if (target.unsure) asks.push(`だれに売るか（「${target.words.join("」「")}」と書いてあって、決められませんでした）`);
    else if (!target.scope) {
      if (last && graduation) {
        draft.scope = "grades";
        draft.grades = [last];
        sources["対象"] = `${last}だけ（${name}なので）`;
      } else asks.push("だれに売るか（全員か、一部の学年か）");
    }
  } else if (!multi) {
    const words = [...new Set([...t.matchAll(/(?:[1-6一二三四五六](?:年生?)?\s*[~〜\-・、から]{1,2}\s*)?[1-6一二三四五六]年生?(?:だけ|のみ)?|年[少中長](?:児|さん)?(?:だけ|のみ)?|卒[業園](?:生|児)(?:だけ|のみ)?|全校|全員|全園児|全学年/g)].map((m) => m[0].trim()))].slice(0, 4);
    asks.push(`だれに売るか（学校・園を選んだあとで決めてください${words.length ? `。文には「${words.join("」「")}」とあります` : ""}）`);
  }

  // 受け取り方法
  const noMail = /郵送(は|も)?\s*(なし|無し|無く|しません|不要|いりません|できません|せず)/.exec(t);
  const mail = noMail ? null : /郵送(?!料|費)|自宅(へ|に)(送|届|お届け|発送)|宅配/.exec(t);
  const hand = /(学校|園|先生|クラス|担任)(で|から|に|を通して)[^。\n]{0,6}(配|渡|お渡し|受け取)|(学校|園)(渡し|配布)|持って(い|行)く/.exec(t);
  // 「園でも郵送でも」「郵送か学校渡し」
  const either = /(?:学校|園)[^。\n]{0,8}?(?:でも|か|または|又は|と|・|\/)\s*(?:ご?自宅へ?の?)?郵送|郵送(?:でも|か|または|又は|と|・|\/)[^。\n]{0,4}?(?:学校|園|手渡し)|どちらでも(?:選|可)|選べる/.exec(t);
  const place = /(?:学校|園)(?:で|に|受|渡|へ)|手渡し|受け?取り/.test(t);
  const unclear = Boolean(mail) !== Boolean(hand) && Boolean(mail) && /(?:お?渡し|受け?取り|受け渡し|配布)[^。\n]{0,10}(?:学校|園)|(?:学校|園)[^。\n]{0,6}(?:受け?取り|渡し|手渡し)/.test(t);
  if (multi) {
    // まぜない
  } else if ((mail && hand) || (either && mail && place)) draft.deliveryMethod = "either";
  else if (unclear) asks.push(`受け取り方法（郵送と、学校・園で渡すことの両方が書いてあります）`);
  else if (mail) draft.deliveryMethod = "mail";
  else if (hand) draft.deliveryMethod = "school";
  if (draft.deliveryMethod) sources["受け取り方法"] = `${{ either: "選べる", mail: "郵送だけ", school: "学校・園で渡すだけ" }[draft.deliveryMethod]}（文では「${[hand?.[0], mail?.[0], noMail?.[0]].filter(Boolean).join("」「")}」）`;
  else if (!unclear && !multi) asks.push("受け取り方法（学校・園で渡すか、郵送か）");

  // 商品と価格
  const tax = /税抜|税別|本体価格|\+\s*税|プラス税/.test(t);
  if (multi) {
    // まぜない
  } else if (tax) asks.push("商品と価格（税抜の値段が書いてあります。税込の値段を入れてください。2枚目からの価格も）");
  else warnings.push(...disc.warnings);
  if (multi || tax) {
    if (tax && !multi) draft.discs = disc.discs.map((d) => ({ media: d.media, price: null, secondPrice: null }));
  } else if (disc.discs.length) {
    draft.discs = disc.discs;
    for (const d of disc.discs) {
      sources[MEDIA_LABEL[d.media]] = d.price === null ? "売る（価格は書いてありません）" : `${formatYen(d.price)}${d.secondPrice !== null ? `、2枚目から ${formatYen(d.secondPrice)}` : ""}`;
      const two = disc.clash[d.media];
      if (two) asks.push(`${MEDIA_LABEL[d.media]}の価格（${two.map(formatYen).join(" と ")} が書いてあります。いつもの価格のままです）`);
      else if (d.price === null) asks.push(`${MEDIA_LABEL[d.media]}の価格（いつもの価格のままです）`);
      if (disc.noSecond) continue;
      if (disc.secondSaid && d.secondPrice === null) asks.push(`${MEDIA_LABEL[d.media]}の2枚目からの価格`);
    }
    if (disc.noSecond) asks.push("2枚目からの割引（「割引なし」と書いてあります。いつもの割引が入っているので、2枚目からの価格を空にしてください）");
    else if (!disc.secondSaid && disc.discs.some((d) => d.price !== null)) warnings.push("2枚目からの割引は書いてなかったので、いつもの割引にしてあります");
    if (disc.discs.length === 1 && disc.notSold.length === 0 && disc.unsure.length === 0) {
      const other = disc.discs[0].media === "dvd" ? "bluray" : "dvd";
      asks.push(`${MEDIA_LABEL[other]}も売るか（文には ${MEDIA_LABEL[disc.discs[0].media]} とだけ書いてあります）`);
    }
  } else asks.push("商品と価格（いつもの価格のままです）");
  if (!multi) for (const u of disc.unsure) asks.push(`${MEDIA_LABEL[u.media]}を売るか（「${u.word}」と書いてあります）`);
  if (disc.notSold.length && !multi) {
    draft.notSold = disc.notSold;
    sources["売らないもの"] = disc.notSold.map((m) => MEDIA_LABEL[m]).join("・");
  }
  const ship = /送料\s*(?:は|:)?\s*(\d{1,3}(?:,\d{3})+|\d{1,5}|無料)\s*円?/.exec(t);
  if (ship) warnings.push(`送料が「${ship[1]}${ship[1] === "無料" ? "" : "円"}」と書いてあります。作ったあとの画面の「送料」で確かめてください`);

  // 収録内容：「演目は〜」「収録内容：〜」の行だけを写す
  const contents = /(?:演目|収録内容|DVDの内容|プログラム)\s*(?:は|:)\s*([^\n]{2,300})/.exec(t);
  if (contents) {
    draft.contents = contents[1].trim();
    sources["収録内容"] = contents[1].trim().slice(0, 30);
  } else asks.push("収録内容（演目など。あとからでも入れられます）");
  return { draft, sources, asks, warnings, by: "rules" };
}
