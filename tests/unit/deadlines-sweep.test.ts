import { describe, expect, it } from "vitest";
import { canMemberCancel, defaultLateUntil, dueDeadlineReminder, orderWindow, paymentDue, paymentReminderDue, productionFixAt, saleStartSendAt } from "@/lib/domain/deadlines";
import { addDays, diffDays, fiscalYearOf, fromJstLocalInput, jstAt, jstDate, jstParts, toJstLocalInput } from "@/lib/domain/time";

const jst = (s: string) => new Date(`${s}+09:00`);
const MIN = 60_000;
const HOUR = 60 * MIN;
const event = { sale_starts_at: jst("2027-02-10T10:00:00"), deadline_at: jst("2027-02-26T18:00:00"), late_enabled: true, late_until: jst("2030-02-26T18:00:00") };

describe("締切の前後1秒", () => {
  it.each([
    ["販売開始の1秒前", jst("2027-02-10T09:59:59"), "before_sale", true],
    ["販売開始ちょうど", jst("2027-02-10T10:00:00"), "open", true],
    ["締切ちょうど", jst("2027-02-26T18:00:00"), "open", true],
    ["締切の1秒後", jst("2027-02-26T18:00:01"), "late", false],
    ["受付期限ちょうど", jst("2030-02-26T18:00:00"), "late", false],
    ["受付期限の1秒後", jst("2030-02-26T18:00:01"), "closed", false],
  ])("%s", (_, now, window, cancel) => {
    expect(orderWindow(event, now)).toBe(window);
    expect(canMemberCancel(event, false, now)).toBe(cancel);
  });
  it("締切後の受付をしない行事は、締切の1秒後に終わる", () => {
    expect(orderWindow({ ...event, late_enabled: false }, jst("2027-02-26T18:00:01"))).toBe("closed");
    expect(orderWindow({ ...event, late_until: null }, jst("2027-02-26T18:00:01"))).toBe("closed");
  });
});

describe("支払い期限を、締切の10日前から締切まで1時間ごとにすべて確かめる", () => {
  for (const deadline of [jst("2027-02-26T18:00:00"), jst("2027-03-31T23:59:00"), jst("2028-02-29T00:00:00"), jst("2026-12-31T23:59:00")]) {
    it(`締切 ${toJstLocalInput(deadline)}`, () => {
      const fix = productionFixAt(deadline).getTime();
      for (let t = deadline.getTime() - 10 * 24 * HOUR; t <= deadline.getTime(); t += HOUR) {
        const now = new Date(t);
        const { days, dueAt } = paymentDue(now, deadline);
        expect(days).toBeGreaterThanOrEqual(1);
        expect(days).toBeLessThanOrEqual(3);
        // いまより後で、本数を確定する時刻までに必ず終わる（確定のあとに入金が来て、本数から漏れることがない）
        expect(dueAt.getTime()).toBeGreaterThan(t);
        expect(dueAt.getTime()).toBeLessThanOrEqual(fix);
        expect(jstParts(dueAt)).toMatchObject({ hour: 23, minute: 59 });
        expect(diffDays(jstDate(now), jstDate(dueAt))).toBe(days);
      }
    });
  }
});

describe("お知らせの時刻（1年分を1時間ごと）", () => {
  it("販売開始のお知らせは、いつ始まっても8時〜21時で、開始より前にはならない", () => {
    for (let t = jst("2027-01-01T00:00:00").getTime(); t < jst("2028-01-01T00:00:00").getTime(); t += HOUR) {
      const at = saleStartSendAt(new Date(t));
      expect(jstParts(at).hour).toBeGreaterThanOrEqual(8);
      expect(jstParts(at).hour).toBeLessThan(21);
      expect(at.getTime()).toBeGreaterThanOrEqual(t);
      expect(at.getTime() - t).toBeLessThanOrEqual(11 * HOUR);
    }
  });
  it("締切前のお知らせは、1時間ごとに調べると3日前→前日の順に続き、締切を過ぎたら出ない", () => {
    const seen: (string | null)[] = [];
    for (let t = jst("2027-02-20T00:00:00").getTime(); t < jst("2027-02-28T00:00:00").getTime(); t += HOUR) {
      const k = dueDeadlineReminder(event, new Date(t));
      if (seen.at(-1) !== k) seen.push(k);
      if (k) expect(t).toBeLessThan(event.deadline_at.getTime());
    }
    expect(seen).toEqual([null, "deadline_d3", "deadline_d1", null]);
  });
  it("支払期限の前日のお知らせは、期限を過ぎたら出ない", () => {
    const due = jst("2027-02-28T23:59:00");
    expect(paymentReminderDue(due, jst("2027-02-27T08:59:59"))).toBe(false);
    expect(paymentReminderDue(due, jst("2027-02-27T09:00:00"))).toBe(true);
    expect(paymentReminderDue(due, jst("2027-02-28T23:58:59"))).toBe(true);
    expect(paymentReminderDue(due, due)).toBe(false);
  });
});

describe("日付の計算（2024年〜2034年の全部の日）", () => {
  it("足して引くと元に戻り、入力と表示の変換でずれない", () => {
    let day = "2024-01-01";
    let n = 0;
    while (day < "2034-12-31") {
      const next = addDays(day, 1);
      expect(diffDays(day, next)).toBe(1);
      expect(addDays(next, -1)).toBe(day);
      expect(jstDate(jstAt(day, 0))).toBe(day);
      expect(jstDate(jstAt(day, 23, 59, 59))).toBe(day);
      expect(toJstLocalInput(fromJstLocalInput(`${day}T00:05`))).toBe(`${day}T00:05`);
      expect(fiscalYearOf(jstAt(day, 0))).toBe(day.slice(5) >= "04-01" ? Number(day.slice(0, 4)) : Number(day.slice(0, 4)) - 1);
      day = next;
      n++;
    }
    expect(n).toBe(4017);
  });
  it("締切後の受付期限は、うるう日でも実在する日付になる", () => {
    for (let day = "2027-01-01"; day <= "2028-12-31"; day = addDays(day, 1)) {
      const until = defaultLateUntil(`${day}T18:00`);
      expect(toJstLocalInput(fromJstLocalInput(until))).toBe(until);
      expect(until > `${day}T18:00`).toBe(true);
    }
  });
});
