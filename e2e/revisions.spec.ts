import { expect, test, type Page } from "@playwright/test";
import { adminLogin, fillProxyForm, serviceClient, submitProxy } from "./helpers";

// 2026年12月の修正依頼（④⑤⑥⑦⑩と、①の同じ名前の商品）を、管理画面で通して確かめる
test.use({ viewport: { width: 1366, height: 900 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 });
test.describe.configure({ mode: "serial" });

const NATSU = "00000000-0000-4000-8000-000000001003"; // 夏まつり（締切後の受付中）
const stamp = String(Date.now()).slice(-7);
const junior = `修正確認${stamp}中学校`;
const dance = `修正確認${stamp}ダンス教室`;
let page: Page;

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  await adminLogin(page);
});
test.afterAll(async () => {
  await page.close();
});

async function addSchool(name: string, kind: string, fee?: string) {
  await page.goto("/admin/schools");
  await page.locator('input[name="name"]').fill(name);
  await page.locator('select[name="kind"]').selectOption(kind);
  if (fee !== undefined) {
    await page.getByText("システム利用料・住所・メモも入れる").click();
    await page.locator('input[name="systemFeePercent"]').fill(fee);
  }
  await page.getByRole("button", { name: "登録する" }).click();
}

test("②④ 中学校と一般を登録でき、システム利用料は5%が最初に入る", async () => {
  await addSchool(junior, "junior_high");
  await expect(page.getByText(`「${junior}」を登録しました`)).toBeVisible();
  await addSchool(dance, "general", "0");
  await expect(page.getByText(`「${dance}」を登録しました`)).toBeVisible();
  await expect(page.locator("tr", { hasText: junior })).toContainText("5%");
  await expect(page.locator("tr", { hasText: dance })).toContainText("0%");
});

test("⑥ 同じ名前（空白・全角の違いだけ）は登録できず、登録済みの学校へのリンクが出る", async () => {
  await addSchool(junior.replace("中学校", " 中学校"), "junior_high");
  const alert = page.getByRole("alert").filter({ hasText: "すでに登録されています" });
  await expect(alert).toBeVisible();
  await page.screenshot({ path: "test-results/shots/r06-duplicate.png", fullPage: true });
  await alert.getByRole("link", { name: "登録済みの学校・園を開く" }).click();
  await expect(page.getByRole("heading", { name: junior })).toBeVisible();
});

test("⑤ 学校を登録しただけで、クラスを作らなくても、その年度の登録コードが出ている", async () => {
  await page.goto("/admin/codes");
  await page.locator('select[name="school"]').selectOption({ label: dance });
  await expect(page.locator('select[name="school"] option:checked')).toHaveText(dance);
  await expect(page.locator("p.font-mono")).toHaveText(/^[0-9A-Z]{4}-[0-9A-Z]{4}$/);
  await page.screenshot({ path: "test-results/shots/r05-codes.png", fullPage: true });
});

test("⑦ 売上を種別ごとに見られる", async () => {
  await page.goto("/admin/sales?view=kind");
  for (const k of ["幼稚園・保育園・こども園", "小学校", "中学校", "一般（ダンス教室・地域の発表会など）"]) {
    await expect(page.locator("tbody").getByText(k, { exact: true })).toBeVisible();
  }
  await expect(page.getByText("17章")).toHaveCount(0);
  await page.screenshot({ path: "test-results/shots/r07-sales-kind.png", fullPage: true });
});

test("⑩ 行事を作る：受付期限は締切の3年後、文は設定のもの、高すぎる送料は確認する", async () => {
  const admin = serviceClient();
  const { data: before } = await admin.from("settings").select("value").eq("key", "late_delivery_note_default").single();
  await admin.from("settings").update({ value: "設定で変えた締切後の文" }).eq("key", "late_delivery_note_default");
  try {
    await page.goto("/admin/events/new");
    await page.getByLabel("学校・園", { exact: true }).selectOption({ label: junior });
    await page.getByLabel("行事名").fill(`体育祭 ${stamp}`);
    await page.getByLabel("販売開始の日").fill("2026-12-10");
    await page.getByLabel("締切の日").fill("2027-02-10");
    await page.getByLabel("締切の時刻").fill("19:00");
    await page.getByLabel("DVDの価格").fill("3,000");
    await page.getByLabel("DVDの2枚目からの価格").fill("");
    await page.getByLabel("Blu-rayの価格").fill("3500");
    await page.getByLabel("Blu-rayの2枚目からの価格").fill("");
    await page.screenshot({ path: "test-results/shots/r10-event-form.png", fullPage: true });
    await page.getByRole("button", { name: "作って、公開前の点検へ進む" }).click();
    await expect(page.getByRole("heading", { name: `体育祭 ${stamp}` })).toBeVisible();
  } finally {
    await admin.from("settings").update({ value: before!.value }).eq("key", "late_delivery_note_default");
  }
  await expect(page.locator('input[name="lateUntil"]')).toHaveValue("2030-02-10T19:00");
  await expect(page.locator('input[name="lateDeliveryNote"]')).toHaveValue("設定で変えた締切後の文");
  // 締切を変えると、受付期限も3年後のままついてくる
  await page.locator('input[name="deadlineAt"]').fill("2027-02-12T19:00");
  await expect(page.locator('input[name="lateUntil"]')).toHaveValue("2030-02-12T19:00");
  await page.locator('input[name="shippingFee"]').fill("50000");
  await expect(page.getByText("送料が 50,000円 になっています。")).toBeVisible();
  const form = page.locator("form", { has: page.locator('input[name="shippingFee"]') });
  await form.getByRole("button", { name: "保存する" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "送料が 50,000円" })).toBeVisible();
  await expect(page.locator('input[name="lateUntil"]')).toHaveValue("2030-02-12T19:00");
  await page.locator('input[name="shippingFee"]').fill("500");
  await form.getByRole("button", { name: "保存する" }).click();
  await expect.poll(async () => (await admin.from("events").select("shipping_fee").eq("name", `体育祭 ${stamp}`).single()).data?.shipping_fee).toBe(500);
});

