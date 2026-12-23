import { expect, test, type Page } from "@playwright/test";
import { adminLogin, serviceClient } from "./helpers";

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
  if (fee !== undefined) await page.locator('input[name="systemFeePercent"]').fill(fee);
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

test("⑤ 登録コードの画面は、学校を選ぶとすぐ切り替わり、クラスを作って同じ学校に戻れる", async () => {
  await page.goto("/admin/codes");
  await page.locator('select[name="school"]').selectOption({ label: dance });
  await expect(page.getByText(`「${dance}」には、`)).toBeVisible();
  await page.screenshot({ path: "test-results/shots/r05-codes-empty.png", fullPage: true });
  await page.getByRole("link", { name: /のクラスを作る$/ }).click();
  await expect(page.getByRole("heading", { name: dance })).toBeVisible();
  // 「一般」は、1つのグループが最初に入っている
  await expect(page.locator('input[name="gradeLabel"]')).toHaveValue("参加者");
  await page.locator('input[name="capacity"]').fill("12");
  await page.getByRole("button", { name: "追加" }).click();
  await expect(page.getByText("1 クラスを登録済みです")).toBeVisible();
  await page.screenshot({ path: "test-results/shots/r05-class.png", fullPage: true });
  await page.getByRole("link", { name: /登録コードの画面に戻る/ }).click();
  await expect(page.locator('select[name="school"]')).toHaveValue(/.+/);
  await expect(page.locator('select[name="school"] option:checked')).toHaveText(dance);
  // クラスを作ると、その年度の共通コードが自動で発行されている（⑧）
  await expect(page.getByText("クラスの人数の合計 12人")).toBeVisible();
  await expect(page.locator("p.font-mono")).toHaveText(/^[0-9A-Z]{4}-[0-9A-Z]{4}$/);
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
    await expect(page.locator('input[name="lateDeliveryNote"]')).toHaveValue("設定で変えた締切後の文");
  } finally {
    await admin.from("settings").update({ value: before!.value }).eq("key", "late_delivery_note_default");
  }
  await page.goto("/admin/events/new");
  await page.locator('select[name="schoolId"]').selectOption({ label: junior });
  await page.locator('input[name="name"]').fill(`体育祭 ${stamp}`);
  await page.locator('input[name="saleStartsAt"]').fill("2026-12-10T09:00");
  await page.locator('input[name="lateEnabled"]').check();
  await page.locator('input[name="deadlineAt"]').fill("2027-02-10T19:00");
  await expect(page.locator('input[name="lateUntil"]')).toHaveValue("2030-02-10T19:00");
  await page.locator('input[name="deadlineAt"]').fill("2027-02-12T19:00");
  await expect(page.locator('input[name="lateUntil"]')).toHaveValue("2030-02-12T19:00");
  await page.locator('input[name="shippingFee"]').fill("50000");
  await expect(page.getByText("送料が 50,000円 になっています。")).toBeVisible();
  await page.screenshot({ path: "test-results/shots/r10-event-form.png", fullPage: true });
  await page.getByRole("button", { name: "作る（非公開）" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "送料が 50,000円" })).toBeVisible();
  // エラーで戻っても、自動で入った受付期限は残る
  await expect(page.locator('input[name="lateUntil"]')).toHaveValue("2030-02-12T19:00");
  await page.locator('input[name="shippingFee"]').fill("500");
  await page.getByRole("button", { name: "作る（非公開）" }).click();
  await expect(page.getByRole("heading", { name: `体育祭 ${stamp}` })).toBeVisible();
  await expect(page.locator('input[name="lateUntil"]')).toHaveValue("2030-02-12T19:00");
});

test("⑩ 締切後の注文は、受付期限を待たずに制作・発送へ進める", async () => {
  // 支払い済みの締切後の注文を1件作る（代理注文・現金）
  await page.goto(`/admin/orders/new?event=${NATSU}`);
  await page.locator('select[name="classId"]').selectOption({ label: "年長 きりん組" });
  await page.locator('input[name="childName"]').fill("追加 はると");
  await page.locator('input[name="childKana"]').fill(`ついか はると`);
  await page.getByLabel("夏まつり DVDの枚数").fill("1");
  await page.locator('input[name="buyerName"]').fill("追加 花子");
  await page.locator('input[name="buyerPhone"]').fill("090-0000-5555");
  await page.getByLabel(/現金/).check();
  await page.locator('input[name="shipPostalCode"]').fill("910-0001");
  await page.locator('input[name="shipAddress"]').fill("福井県福井市大手2-2-2");
  await page.getByRole("button", { name: "注文を作る" }).click();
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
  const { data: school } = await admin.from("schools").select("id").eq("name", junior).single();
  const { data: klass } = await admin.from("classes").insert({ school_id: school!.id, fiscal_year: 2026, grade_label: "1年", grade_order: 1, name: "1組", capacity: 30 }).select("id").single();
  await admin.from("event_targets").insert({ event_id: ev!.id, class_id: klass!.id });
  await admin.from("products").insert([
    { event_id: ev!.id, kind: "disc", media: "dvd", name: "体育祭", price: 3000, sort_order: 1 },
    { event_id: ev!.id, kind: "disc", media: "bluray", name: "体育祭", price: 3500, sort_order: 2 },
  ]);
  await admin.from("events").update({ status: "published", sale_starts_at: new Date(Date.now() - 86_400_000).toISOString() }).eq("id", ev!.id);

  await page.goto(`/admin/orders/new?event=${ev!.id}`);
  await page.locator('select[name="classId"]').selectOption({ label: "1年 1組" });
  await page.locator('input[name="childName"]').fill("田中 強");
  await page.locator('input[name="childKana"]').fill("たなか つよし");
  await page.getByLabel("体育祭（DVD）の枚数").fill("1");
  await page.getByLabel("体育祭（Blu-ray）の枚数").fill("2");
  await expect(page.locator('aside[aria-label="金額"]')).toContainText("10,500円"); // 3,000 + 3,500×2 = 10,000 ＋ 5%（500）
  await page.locator('input[name="buyerName"]').fill("田中 花子");
  await page.locator('input[name="buyerPhone"]').fill("090-0000-6666");
  await page.getByLabel(/現金/).check();
  await page.getByRole("button", { name: "注文を作る" }).click();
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
