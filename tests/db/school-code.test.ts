import { afterAll, describe, expect, it } from "vitest";
import type { PoolClient } from "pg";
import { asAnon, asMember, asService, createMember, IDS, inTx, pool, registerSchoolCode } from "./helpers";

afterAll(() => pool.end());

const replace = (c: PoolClient, code: string, year = 2026, school = IDS.sakura) =>
  c.query("select public.replace_school_code($1, $2, $3, null) as id", [school, year, code]);

describe("学校・園と年度で共通の登録コード（register_school_code）", () => {
  it("同じコードで、別々のご家庭のお子さまを別々のクラスに登録できる", () =>
    inTx(async (c) => {
      const a = await createMember(c, "山田");
      const b = await createMember(c, "佐藤");
      await asService(c);
      const x = await registerSchoolCode(c, { memberId: a.id, classId: IDS.momo2026, fullName: "山田 花子", kana: "やまだ はなこ" });
      const y = await registerSchoolCode(c, { memberId: b.id, classId: IDS.kirin2026, fullName: "佐藤 そら", kana: "さとう そら" });
      expect(x).toMatchObject({ result: "linked", created_child: true, fiscal_year: 2026, notify_member_ids: [] });
      expect(y.result).toBe("linked");
      expect(y.child_id).not.toBe(x.child_id);
      const enr = await c.query("select class_id from child_enrollments where child_id = any($1) order by class_id", [[x.child_id, y.child_id]]);
      expect(enr.rows.map((r) => r.class_id)).toEqual([IDS.momo2026, IDS.kirin2026]);
      // 見られるのは、自分のお子さまのクラスの行事だけ
      await asMember(c, a.id);
      const seen = await c.query("select public.can_view_event($1) sakura, public.can_view_event($2) hikari", [IDS.undokai, IDS.gakushu]);
      expect(seen.rows[0]).toEqual({ sakura: true, hikari: false });
    }));

  it("ご家族が同じクラスと同じふりがなを入れると、同じお子さまにつながり、先の会員に知らせる", () =>
    inTx(async (c) => {
      const a = await createMember(c, "母");
      const b = await createMember(c, "父");
      await asService(c);
      const x = await registerSchoolCode(c, { memberId: a.id, classId: IDS.momo2026, fullName: "山田 花子", kana: "やまだ はなこ" });
      const y = await registerSchoolCode(c, { memberId: b.id, classId: IDS.momo2026, fullName: "山田 はなこ", kana: "ヤマダ　ハナコ" });
      expect(y).toMatchObject({ result: "linked", child_id: x.child_id, created_child: false, notify_member_ids: [a.id] });
      expect((await registerSchoolCode(c, { memberId: b.id, classId: IDS.momo2026, fullName: "山田 花子", kana: "やまだはなこ" })).result).toBe("already_linked");
    }));

  it("つなげられるアカウントの数を超えたら limit_reached", () =>
    inTx(async (c) => {
      const members = [await createMember(c), await createMember(c), await createMember(c)];
      await asService(c);
      const r: string[] = [];
      for (const m of members) r.push((await registerSchoolCode(c, { memberId: m.id, classId: IDS.momo2026, fullName: "山田 花子", kana: "やまだ はなこ", maxAccounts: 2 })).result);
      expect(r).toEqual(["linked", "linked", "limit_reached"]);
    }));

  it("同じ会員が、同じお子さまを別のクラスで登録しようとしたら other_class。きょうだいは登録できる", () =>
    inTx(async (c) => {
      const a = await createMember(c);
      await asService(c);
      const x = await registerSchoolCode(c, { memberId: a.id, classId: IDS.momo2026, fullName: "山田 花子", kana: "やまだ はなこ" });
      expect(await registerSchoolCode(c, { memberId: a.id, classId: IDS.risu2026, fullName: "山田 花子", kana: "やまだ はなこ" })).toMatchObject({
        result: "other_class",
        class_label: "年少 もも組",
      });
      const sibling = await registerSchoolCode(c, { memberId: a.id, classId: IDS.kirin2026, fullName: "山田 太郎", kana: "やまだ たろう" });
      expect(sibling.result).toBe("linked");
      expect(sibling.child_id).not.toBe(x.child_id);
    }));

  it("クラスがない・ほかの学校や年度のクラス・名前なしは登録しない", () =>
    inTx(async (c) => {
      const a = await createMember(c);
      await asService(c);
      for (const classId of [null, IDS.hikari1kumi, IDS.kirin2025]) {
        expect((await registerSchoolCode(c, { memberId: a.id, classId, fullName: "山田 花子", kana: "やまだ はなこ" })).result).toBe("class_required");
      }
      expect((await registerSchoolCode(c, { memberId: a.id, classId: IDS.momo2026, fullName: "山田 花子", kana: " " })).result).toBe("needs_name");
      expect((await c.query("select count(*)::int n from children")).rows[0].n).toBe(0);
    }));

  it("新しい年度：登録済みのお子さまを選んでも、ふりがなを入れても、同じお子さまにつながる", () =>
    inTx(async (c) => {
      const a = await createMember(c);
      const b = await createMember(c);
      await c.query("insert into classes (id, school_id, fiscal_year, grade_label, grade_order, name, capacity) values ('00000000-0000-4000-8000-0000000001ff', $1, 2027, '年中', 2, 'りす組', 20)", [IDS.sakura]);
      await asService(c);
      await replace(c, "NEXT2027", 2027);
      const next = "00000000-0000-4000-8000-0000000001ff";
      const x = await registerSchoolCode(c, { memberId: a.id, classId: IDS.momo2026, fullName: "山田 花子", kana: "やまだ はなこ" });
      const y = await registerSchoolCode(c, { memberId: b.id, classId: IDS.momo2026, fullName: "佐藤 そら", kana: "さとう そら" });
      expect(await registerSchoolCode(c, { memberId: a.id, code: "NEXT2027", classId: next, targetChildId: x.child_id })).toMatchObject({ result: "linked", child_id: x.child_id, fiscal_year: 2027 });
      expect(await registerSchoolCode(c, { memberId: b.id, code: "NEXT2027", classId: next, fullName: "佐藤 そら", kana: "さとう そら" })).toMatchObject({ result: "linked", child_id: y.child_id, created_child: false });
      // ほかの会員のお子さまは選べない
      expect((await registerSchoolCode(c, { memberId: a.id, code: "NEXT2027", classId: next, targetChildId: y.child_id })).result).toBe("child_not_linked");
    }));

  it("コードを変えると前のコードは使えなくなり、登録済みの会員はそのまま見られる", () =>
    inTx(async (c) => {
      const a = await createMember(c);
      const b = await createMember(c);
      await asService(c);
      await registerSchoolCode(c, { memberId: a.id, classId: IDS.momo2026, fullName: "山田 花子", kana: "やまだ はなこ" });
      await replace(c, "NEWCDE26");
      const other = { memberId: b.id, classId: IDS.momo2026, fullName: "佐藤 そら", kana: "さとう そら" };
      expect((await registerSchoolCode(c, other)).result).toBe("revoked");
      expect((await registerSchoolCode(c, { ...other, code: "NEWCDE26" })).result).toBe("linked");
      const active = await c.query("select code from school_codes where school_id = $1 and fiscal_year = 2026 and status = 'active'", [IDS.sakura]);
      expect(active.rows).toEqual([{ code: "NEWCDE26" }]);
      await asMember(c, a.id);
      expect((await c.query("select public.can_view_event($1) ok", [IDS.undokai])).rows[0].ok).toBe(true);
    }));

  it("間違いは会員ごとに5回まで。同じ回線（IP）の別の会員は、50回までは止まらない", () =>
    inTx(async (c) => {
      const a = await createMember(c);
      const b = await createMember(c);
      await asService(c);
      const check = async (memberId: string, code: string) =>
        (await c.query("select public.check_school_code($1, $2, 'same-ip') r", [memberId, code])).rows[0].r.result as string;
      for (let i = 0; i < 5; i++) expect(await check(a.id, "WRNG0000")).toBe("invalid");
      expect(await check(a.id, "SAKVRA26")).toBe("locked");
      expect(await check(b.id, "SAKVRA26")).toBe("ok");
      await c.query("insert into code_attempts (member_id, ip_hash, succeeded) select $1, 'same-ip', false from generate_series(1, 45)", [a.id]);
      expect(await check(b.id, "SAKVRA26")).toBe("locked");
    }));

  it("会員・未ログインの人は、コードの表も関数も直接は使えない", () =>
    inTx(async (c) => {
      const a = await createMember(c);
      for (const as of [() => asMember(c, a.id), () => asAnon(c)]) {
        for (const sql of ["select code from school_codes", "select public.replace_school_code('" + IDS.sakura + "', 2026, 'HACKED26', null)"]) {
          await c.query("savepoint s");
          await as();
          await expect(c.query(sql)).rejects.toThrow(/permission denied/);
          await c.query("rollback to savepoint s");
        }
      }
    }));
});

describe("お子さまの登録の直し（correct_child）", () => {
  it("クラスと名前を直し、ほかの学校・年度のクラスには変えられない", () =>
    inTx(async (c) => {
      const a = await createMember(c);
      await asService(c);
      const x = await registerSchoolCode(c, { memberId: a.id, classId: IDS.momo2026, fullName: "山田 花子", kana: "やまだ はなこ" });
      const fix = (classId: string) => c.query("select public.correct_child($1, 2026, $2, '山田 華子', 'やまだ はなこ') n", [x.child_id, classId]);
      expect((await fix(IDS.risu2026)).rows[0].n).toBe(0);
      const row = await c.query("select ch.full_name, ce.class_id from children ch join child_enrollments ce on ce.child_id = ch.id where ch.id = $1", [x.child_id]);
      expect(row.rows[0]).toEqual({ full_name: "山田 華子", class_id: IDS.risu2026 });
      await expect(fix(IDS.hikari1kumi)).rejects.toThrow(/same school/);
    }));
});
