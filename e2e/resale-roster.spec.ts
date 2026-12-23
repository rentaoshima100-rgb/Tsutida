import { expect, test, type Page } from "@playwright/test";
import { adminLogin, registerChild, resetCodeLinks, serviceClient, signupMember, uniqueEmail } from "./helpers";

// 締切後の自動再販売（商品ごと）、会員名簿の出力、支払い前に取り消した注文の表示
test.use({ viewport: { width: 1366, height: 900 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 });
test.describe.configure({ mode: "serial" });

const SAKURA = "00000000-0000-4000-8000-000000000001";
const MOMO = "00000000-0000-4000-8000-000000000101";
const stamp = String(Date.now()).slice(-7);
let admin: Page;
let eventId = "";
const email = uniqueEmail("resale");

test.beforeAll(async ({ browser }) => {
  admin = await browser.newPage();
  await adminLogin(admin);
});
test.afterAll(async () => {
  await admin.close();
  if (eventId) await serviceClient().from("events").update({ status: "draft" }).eq("id", eventId);
});

test("行事は最初から「締切後も受け付ける」がオン。商品は締切後の価格が＋1,000円で入り、販売しないも選べる", async () => {
  await admin.goto("/admin/events/new");
  await expect(admin.locator('input[name="lateEnabled"]')).toBeChecked();
  await admin.locator('select[name="schoolId"]').selectOption(SAKURA);
  await admin.locator('input[name="name"]').fill(`再販売の確認 ${stamp}`);
  await admin.locator('input[name="saleStartsAt"]').fill("2026-12-01T09:00");
  await admin.locator('input[name="deadlineAt"]').fill("2030-01-10T19:00");
  await admin.getByRole("button", { name: "作る（非公開）" }).click();
  await expect(admin.getByRole("heading", { name: `再販売の確認 ${stamp}` })).toBeVisible();
  eventId = new URL(admin.url()).pathname.split("/").pop()!;

  const add = admin.locator("form", { has: admin.getByRole("button", { name: "追加", exact: true }) });
  await add.locator('input[name="name"]').fill("再販売あり");
  await add.locator('input[name="price"]').fill("3000");
  await expect(add.locator('input[name="latePrice"]')).toHaveValue("4000");
  await add.getByRole("button", { name: "追加", exact: true }).click();
  await expect(admin.locator('input[name="name"][value="再販売あり"]')).toBeVisible();

  await add.locator('select[name="media"]').selectOption("bluray");
  await add.locator('input[name="name"]').fill("締切で終わり");
  await add.locator('input[name="price"]').fill("3500");
  await add.locator('input[name="latePrice"]').fill(""); // 空にしても、足した価格で保存される
  await add.locator('select[name="lateSale"]').selectOption("no");
  await add.getByRole("button", { name: "追加", exact: true }).click();
  await expect(admin.locator('input[name="name"][value="締切で終わり"]')).toBeVisible();
  await admin.screenshot({ path: "test-results/shots/x-products.png", fullPage: true });

  const { data } = await serviceClient().from("products").select("name, late_price, late_sale").eq("event_id", eventId).order("sort_order");
  expect(data).toEqual([
    { name: "再販売あり", late_price: 4000, late_sale: true },
    { name: "締切で終わり", late_price: 4500, late_sale: false },
  ]);
});

test("締切を過ぎると、再販売する商品だけが郵送で買え、全部「販売しない」なら見られない", async ({ page }) => {
  const db = serviceClient();
  await db.from("event_targets").insert({ event_id: eventId, class_id: MOMO });
  await db.from("events").update({ status: "published", deadline_at: new Date(Date.now() - 86_400_000).toISOString() }).eq("id", eventId);
  await resetCodeLinks("TEST0M000003");
  await signupMember(page, { email, name: "名簿 花子", kana: "めいぼ はなこ" });
  // 以前の、お子さま1人に1枚の登録コード（12文字）も、そのまま使える
  await registerChild(page, "TEST0M000003", "名簿 つばさ", "めいぼ つばさ");
  await expect(page.getByText("お子さまを登録しました")).toBeVisible();

  await page.goto(`/events/${eventId}/order`);
  await expect(page.getByText("再販売あり（DVD）")).toBeVisible();
  await expect(page.getByText("4,000円")).toBeVisible();
  await expect(page.getByText("締切で終わり")).toHaveCount(0);
  await expect(page.getByText(/ご自宅へ郵送します/)).toBeVisible();

  await db.from("products").update({ late_sale: false }).eq("event_id", eventId);
  await page.goto(`/events/${eventId}`);
  await expect(page.getByText("受付終了")).toBeVisible();
  await expect(page.getByText("再販売あり")).toHaveCount(0);
  await page.goto("/events");
  await expect(page.getByText(`再販売の確認 ${stamp}`)).toHaveCount(0);
});

test("支払い前に取り消した注文は、支払い0円と分かる", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("メールアドレス").fill(email);
  await page.getByLabel("パスワード").fill("password-1234");
  await page.getByRole("button", { name: "ログイン" }).click();
  await expect(page).toHaveURL(/\/(events|mypage)/);
  await page.goto("/events/00000000-0000-4000-8000-000000001001/order");
  await page.getByRole("group", { name: /運動会 DVDの枚数/ }).getByRole("button", { name: "1枚増やす" }).click();
  await page.getByText("コンビニ払い").first().click();
  await page.getByRole("button", { name: "確認へ進む" }).click();
  await page.getByRole("button", { name: "注文を確定して支払う" }).click();
  await page.getByRole("button", { name: "払込票を発行する" }).click();
  await expect(page.getByText("お支払いのご案内")).toBeVisible();
  const orderNo = (await page.locator("p.font-mono").first().textContent())!.trim();
  await page.goto(`/mypage/orders/${orderNo}`);
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "このご注文を取り消す" }).click();
  await expect(page.getByText("このご注文は取り消されています")).toBeVisible();
  await expect(page.getByText("お支払い 0円")).toBeVisible();
  await expect(page.getByText("取り消す前の合計 3,150円")).toBeVisible();
  await page.screenshot({ path: "test-results/shots/x-canceled.png", fullPage: true });
});

test("会員名簿を、学校・園と年度で絞って出力でき、操作の記録に残る", async ({ request }) => {
  await admin.goto("/admin/members");
  await admin.screenshot({ path: "test-results/shots/x-members.png", fullPage: true });
  const all = await (await admin.request.get("/api/admin/members")).text();
  expect(all).toContain("会員名,ふりがな,メール");
  expect(all).toContain(`名簿 花子,めいぼ はなこ,${email}`);
  const sakura = await (await admin.request.get(`/api/admin/members?school=${SAKURA}&fy=2026`)).text();
  expect(sakura).toMatch(/名簿 花子.*2026年度,さくら幼稚園,年少,もも組/);
  const other = await (await admin.request.get(`/api/admin/members?school=${SAKURA}&fy=2020`)).text();
  expect(other).not.toContain("名簿 花子");
  expect((await admin.request.get("/api/admin/members?encoding=sjis")).headers()["content-type"]).toContain("Shift_JIS");
  await admin.goto("/admin/audit");
  await expect(admin.locator("tbody").getByText("会員名簿の出力").first()).toBeVisible();
  expect((await request.get("/api/admin/members", { maxRedirects: 0 })).status()).toBe(401);
});
