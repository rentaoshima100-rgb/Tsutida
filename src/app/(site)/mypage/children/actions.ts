"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { isSchoolCode, normalizeCode } from "@/lib/domain/codes";
import { classNameKey, GENERAL_CLASS, GENERAL_GRADE, gradesFor, tidyClassName } from "@/lib/domain/grades";
import { isKana, nameKey, tidyKana } from "@/lib/domain/kana";
import { schoolNameKey } from "@/lib/domain/schools";
import type { SchoolKind } from "@/lib/domain/status";
import { hasEmoji } from "@/lib/domain/text";
import { writeAudit } from "@/lib/server/audit";
import { requireMember, type MemberRow } from "@/lib/server/auth";
import { notifyAccountLinked, requestIpHash } from "@/lib/server/children";
import { getSettings } from "@/lib/server/settings";
import { createAdminClient } from "@/lib/supabase/server";
import { str, type FormState } from "@/lib/form";

const MESSAGES: Record<string, string> = {
  already_linked: "このお子さまは、すでに登録されています。",
  needs_name: "お子さまのお名前とふりがなを入力してください。",
  invalid: "コードが見つかりません。チラシやカードの文字を、もう一度確かめてください。",
  revoked: "このコードは使えなくなっています。学校・園から配られた、新しい登録コードを入力してください。",
  name_mismatch:
    "ふりがなが、このコードのお子さまと一致しません。ご家族が先に登録したときと同じ、お子さまのふりがなを入力してください。",
  already_enrolled: "選んだお子さまには、この年度の別のコードがすでに登録されています。",
  child_not_linked: "お子さまを選び直してください。",
  class_required: "お子さまのクラスを確かめられませんでした。学年とクラスを、もう一度入れてください。",
  member_not_found: "会員の情報が見つかりません。ログインし直してください。",
};

/** 確かめたコードの内容（2つ目の画面に出す） */
export type CodeInfo = {
  /** school：全員共通のコード（8文字） / child：以前の1人1枚のコード（12文字） */
  kind: "school" | "child";
  code: string;
  schoolName: string;
  fiscalYear: number | null;
  /** クラスのない団体（ダンス教室など）は true。学年・クラスは聞かない */
  general: boolean;
  /** 選べる学年 */
  grades: string[];
  /** すでに登録のあるクラス。押すと入るようにして、書き方の違いを減らす */
  classes: { id: string; grade: string; name: string }[];
  /** この学校・年度で、すでに登録しているお子さま */
  linked: string[];
};

export type RegisterState = FormState & {
  /** コードを確かめ終わったら入る。入っていれば、クラスと名前の画面を出す */
  info?: CodeInfo | null;
  /** 同じふりがなのお子さまが、ほかのクラスに登録されている。クラスを確かめてもらう */
  confirmClass?: boolean;
  /** 登録のあと、同じコードできょうだいを続けて登録するとき用 */
  again?: CodeInfo;
};