test("⑩ 締切後の注文は、受付期限を待たずに制作・発送へ進める", async () => {
  // 支払い済みの締切後の注文を1件作る（代理注文・現金）
  await page.goto(`/admin/orders/new?event=${NATSU}`);
  await fillProxyForm(page, { klass: "年長 きりん組", child: "追加 はると", kana: "ついか はると", qty: { "夏まつり DVD": 1 }, buyer: "追加 花子", phone: "090-0000-5555", method: /現金/ });
  await page.getByLabel("郵便番号").fill("910-0001");
  await page.getByLabel("住所", { exact: true }).fill("福井県福井市大手2-2-2");
  await submitProxy(page);
  await page.getByRole("link", { name: "注文の詳細へ" }).click();
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "現金の入金を記録する" }).click();
  await expect(page.getByText("支払い済み").first()).toBeVisible();

  // 行事を選ばなくても、これから作る分が一覧に出る
  await page.goto("/admin/production");
  const row = page.locator("tr", { hasText: "夏まつり" });
  await expect(row).toBeVisible();
  await page.screenshot({ path: "test-results/shots/r10-late-waiting.png", fullPage: true });
  await row.getByRole("link", { name: "制作" }).click();
  await expect(page.getByText("受付期限を待たずに制作できます")).toBeVisible();
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "締切後の注文を「制作中」にする" }).click();
  // 受付済みがなくなるので、ボタンが消えて「制作中」の本数に移る
  await expect(page.getByRole("button", { name: "締切後の注文を「制作中」にする" })).toHaveCount(0);
  await page.goto(`/admin/shipping?event=${NATSU}`);
  await expect(page.getByText("福井県福井市大手2-2-2").first()).toBeVisible();
});

test("① 商品名が同じ DVD と Blu-ray を、仕分けリストで別々に数える", async () => {
  const admin = serviceClient();
  const { data: ev } = await admin.from("events").select("id, name").eq("name", `体育祭 ${stamp}`).single();
  // 商品名をそろえる（前からある行事には、名前が同じで種類だけ違う商品がある）
  const renamed = await admin.from("products").update({ name: "体育祭" }).eq("event_id", ev!.id).select("id");
  expect(renamed.data).toHaveLength(2);
  await admin.from("events").update({ status: "published", sale_starts_at: new Date(Date.now() - 86_400_000).toISOString() }).eq("id", ev!.id);

  await page.goto(`/admin/orders/new?event=${ev!.id}`);
  await fillProxyForm(page, { klass: "1年 1組", child: "田中 強", kana: "たなか つよし", qty: { "体育祭（DVD）": 1, "体育祭（Blu-ray）": 2 }, buyer: "田中 花子", phone: "090-0000-6666", method: /現金/ });
  await expect(page.locator('aside[aria-label="金額"]')).toContainText("10,500円"); // 3,000 + 3,500×2 = 10,000 ＋ 5%（500）
  await submitProxy(page);
  await expect(page.getByText("システム利用料")).toBeVisible();
  await page.getByRole("link", { name: "注文の詳細へ" }).click();
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "現金の入金を記録する" }).click();
  await expect(page.getByText("支払い済み").first()).toBeVisible();
  await page.screenshot({ path: "test-results/shots/r01-order.png", fullPage: true });

  const csv = await (await page.request.get(`/api/admin/sorting/${ev!.id}?doc=csv`)).text();
  expect(csv).toContain("体育祭（DVD）");
  expect(csv).toContain("体育祭（Blu-ray）");
  const sales = await (await page.request.get("/api/admin/sales")).text();
  expect(sales).toContain("システム利用料,,500");
  expect((await page.request.get(`/api/admin/flyers/${ev!.id}`)).status()).toBe(200);
  await page.goto(`/admin/flyers?event=${ev!.id}`);
  await expect(page.locator("pre").first()).toContainText("・体育祭（Blu-ray） 3,500円");
  await expect(page.locator("pre").first()).toContainText("システム利用料として商品代金の5%");
});
