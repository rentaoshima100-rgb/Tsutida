// 学校からのメール・LINE・メモから、「行事を作る」の欄を埋める（AI なしの読み取り）

import { graduatingGrade } from "../grades";
import { MEDIA_LABEL } from "../status";
import { findDates, findEventWord, findSchool, findTargetGrades, flat, withYear, type SchoolRef } from "./read-common";
import type { EventDraft, ReadResult, Sources } from "./types";

type Disc = NonNullable<EventDraft["discs"]>[number];

const num = (s: string) => Number(s.replace(/[,，]/g, ""));

function readDiscs(t: string): { discs: Disc[]; words: string[]; warnings: string[] } {
  const words: string[] = [];
  const warnings: string[] = [];
  const price: Partial<Record<Disc["media"], number>> = {};
  const seen = new Set<Disc["media"]>();
  const re = /(DVD|blu-?ray|ブルーレイ|ブルレイ|BD)(?:\s*(?:も|と|・|\/|、)\s*(?:DVD|blu-?ray|ブルーレイ|BD))?\s*(?:は|が|を|:|：|も|とも|両方)?\s*(?:税込|税込み)?\s*¥?\s*(?:(\d{1,3}(?:,\d{3})+|\d{3,5})\s*円?)?/gi;
  for (let m = re.exec(t); m; m = re.exec(t)) {
    const media: Disc["media"] = /dvd/i.test(m[1]) ? "dvd" : "bluray";
    seen.add(media);
    if (/(も|と|・|\/|、)\s*(DVD|blu-?ray|ブルーレイ|BD)/i.test(m[0])) {
      seen.add("dvd");
      seen.add("bluray");
      if (m[2]) {
        price.dvd ??= num(m[2]);
        price.bluray ??= num(m[2]);
        words.push(m[0].trim());
      }
      continue;
    }
    if (m[2] && price[media] === undefined) {
      price[media] = num(m[2]);
      words.push(m[0].trim());
    }
  }
  if (seen.size === 0) return { discs: [], words, warnings };
  // 2枚目からの割引
  const off = /2\s*枚目(?:以降|から|以上)?\s*(?:は|が)?\s*(?:それぞれ|各|1枚につき|1枚)?\s*(\d{1,3}(?:,\d{3})+|\d{2,5})\s*円?\s*(?:引き|びき|オフ|OFF|割引|安)/i.exec(t);
  const flatPrice = off ? null : /2\s*枚目(?:以降|から|以上)?\s*(?:は|が)?\s*(\d{1,3}(?:,\d{3})+|\d{3,5})\s*円/.exec(t);
  if (off) words.push(off[0].trim());
  if (flatPrice) words.push(flatPrice[0].trim());
  const discs = (["dvd", "bluray"] as const).filter((m) => seen.has(m)).map((media) => {
    const p = price[media] ?? null;
    let second: number | null = null;
    if (p !== null && off) second = p - num(off[1]);
    if (p !== null && flatPrice) second = num(flatPrice[1]);
    if (second !== null && (second <= 0 || second > p!)) {
      warnings.push(`${MEDIA_LABEL[media]}の2枚目からの価格が、うまく計算できませんでした`);
      second = null;
    }
    return { media, price: p, secondPrice: second };
  });
  return { discs, words, warnings };
}