async function codeInfo(member: MemberRow, code: string): Promise<{ info: CodeInfo } | { error: string }> {
  // 以前の1人1枚のコードは、登録のときに名前と合わせて確かめる
  if (!isSchoolCode(code)) return { info: { kind: "child", code, schoolName: "", fiscalYear: null, general: false, grades: [], classes: [], linked: [] } };
  const admin = createAdminClient();
  const settings = await getSettings();
  const { data, error } = await admin.rpc("check_school_code", {
    p_member_id: member.id,
    p_code: code,
    p_ip_hash: (await requestIpHash()) as string,
    p_max_failures: settings.code_attempt_limit.max_failures,
    p_window: `${settings.code_attempt_limit.window_minutes} minutes`,
  });
  if (error) {
    console.error("[check_school_code]", error.message);
    return { error: "確かめられませんでした。時間をおいて、もう一度お試しください" };
  }
  const r = data as { result: string; school_id?: string; fiscal_year?: number };
  if (r.result === "locked") return { error: lockedMessage(settings.code_attempt_limit.window_minutes) };
  if (r.result !== "ok") return { error: MESSAGES[r.result] ?? "コードを確かめられませんでした" };
  const [{ data: school }, { data: classes }, { data: links }] = await Promise.all([
    admin.from("schools").select("name, kind").eq("id", r.school_id!).single(),
    admin.from("classes").select("id, grade_label, grade_order, name").eq("school_id", r.school_id!).eq("fiscal_year", r.fiscal_year!).order("grade_order").order("name"),
    admin.from("member_children").select("child:children!inner(full_name, child_enrollments!inner(fiscal_year, class_id))").eq("member_id", member.id).eq("fiscal_year", r.fiscal_year!).is("revoked_at", null),
  ]);
  const classIds = new Set((classes ?? []).map((c) => c.id));
  const kind = (school?.kind ?? "general") as SchoolKind;
  return {
    info: {
      kind: "school",
      code,
      schoolName: school?.name ?? "",
      fiscalYear: r.fiscal_year!,
      general: kind === "general",
      grades: gradesFor(kind, classes ?? []).map((g) => g.label),
      classes: (classes ?? []).map((c) => ({ id: c.id, grade: c.grade_label, name: c.name })),
      linked: (links ?? []).filter((l) => l.child.child_enrollments.some((e) => e.fiscal_year === r.fiscal_year && classIds.has(e.class_id))).map((l) => l.child.full_name),
    },
  };
}

function lockedMessage(minutes: number) {
  return `入力の間違いが続いたため、${minutes}分ほど入力できません。時間をおいてお試しください。`;
}

/** 続けてきょうだいを登録するとき用に、いま登録したクラスも候補に出るよう、調べ直す */
async function siblingInfo(member: MemberRow, info: CodeInfo | null): Promise<CodeInfo | undefined> {
  if (info?.kind !== "school") return undefined;
  const r = await codeInfo(member, info.code).catch(() => null);
  return r && "info" in r ? r.info : info;
}

