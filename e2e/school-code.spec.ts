import { expect, test } from "@playwright/test";
import { adminLogin, registerChild, SAKURA_CODE, serviceClient, signupMember, uniqueEmail, uniqueKana } from "./helpers";

// ⑧⑨ 学校・園と年度で共通の登録コード：チラシ → 会員登録 → クラスと名前 → 注文 → 管理画面で直す・コードを変える
test.describe.configure({ mode: "serial" });

const UNDOKAI = "00000000-0000-4000-8000-000000001001";
const SAKURA = "00000000-0000-4000-8000-000000000001";
const kana = `きょうつう ${uniqueKana()}`;
const childName = `共通 ${String(Date.now()).slice(-6)}`;
const email = uniqueEmail("kyotsu");
const DESKTOP = { viewport: { width: 1366, height: 900 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 };

test("チラシのQRコードから：会員登録 → クラスと名前 → きょうだいも同じコードで登録 → 次からは行事へ直接", async ({ page }) => {
  await page.goto(`/r?openExternalBrowser=1&event=${UNDOKAI}#${SAKURA_CODE}`);
  await expect(page).toHaveURL(/\/signup\?next=/);
  await expect(page.getByText("登録コードを読み取りました")).toBeVisible();
  const next = new URL(page.url()).searchParams.get("next")!;
  expect(next).toBe(`/r?event=${UNDOKAI}`);

  await signupMember(page, { email, name: "共通 花子", kana: "きょうつう はなこ" });
  await page.goto(next);
  await expect(page).toHaveURL(/\/mypage\/children/);
  await expect(page.getByLabel("登録コード（8文字）")).toHaveValue(SAKURA_CODE);
  await page.getByRole("button", { name: "次へ" }).click();
  await expect(page.getByText("さくら幼稚園　2026年度")).toBeVisible();

  // クラスを選ばずに進むと、その場で知らせて、入れた名前は残る
  await page.getByLabel("お子さまのお名前").fill(childName);
  await page.locator("#fullNameKana").fill(kana);
  await page.getByRole("button", { name: "登録する" }).click();
  await expect(page.getByText("お子さまのクラスを選んでください")).toBeVisible();
  await expect(page.getByLabel("お子さまのお名前")).toHaveValue(childName);
  await expect(page.locator("#fullNameKana")).toHaveValue(kana);
  await page.locator("#classId").selectOption({ label: "年少 もも組" });
  await expect(page.getByText(`さくら幼稚園　年少 もも組　${childName}さん`)).toBeVisible();
  await page.screenshot({ path: "test-results/shots/r08-member-step2.png", fullPage: true });
  await page.getByRole("button", { name: "登録する" }).click();
  await expect(page.getByText("お子さまを登録しました")).toBeVisible();
  await page.screenshot({ path: "test-results/shots/r08-member-done.png", fullPage: true });

  // きょうだい：コードを入れ直さずに、続けて登録する
  await page.getByRole("button", { name: "同じコードで、きょうだいも登録する" }).click();
  await page.locator("#classId").selectOption({ label: "年長 ぞう組" });
  await page.getByLabel("お子さまのお名前").fill(`${childName} 兄`);
  await page.locator("#fullNameKana").fill(`${kana} あに`);
  await page.getByRole("button", { name: "登録する" }).click();
  await expect(page.getByText("お子さまを登録しました")).toBeVisible();
  await expect(page.getByText("2026年度　さくら幼稚園　年長 ぞう組")).toBeVisible();

  // 登録が済んだ会員がチラシをもう一度読み取ると、行事のページへ直接進む
  await page.goto(`/r?openExternalBrowser=1&event=${UNDOKAI}#${SAKURA_CODE}`);
  await expect(page).toHaveURL(new RegExp(`/events/${UNDOKAI}$`));
  await expect(page.getByRole("heading", { name: "2026年度 運動会" })).toBeVisible();
});

test("クラスの選び間違い・コードの間違いを知らせる", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("メールアドレス").fill(email);
  await page.getByLabel("パスワード").fill("password-1234");
  await page.getByRole("button", { name: "ログイン" }).click();
  await expect(page).toHaveURL(/\/(events|mypage)/);
  await page.goto("/mypage/children");
  await page.getByLabel("登録コード（8文字）").fill("ABCD-0000");
  await page.getByRole("button", { name: "次へ" }).click();
  await expect(page.getByText("コードが見つかりません")).toBeVisible();
  await registerChild(page, SAKURA_CODE, childName, kana, "年中 りす組");
  await expect(page.getByText("このお子さまは「年少 もも組」で登録済みです")).toBeVisible();
  await expect(page.locator("#classId option:checked")).toHaveText("年中 りす組");

  // 注文しておく（次のテストで、クラスの直しが注文にも反映されることを見る）
  await page.goto(`/events/${UNDOKAI}/order`);
  await page.getByRole("group", { name: /運動会 DVDの枚数/ }).first().getByRole("button", { name: "1枚増やす" }).click();
  await page.getByText("学校・園で受け取る").click();
  await page.getByText("コンビニ払い").first().click();
  await page.getByRole("button", { name: "確認へ進む" }).click();
  await page.getByRole("button", { name: "注文を確定して支払う" }).click();
  await page.getByRole("button", { name: "払込票を発行する" }).click();
  await expect(page.getByText("お支払いのご案内")).toBeVisible();
});