export function readEventNote(text: string, ctx: { schools: SchoolRef[]; schoolId?: string; today: string }): ReadResult<EventDraft> {
  const t = flat(text);
  const draft: EventDraft = {};
  const sources: Sources = {};
  const asks: string[] = [];
  const warnings: string[] = [];

  const found = findSchool(t, ctx.schools);
  const school = found?.school ?? ctx.schools.find((s) => s.id === ctx.schoolId) ?? null;
  if (found) {
    draft.schoolId = found.school.id;
    sources["学校・園"] = found.word;
    if (ctx.schoolId && ctx.schoolId !== found.school.id) warnings.push(`文に「${found.school.name}」とあったので、学校・園を変えました`);
  } else if (!school) asks.push("どの学校・園か（登録がなければ、先に登録してください）");

  const word = findEventWord(t);
  if (word) {
    draft.name = word;
    sources["行事名"] = word;
  } else asks.push("行事の名前");

  // 日付：前後の言葉で、開催日・販売開始・締切を見分ける
  const dates = findDates(t);
  const used = new Set<number>();
  const near = (d: { index: number; end: number }) => ({ before: t.slice(Math.max(0, d.index - 14), d.index), after: t.slice(d.end, d.end + 16) });
  const take = (i: number) => {
    used.add(i);
    return dates[i];
  };
  let saleIndex = -1;
  let endIndex = -1;
  dates.forEach((d, i) => {
    const { before, after } = near(d);
    const gap = i > 0 ? t.slice(dates[i - 1].end, d.index) : "";
    if (endIndex < 0 && i > 0 && /^\s*(?:\([月火水木金土日]\))?\s*(\d{1,2}(:|時)\d{0,2}分?)?\s*(から|~|〜|-)\s*$/.test(gap)) {
      saleIndex = i - 1;
      endIndex = i;
    } else if (endIndex < 0 && (/(締め?切り?|しめきり|〆切|期限)[^\d]{0,8}$/.test(before) || /^\s*(?:\([月火水木金土日]\))?\s*(\d{1,2}(:|時)\d{0,2}分?)?\s*(まで|締め?切|〆切|しめきり)/.test(after))) endIndex = i;
    else if (saleIndex < 0 && (/(販売|受付|注文|発売)(開始)?[^\d]{0,8}$/.test(before) || /^\s*(?:\([月火水木金土日]\))?\s*(\d{1,2}(:|時)\d{0,2}分?)?\s*(から|スタート|開始|より|に?販売|発売)/.test(after))) saleIndex = i;
  });
  const timeAfter = (i: number) => {
    const m = /^\s*(?:\([月火水木金土日]\))?\s*(\d{1,2})\s*(?::(\d{2})|時(?:(\d{1,2})分|半)?)/.exec(t.slice(dates[i].end, dates[i].end + 14));
    if (!m || Number(m[1]) > 23) return null;
    const min = m[2] ?? m[3] ?? (/半/.test(m[0]) ? "30" : "00");
    return `${m[1].padStart(2, "0")}:${min.padStart(2, "0")}`;
  };
  if (saleIndex >= 0) {
    const d = take(saleIndex);
    draft.saleDate = withYear(d, ctx.today, "future");
    const at = timeAfter(saleIndex);
    if (at) draft.saleTime = at;
    sources["販売開始"] = `${d.word}${at ? ` ${at}` : ""}`;
  } else asks.push("販売をいつから始めるか");
  if (endIndex >= 0) {
    const d = take(endIndex);
    draft.deadlineDate = draft.saleDate && !d.year ? withYear(d, draft.saleDate, "future") : withYear(d, ctx.today, "future");
    const at = timeAfter(endIndex);
    if (at) draft.deadlineTime = at;
    sources["締切"] = `${d.word}${at ? ` ${at}` : ""}`;
    if (/^\s*(くらい|ぐらい|ごろ|頃)/.test(t.slice(d.end, d.end + 5))) warnings.push(`締切が「${d.word}くらい」とあいまいです。日付を決めてください`);
  } else asks.push("締切の日");
  const heldIndex = dates.findIndex((_, i) => !used.has(i));
  if (heldIndex >= 0) {
    const d = take(heldIndex);
    const around = `${near(d).before}${near(d).after}`;
    const future = /(やります|行います|開催します|予定|あります|撮影をお願い)/.test(around) && !/(やりました|でした|行いました|撮影した)/.test(around);
    // 開催日は、販売開始より前でいちばん近い日。販売開始が分からなければ、今日を基準にする
    draft.heldOn = draft.saleDate && !future ? withYear(d, draft.saleDate, "past") : withYear(d, ctx.today, future ? "future" : "past");
    sources["開催日"] = d.word;
  } else asks.push("開催日");
  if ([draft.saleDate, draft.deadlineDate, draft.heldOn].some(Boolean) && dates.some((d) => !d.year)) warnings.push("年は書いてなかったので、今日にいちばん近い年にしました");

  // 対象
  if (school) {
    const target = findTargetGrades(t, school.kind);
    const last = graduatingGrade(school.kind);
    if (target?.word) {
      draft.scope = target.scope;
      draft.grades = target.grades;
      sources["対象"] = target.word;
    } else if (last && word && /卒業式|卒園式/.test(word)) {
      draft.scope = "grades";
      draft.grades = [last];
      sources["対象"] = `${word}なので ${last} だけ`;
    } else asks.push("だれに売るか（全員か、一部の学年か）");
  }

  // 受け取り方法
  const mail = /郵送|自宅(へ|に)|送って|発送/.exec(t);
  const hand = /(学校|園|先生|クラス)(で|から|に|を通して)[^。\n]{0,6}(配|渡|お渡し|受け取)|園で配|学校で配|学校渡し|園渡し|持って(い|行)く/.exec(t);
  if (mail && hand) {
    draft.deliveryMethod = "either";
    sources["受け取り方法"] = `${hand[0]}・${mail[0]}`;
  } else if (mail || hand) {
    draft.deliveryMethod = mail ? "mail" : "school";
    sources["受け取り方法"] = (mail ?? hand)![0];
  } else asks.push("受け取り方法（学校・園で渡すか、郵送か）");

  // 商品と価格
  const { discs, words, warnings: w } = readDiscs(t);
  warnings.push(...w);
  if (discs.length) {
    draft.discs = discs;
    if (words.length) sources["商品と価格"] = words.join("、");
    for (const d of discs) if (d.price === null) asks.push(`${MEDIA_LABEL[d.media]}の価格（いつもの価格を入れてあります）`);
  } else asks.push("商品と価格（いつもの価格を入れてあります）");

  const ship = /送料\s*(?:は|:)?\s*(\d{1,3}(?:,\d{3})+|\d{1,5}|無料)\s*円?/.exec(t);
  if (ship) warnings.push(`送料が「${ship[1]}${ship[1] === "無料" ? "" : "円"}」と書いてあります。作ったあとの画面の「送料」で確かめてください`);

  // 収録内容：「演目は〜」「内容：〜」の行だけを写す
  const contents = /(?:演目|収録内容|プログラム|内容)\s*(?:は|:|：)\s*([^\n]{2,300})/.exec(t);
  if (contents) {
    draft.contents = contents[1].trim();
    sources["収録内容"] = contents[1].trim().slice(0, 30);
  } else asks.push("収録内容（演目など。あとからでも入れられます）");
  return { draft, sources, asks, warnings, by: "rules" };
}