// M08 登録コードの入力：(1) コードを確かめる →(2) クラスとお名前を入れて登録する
export async function registerChildCode(prev: RegisterState, fd: FormData): Promise<RegisterState> {
  const member = await requireMember("/mypage/children");
  const values = {
    code: str(fd, "code"),
    grade: str(fd, "grade"),
    className: str(fd, "className"),
    fullName: str(fd, "fullName"),
    fullNameKana: str(fd, "fullNameKana"),
    target: str(fd, "target"),
  };
  const intent = str(fd, "intent");
  if (intent === "reset") return { values: { code: "" } };
  const code = normalizeCode(values.code);
  if (!code) {
    const typed = values.code.normalize("NFKC").toUpperCase().replace(/[\s\-‐‑‒–—―ー－]/gu, "");
    if (typed.length === 8 && /[^0-9A-Z]/.test(typed)) return { errors: { code: "コードは、数字と英字だけの8文字です。もう一度確かめてください" }, values };
    if (typed.length === 8 && typed.includes("U")) return { errors: { code: "「U」はコードに使っていません。「V」ではないか、もう一度確かめてください" }, values };
    return { errors: { code: `コードは8文字です（いま${typed.length}文字です。ハイフンは入れなくても大丈夫です）` }, values };
  }

  if (intent === "lookup") {
    const r = await codeInfo(member, code);
    if ("error" in r) return { message: r.error, values };
    return { info: r.info, values: { code } };
  }

  // 2つ目の画面でエラーになったら、同じ画面に戻す
  const info = prev.info ?? prev.again ?? null;
  const stay = (state: RegisterState): RegisterState => ({ ...state, info, values });

  const admin = createAdminClient();
  let kana = values.fullNameKana;
  let targetChildId: string | null = null;
  if (values.target && values.target !== "new" && !/^[0-9a-f-]{36}$/i.test(values.target)) return stay({ message: MESSAGES.child_not_linked });
  if (values.target && values.target !== "new") {
    // すでに登録しているお子さまの、新しい年度の登録
    const { data: link } = await admin
      .from("member_children")
      .select("child:children!inner(id, full_name_kana)")
      .eq("member_id", member.id)
      .eq("child_id", values.target)
      .is("revoked_at", null)
      .limit(1)
      .maybeSingle();
    if (!link) return stay({ message: MESSAGES.child_not_linked });
    targetChildId = link.child.id;
    kana = link.child.full_name_kana;
  }
  // 学年とクラス。クラスのない団体（ダンス教室など）は、全員を1つのクラスにする
  const errors: Record<string, string> = {};
  let grade = GENERAL_GRADE;
  let className: string | null = GENERAL_CLASS;
  let gradeOrder = 1;
  if (isSchoolCode(code)) {
    // 学年の一覧は、画面から送られた内容を使わず、コードから引き直す。コードが使えなければ、このあとの登録の処理が知らせる
    const { data: school } = await admin
      .from("school_codes")
      .select("fiscal_year, school:schools!inner(id, kind)")
      .eq("code", code)
      .eq("status", "active")
      .maybeSingle();
    if (school && school.school.kind !== "general") {
      const { data: used } = await admin.from("classes").select("grade_label, grade_order").eq("school_id", school.school.id).eq("fiscal_year", school.fiscal_year);
      const picked = gradesFor(school.school.kind as SchoolKind, used ?? []).find((g) => g.label === values.grade);
      if (!picked) errors.grade = "学年を選んでください";
      grade = values.grade;
      gradeOrder = picked?.order ?? 0;
      if (!values.className) errors.className = "クラス名を入力してください";
      else {
        className = tidyClassName(values.className, grade);
        if (!className) errors.className = "クラス名だけを、20文字までで入力してください（例：1組、さくら組）";
      }
    }
  }
  if (!targetChildId) {
    if (!values.fullName) errors.fullName = "お子さまのお名前を入力してください";
    else if (hasEmoji(values.fullName)) errors.fullName = "お名前に絵文字は使えません";
    else if (values.fullName.length > 40) errors.fullName = "お名前は40文字までで入力してください";
    if (!isKana(values.fullNameKana)) errors.fullNameKana = "ふりがなは、ひらがなかカタカナで入力してください";
    else if (values.fullNameKana.length > 60) errors.fullNameKana = "ふりがなは60文字までで入力してください";
  }
  if (Object.keys(errors).length > 0) return stay({ errors });

  // クラスを間違えると、別のお子さまとして登録され、商品が違うクラスに届く。家族が先に登録したクラスと違うときは、確かめてもらう
  if (info?.kind === "school" && !targetChildId && fd.get("classConfirmed") !== "on") {
    const mine = info.classes.find((c) => c.grade === grade && classNameKey(c.name) === classNameKey(className!));
    const others = info.classes.map((c) => c.id).filter((id) => id !== mine?.id);
    const { data: same } = others.length
      ? await admin.from("child_enrollments").select("id, child:children!inner(name_key, member_children!inner(member_id))").in("class_id", others).eq("child.name_key", nameKey(tidyKana(kana))).eq("child.member_children.fiscal_year", info.fiscalYear!).is("child.member_children.revoked_at", null).limit(20)
      : { data: [] };
    // 自分が登録済みのお子さまは、このあとの登録の処理が「○組で登録済み」と知らせる
    if ((same ?? []).some((e) => !e.child.member_children.some((l) => l.member_id === member.id))) return stay({ confirmClass: true, message: "同じふりがなのお子さまが、ほかのクラスで登録されています。クラスが合っているか、もう一度確かめてください。" });
  }

  const settings = await getSettings();
  const common = {
    p_member_id: member.id,
    p_code: code,
    p_full_name: values.fullName || "",
    p_full_name_kana: tidyKana(kana),
    p_target_child_id: targetChildId as string,
    p_ip_hash: (await requestIpHash()) as string,
    p_max_accounts: settings.max_accounts_per_child,
    p_max_failures: settings.code_attempt_limit.max_failures,
    p_window: `${settings.code_attempt_limit.window_minutes} minutes`,
  };
  const { data: result, error } = isSchoolCode(code)
    ? await admin.rpc("register_school_child", { ...common, p_grade_label: grade, p_grade_order: gradeOrder, p_class_name: className! })
    : await admin.rpc("register_code", common);
  if (error) {
    console.error("[register_code]", error.message);
    return stay({ message: "登録できませんでした。時間をおいて、もう一度お試しください" });
  }
  const r = result as { result: string; child_id?: string; fiscal_year?: number; notify_member_ids?: string[]; class_label?: string; child_name?: string };
  if (r.result === "linked") {
    await notifyAccountLinked({
      childId: r.child_id!,
      fiscalYear: r.fiscal_year!,
      newMemberId: member.id,
      notifyMemberIds: r.notify_member_ids ?? [],
    });
    revalidatePath("/mypage/children");
    revalidatePath("/events");
    return {
      ok: true,
      message: `お子さまを登録しました。対象の行事が「販売中の行事」に表示されます。${r.child_name && !targetChildId && schoolNameKey(r.child_name) !== schoolNameKey(values.fullName || "") ? `先に登録されていたお名前「${r.child_name}」のお子さまにつなぎました。違うお子さまのときは、お問い合わせください。` : ""}`,
      again: await siblingInfo(member, info),
    };
  }
  if (r.result === "limit_reached") {
    return stay({ message: `このお子さまにつなげられるアカウントの数（${settings.max_accounts_per_child}つ）に達しています。お問い合わせください。` });
  }
  if (r.result === "locked") return stay({ message: lockedMessage(settings.code_attempt_limit.window_minutes) });
  if (r.result === "other_class") {
    return stay({ message: `このお子さまは「${r.class_label}」で登録済みです。クラスを直したいときは、上の「登録を取り消す」を押してから登録し直してください（ご注文があるときは、お問い合わせください）。` });
  }
  if (r.result === "already_linked") return { ok: true, message: MESSAGES.already_linked, again: await siblingInfo(member, info) };
  return stay({ message: MESSAGES[r.result] ?? "登録できませんでした" });
}

