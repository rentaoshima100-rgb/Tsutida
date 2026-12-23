import { expect, test } from "@playwright/test";
import { writeFileSync } from "node:fs";
import { adminLogin, registerChild, serviceClient, signupMember, uniqueEmail } from "./helpers";

// 2026年12月23日のご返信：卒業生だけの行事（共通コードのまま、対象の学年で絞る）・クーポンの中止・領収書のインボイス対応
test.describe.configure({ mode: "serial" });

const DESKTOP = { viewport: { width: 1366, height: 900 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 };
const stamp = String(Date.now()).slice(-7);

test("卒業式：同じ登録コードでも、対象にした6年生の保護者にだけ見えて、メールも6年生にだけ届く", async ({ browser }) => {
  const db = serviceClient();
  const code = `GRD${String(Date.now()).slice(-5)}`;
  const { data: school } = await db.from("schools").insert({ name: `卒業確認${stamp}小学校`, kind: "elementary" }).select("id").single();
  await db.from("classes").insert([
    { school_id: school!.id, fiscal_year: 2026, grade_label: "1年生", grade_order: 1, name: "1組", capacity: 30 },
    { school_id: school!.id, fiscal_year: 2026, grade_label: "6年生", grade_order: 6, name: "1組", capacity: 30 },
    { school_id: school!.id, fiscal_year: 2026, grade_label: "6年生", grade_order: 6, name: "2組", capacity: 30 },
  ]);
  await db.from("school_codes").insert({ school_id: school!.id, fiscal_year: 2026, code });

  // 1年生と6年生の保護者が、同じ登録コードで登録する（どちらもお知らせの受け取りに同意）
  const families = [];
  for (const [label, name] of [["1年生 1組", "一年"], ["6年生 1組", "六年"]] as const) {
    const context = await browser.newContext();
    const page = await context.newPage();
    const email = uniqueEmail(label.startsWith("1") ? "first" : "sixth");
    await signupMember(page, { email, name: `${name} 保護者`, kana: "かくにん ほごしゃ", marketing: true });
    await registerChild(page, code, `${name} 花子`, label.startsWith("1") ? "いちねん はなこ" : "ろくねん はなこ", label);
    await expect(page.getByText("お子さまを登録しました")).toBeVisible();
    families.push({ page, email, context });
  }
  const [first, sixth] = families;

  // 全校の行事（運動会）と、卒業式を作る。対象の学年は管理画面で選ぶ
  const admin = await browser.newPage(DESKTOP);
  await adminLogin(admin);
  const ids: Record<string, string> = {};
  for (const [name, classes] of [["運動会", ["1年生", "6年生"]], ["卒業式", ["6年生"]]] as const) {
    const { data: ev, error } = await db
      .from("events")
      .insert({ school_id: school!.id, fiscal_year: 2026, name: `${name} ${stamp}`, sale_starts_at: "2026-12-01T00:00:00Z", deadline_at: "2030-01-10T10:00:00Z", delivery_method: "mail" })
      .select("id")
      .single();
    expect(error).toBeNull();
    ids[name] = ev!.id;
    const product = await db.from("products").insert({ event_id: ev!.id, kind: "disc", media: "dvd", name: `${name} DVD`, price: 3000, late_price: 4000 });
    expect(product.error).toBeNull();
    await admin.goto(`/admin/events/${ev!.id}`);
    const targets = admin.locator("form", { has: admin.getByRole("button", { name: "対象を保存する" }) });
    for (const g of classes) for (const box of await targets.locator("fieldset", { hasText: g }).locator('input[name="classId"]').all()) await box.check();
    await targets.getByRole("button", { name: "対象を保存する" }).click();
    await expect(admin.getByText("対象のクラスを保存しました")).toBeVisible();
    if (name === "卒業式") await targets.screenshot({ path: "test-results/shots/g-targets.png" });
    admin.once("dialog", (d) => d.accept());
    await admin.getByRole("button", { name: "公開する" }).click();
    await expect.poll(async () => (await db.from("events").select("status").eq("id", ev!.id).single()).data!.status).toBe("published");
  }
  await admin.close();

  await first.page.goto("/events");
  await expect(first.page.getByText(`運動会 ${stamp}`)).toBeVisible();
  await expect(first.page.getByText(`卒業式 ${stamp}`)).toHaveCount(0);
  await sixth.page.goto("/events");
  await expect(sixth.page.getByText(`運動会 ${stamp}`)).toBeVisible();
  await expect(sixth.page.getByText(`卒業式 ${stamp}`)).toBeVisible();
  // アドレスを直接開いても、在校生には出ない
  await first.page.goto(`/events/${ids["卒業式"]}`);
  await expect(first.page.getByText("卒業式 DVD")).toHaveCount(0);

  // 販売開始のお知らせメール
  const cron = await first.page.request.get("/api/cron/hourly", { headers: { authorization: `Bearer ${process.env.CRON_SECRET!}` } });
  expect(cron.status()).toBe(200);
  const sentTo = async (id: string) =>
    ((await db.from("email_messages").select("to_email").eq("event_id", id).eq("template_key", "sale_started")).data ?? []).map((m) => m.to_email).sort();
  await expect.poll(() => sentTo(ids["運動会"])).toEqual([first.email, sixth.email].sort());
  expect(await sentTo(ids["卒業式"])).toEqual([sixth.email]);

  await db.from("events").update({ status: "draft" }).in("id", Object.values(ids));
  for (const f of families) await f.context.close();
});

test("インボイスの登録番号を設定すると、領収書に番号と消費税額が載る。クーポンの案内はどこにも出ない", async ({ page, browser }) => {
  const db = serviceClient();
  const { data: before } = await db.from("settings").select("value").eq("key", "business_info").single();
  const admin = await browser.newPage(DESKTOP);
  await adminLogin(admin);
  try {
    await admin.goto("/admin/settings");
    const form = admin.locator("form", { has: admin.locator('input[name="invoice_number"]') });
    await form.locator('input[name="invoice_number"]').fill("T7000012050003");
    await form.getByRole("button", { name: "保存する" }).click();
    await expect(admin.getByText("インボイスの登録番号が正しくありません")).toBeVisible();
    await form.locator('input[name="invoice_number"]').fill("７０００-０１２０-５０００-２");
    await form.getByRole("button", { name: "保存する" }).click();
    await expect.poll(async () => (await db.from("settings").select("value").eq("key", "business_info").single()).data!.value.invoice_number).toBe("T7000012050002");

    await page.goto("/");
    await expect(page.getByText("クーポン")).toHaveCount(0);
    await expect(page.locator('img[src*="coupon"]')).toHaveCount(0);

    await signupMember(page, { email: uniqueEmail("invoice"), name: "領収 花子", kana: "りょうしゅう はなこ" });
    await registerChild(page, "SAKVRA26", "領収 一郎", `りょうしゅう ${"あいうえおかきくけこ"[Number(stamp.slice(-1))]}${"さしすせそたちつてと"[Number(stamp.slice(-2, -1))]}${"なにぬねのはひふへほ"[Number(stamp.slice(-3, -2))]}`, "年少 もも組");
    await expect(page.getByText("お子さまを登録しました")).toBeVisible();
    await page.goto("/events/00000000-0000-4000-8000-000000001001/order");
    await page.getByRole("group", { name: /運動会 DVDの枚数/ }).first().getByRole("button", { name: "1枚増やす" }).click();
    await page.getByText("学校・園で受け取る").click();
    await page.getByText("コンビニ払い").first().click();
    await page.getByRole("button", { name: "確認へ進む" }).click();
    await page.getByRole("button", { name: "注文を確定して支払う" }).click();
    await page.getByRole("button", { name: "払込票を発行する" }).click();
    await expect(page.getByText("お支払いのご案内")).toBeVisible();
    const { data: order } = await db.from("orders").select("id, order_no, total, member:members!inner(full_name)").eq("member.full_name", "領収 花子").order("created_at", { ascending: false }).limit(1).single();
    const paid = await db.rpc("mark_order_paid", { p_order_id: order!.id, p_from: ["pending"] });
    if (paid.error) throw new Error(paid.error.message);
    const pdf = await page.request.get(`/mypage/orders/${order!.order_no}/receipt`);
    expect(pdf.status()).toBe(200);
    expect(pdf.headers()["content-type"]).toContain("application/pdf");
    writeFileSync("test-results/receipt.pdf", await pdf.body());
  } finally {
    await db.from("settings").update({ value: before!.value }).eq("key", "business_info");
    await admin.close();
  }
});