test("管理画面：共通コードの表示・カード・チラシ・告知文、クラスの直し（注文にも反映）", async ({ browser }) => {
  const page = await browser.newPage(DESKTOP);
  await adminLogin(page);
  await page.goto(`/admin/codes?school=${SAKURA}&year=2026`);
  await expect(page.getByText("SAKV-RA26", { exact: true })).toBeVisible();
  const row = page.locator("tbody tr", { hasText: childName }).filter({ hasNotText: `${childName} 兄` });
  await expect(row).toContainText("年少 もも組");
  await expect(row).toContainText("共通 花子");
  await page.screenshot({ path: "test-results/shots/r08-admin-codes.png" });
  await row.getByText("名前・クラスを直す").click();
  await row.locator('select[name="classId"]').selectOption({ label: "年中 りす組" });
  await row.getByRole("button", { name: "直す", exact: true }).click();
  await expect(page.getByText("ご注文 1 件のクラスも変えました")).toBeVisible();
  const { data } = await serviceClient().from("order_items").select("class_name_snapshot, grade_label_snapshot, child:children!inner(full_name)").like("child.full_name", `${childName}%`);
  expect(data!.map((d) => `${d.grade_label_snapshot} ${d.class_name_snapshot}`)).toContain("年中 りす組");
  expect(data!.map((d) => d.class_name_snapshot)).not.toContain("もも組");

  for (const url of [`/api/admin/codes/cards?school=${SAKURA}&year=2026`, `/api/admin/flyers/${UNDOKAI}`, `/api/admin/flyers/${UNDOKAI}?code=0`]) {
    const res = await page.request.get(url);
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("application/pdf");
  }
  await page.goto(`/admin/flyers?event=${UNDOKAI}`);
  await expect(page.locator("pre").first()).toContainText("■ 登録コード：SAKV-RA26");
  await expect(page.locator("pre").first()).toContainText(`&event=${UNDOKAI}#SAKVRA26`);
  await page.screenshot({ path: "test-results/shots/r09-flyers.png", fullPage: true });
  await page.goto("/admin/years?year=2026");
  await expect(page.locator("tbody tr", { hasText: "さくら幼稚園" })).toContainText("SAKV-RA26");
  await page.close();
});

test("管理画面：コードを変えると前のコードは使えず、新しいコードで登録できる", async ({ browser, page: member }) => {
  const db = serviceClient();
  const name = `コード変更${String(Date.now()).slice(-7)}園`;
  const { data: school } = await db.from("schools").insert({ name, kind: "preschool" }).select("id").single();
  await db.from("classes").insert({ school_id: school!.id, fiscal_year: 2026, grade_label: "年長", name: "ほし組", capacity: 10 });
  const page = await browser.newPage(DESKTOP);
  await adminLogin(page);
  await page.goto(`/admin/codes?school=${school!.id}&year=2026`);
  await page.getByRole("button", { name: "登録コードを発行する" }).click();
  const shown = page.locator("p.font-mono");
  await expect(shown).toHaveText(/^[0-9A-Z]{4}-[0-9A-Z]{4}$/);
  const before = (await shown.textContent())!;
  await page.getByText("コードが外部に漏れたので").click();
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "新しいコードに変える" }).click();
  await expect(shown).not.toHaveText(before);
  const after = (await shown.textContent())!;
  await page.close();

  await signupMember(member, { email: uniqueEmail("change"), name: "変更 太郎", kana: "へんこう たろう" });
  await member.goto("/mypage/children");
  await member.getByLabel("登録コード（8文字）").fill(before);
  await member.getByRole("button", { name: "次へ" }).click();
  await expect(member.getByText("このコードは使えなくなっています")).toBeVisible();
  await registerChild(member, after, "変更 ほし", "へんこう ほし", "年長 ほし組");
  await expect(member.getByText("お子さまを登録しました")).toBeVisible();
});