/** 間違えて登録したお子さまの登録を取り消す。ご注文があるときは、お届けのクラスに関わるので、お問い合わせいただく */
export async function unlinkChild(childId: string, fiscalYear: number): Promise<FormState> {
  const member = await requireMember("/mypage/children");
  const admin = createAdminClient();
  const { data: ordered } = await admin
    .from("order_items")
    .select("id, order:orders!inner(member_id, payment_status), class:classes!inner(fiscal_year)")
    .eq("child_id", childId)
    .eq("order.member_id", member.id)
    .in("order.payment_status", ["pending", "paid", "partially_refunded"])
    .eq("class.fiscal_year", fiscalYear)
    .limit(1);
  if (ordered?.length) return { message: "このお子さまのご注文があるため、ここでは取り消せません。クラスやお名前を直したいときは、お問い合わせください。", link: { href: "/contact", label: "お問い合わせ" } };
  const { data, error } = await admin
    .from("member_children")
    .update({ revoked_at: new Date().toISOString() })
    .eq("member_id", member.id)
    .eq("child_id", childId)
    .eq("fiscal_year", fiscalYear)
    .is("revoked_at", null)
    .select("id");
  if (error || !data?.length) return { message: "取り消せませんでした。画面を読み込み直してください" };
  // 間違えたお名前・クラス名を、次の登録やほかの保護者の画面に残さない（失敗しても、取り消し自体は済んでいる）
  const { error: tidy } = await admin.rpc("drop_unused_enrollment", { p_child_id: childId, p_fiscal_year: fiscalYear });
  if (tidy) console.error("[unlinkChild]", tidy.message);
  await writeAudit({ actorId: member.id, actorType: "member", action: "link.revoke", targetType: "member_child", targetId: data[0].id, detail: { child_id: childId, fiscal_year: fiscalYear } });
  revalidatePath("/mypage/children");
  revalidatePath("/events");
  // 値は毎回変える（前に出ていた「登録しました」の表示を消して、取り消したことを出す）
  redirect(`/mypage/children?removed=${Date.now()}`);
}
