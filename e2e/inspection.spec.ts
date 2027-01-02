import { expect, type Page } from "@playwright/test";
import { adminLogin, otpFor, registerChild, SAKURA_CODE, serviceClient, signupMember, test, uniqueEmail, uniqueKana } from "./helpers";

// 2026-12-26 の点検で、保護者・土田さん・事務の役の操作で見つかったつまずき。同じ操作をもう一度して、起きないことを確かめる

const UNDOKAI = "00000000-0000-4000-8000-000000001001";
const db = serviceClient();

async function family(page: Page, prefix: string) {
  const email = uniqueEmail(prefix);
  const kana = `てんけん ${uniqueKana()}`;
  await signupMember(page, { email, name: `点検 ${prefix}`, kana: "てんけん はなこ" });
  await registerChild(page, SAKURA_CODE, `点検 ${prefix}`, kana, "年少 もも組");
  await expect(page.getByText("お子さまを登録しました")).toBeVisible();
  return { email, kana };
}
const addDvd = (page: Page) => page.getByRole("group", { name: /運動会 DVDの枚数/ }).getByRole("button", { name: "1枚増やす" }).click();
const login = async (page: Page, email: string, password = "password-1234") => {
  await page.getByLabel("メールアドレス").fill(email);
  await page.getByLabel("パスワード").fill(password);
  await page.getByRole("button", { name: "ログイン" }).click();
};
const mail = async (page: Page, address = "福井市点検町1-1") => {
  await page.getByText("自宅へ郵送").click();
  await page.locator("#ship-postal").fill("910-0001");
  await page.locator("#ship-address").fill(address);
};

test("注文の途中でログインが切れても、日本語でログインの画面に進み、選んだ枚数が残る", async ({ page, context }) => {
  const { email } = await family(page, "kireta");
  await page.goto(`/events/${UNDOKAI}/order`);
  await addDvd(page);
  await addDvd(page);
  await context.clearCookies();
  await page.getByRole("button", { name: "確認へ進む" }).click();
  await expect(page).toHaveURL(/\/login\?/);
  await expect(page.getByText("ログインが切れていました")).toBeVisible();
  await login(page, email);
  await expect(page).toHaveURL(/\/order$/);
  await expect(page.getByRole("group", { name: /運動会 DVDの枚数/ }).locator("output")).toHaveText("2");
  // 確認の画面で切れたとき
  await page.getByRole("button", { name: "確認へ進む" }).click();
  await expect(page).toHaveURL(/\/confirm/);
  await context.clearCookies();
  await page.getByRole("button", { name: "注文を確定して支払う" }).click();
  await expect(page).toHaveURL(/\/login\?/);
});

test("入力の間違いで戻っても、郵送・コンビニ払いの選択は変わらず、間違えた欄まで画面が動く", async ({ page }) => {
  await family(page, "maru");
  await page.goto(`/events/${UNDOKAI}/order`);
  await addDvd(page);
  await mail(page);
  await page.getByText("コンビニ払い").first().click();
  await page.locator("#ship-postal").fill("91001");
  await page.getByRole("button", { name: "確認へ進む" }).click();
  await expect(page.getByText("郵便番号を7桁で入力してください").first()).toBeVisible();
  await expect(page.locator('input[name="delivery"]:checked')).toHaveValue("mail");
  await expect(page.locator("form input[type=radio]:checked")).toHaveCount(2);
  await expect(page.getByRole("radio", { name: /コンビニ払い/ })).toBeChecked();
  await expect(page.locator("#ship-postal")).toBeInViewport();
  await page.locator("#ship-postal").fill("９１０ー０００１");
  await page.getByRole("button", { name: "確認へ進む" }).click();
  await expect(page.getByText("〒910-0001")).toBeVisible();
  await expect(page.getByText("コンビニ払い").first()).toBeVisible();
});

test("家族で1台のスマホを使っても、前の人の住所は見えない。片方のログアウトで、別のスマホは切れない", async ({ page, browser }) => {
  const a = await family(page, "otto");
  const second = await browser.newPage(); // 同じ人の2台目
  await second.goto("/login");
  await login(second, a.email);
  await expect(second).toHaveURL(/\/events/);

  await page.goto(`/events/${UNDOKAI}/order`);
  await addDvd(page);
  await mail(page, "福井市夫の住所9-9-9");
  await page.getByRole("button", { name: "確認へ進む" }).click();
  await expect(page.getByText("福井市夫の住所9-9-9")).toBeVisible();
  await page.goto("/mypage");
  await page.getByRole("button", { name: "ログアウト" }).click();
  await expect(page).toHaveURL(/3000\/$/);
  await family(page, "tsuma");
  await page.goto(`/events/${UNDOKAI}/order`);
  await expect(page.locator("body")).not.toContainText("夫の住所");
  await expect(page.locator("#ship-address")).toHaveCount(0);
  await page.goto(`/events/${UNDOKAI}/order/confirm`);
  await expect(page.locator("body")).not.toContainText("夫の住所");

  await second.goto("/mypage/settings");
  await expect(second.getByRole("heading", { name: /会員情報/ }).first()).toBeVisible();
  await second.close();
});

test("2つのタブで内容を変えたら、見えている金額と違う金額では確定しない", async ({ page, context }) => {
  await family(page, "tab");
  await page.goto(`/events/${UNDOKAI}/order`);
  await addDvd(page);
  await page.getByText("学校・園で受け取る").click();
  await page.getByRole("button", { name: "確認へ進む" }).click();
  await expect(page.getByText("3,150円").last()).toBeVisible();
  const tab2 = await context.newPage();
  await tab2.goto(`/events/${UNDOKAI}/order`);
  await addDvd(tab2);
  await tab2.getByRole("button", { name: "確認へ進む" }).click();
  await expect(tab2).toHaveURL(/\/confirm/);
  await page.getByRole("button", { name: "注文を確定して支払う" }).click();
  await expect(page.getByText("選び直されています")).toBeVisible();
  await expect(page.getByText("3,150円")).toHaveCount(0); // 画面も、いまの内容に変わる
  await expect(page).toHaveURL(/\/confirm/);
});

test("2つのタブで、金額が同じでも支払い方法が違えば止まる。注文が済んだあとの古いタブは、注文番号を知らせる", async ({ page, context }) => {
  const { email } = await family(page, "same");
  const fill = async (p: Page, method: string) => {
    await p.goto(`/events/${UNDOKAI}/order`);
    if (p === page) await addDvd(p); // 2つめのタブには、選んだ1枚が入っている
    await p.getByText(method).first().click();
    await p.getByRole("button", { name: "確認へ進む" }).click();
    await expect(p).toHaveURL(/\/confirm/);
  };
  await fill(page, "クレジットカード");
  const tab2 = await context.newPage();
  await fill(tab2, "コンビニ払い");
  await page.getByRole("button", { name: "注文を確定して支払う" }).click();
  await expect(page.getByText("選び直されています")).toBeVisible();
  const orders = async () => (await db.from("orders").select("order_no, payment_method, payment_status, member:members!inner(email)").eq("member.email", email)).data!;
  expect(await orders()).toHaveLength(0);
  await tab2.getByRole("button", { name: "注文を確定する（お支払いはこのあと）" }).click();
  await expect(tab2.getByText("お支払いのご案内")).toBeVisible();
  await page.waitForTimeout(700); // 案内を読んでから押す。0.6秒以内の2回目は、2度押しとして受け付けない（SubmitButton）
  // 古いタブは、いまの内容（コンビニ払い）に直っていて、ボタンの言葉もそれに合っている
  await page.getByRole("button", { name: "注文を確定する（お支払いはこのあと）" }).click();
  const list = await orders();
  expect(list.map((o) => [o.payment_method, o.payment_status])).toEqual([["konbini", "pending"]]);
  await expect(page.getByText(`先ほど受け付けました（注文番号 ${list[0].order_no}）`)).toBeVisible();
});

test("コンビニ払い：払込票が出たあと「戻る」で確定をもう一度押しても、注文は1件", async ({ page }) => {
  const { email } = await family(page, "nido");
  await page.goto(`/events/${UNDOKAI}/order`);
  await addDvd(page);
  await page.getByText("コンビニ払い").first().click();
  await page.getByRole("button", { name: "確認へ進む" }).click();
  await page.getByRole("button", { name: "注文を確定する（お支払いはこのあと）" }).dblclick();
  await expect(page.getByText("お支払いのご案内")).toBeVisible();
  await page.goBack();
  const again = page.getByRole("button", { name: "注文を確定する（お支払いはこのあと）" });
  if (await again.count()) await again.click();
  await page.waitForTimeout(1500);
  const { data } = await db.from("orders").select("order_no, payment_status, member:members!inner(email)").eq("member.email", email);
  expect(data!.map((o) => o.payment_status)).toEqual(["pending"]);
});

test("パスワードの決め直し：短いパスワードで断られても、同じ番号でやり直せる", async ({ page }) => {
  const { email } = await family(page, "wasure");
  await page.goto("/mypage");
  await page.getByRole("button", { name: "ログアウト" }).click();
  await expect(page).toHaveURL(/3000\/$/);
  await page.goto("/password/reset");
  await page.getByLabel("メールアドレス").fill(email);
  await page.getByRole("button", { name: "確認番号を送る" }).click();
  await expect(page.getByLabel("確認番号（6桁）")).toBeVisible();
  const code = await otpFor(email, "パスワード");
  await page.getByLabel("確認番号（6桁）").fill(`${code.slice(0, 3)} ${code.slice(3)}`); // 空白入り
  await page.getByLabel("新しいパスワード").fill("short");
  await page.getByRole("button", { name: "パスワードを決め直す" }).click();
  await expect(page.getByText(/8文字以上にしてください/)).toBeVisible();
  await page.getByLabel("新しいパスワード").fill("password-5678");
  await page.getByRole("button", { name: "パスワードを決め直す" }).click();
  await expect(page).not.toHaveURL(/password\/reset$/);
  await page.context().clearCookies();
  await page.goto("/login");
  await login(page, email, "password-5678");
  await expect(page).toHaveURL(/\/events/);
});

test("会員登録のやり直し：最後に入れたパスワードと、お知らせの選択で登録される", async ({ page }) => {
  test.setTimeout(180_000);
  const email = uniqueEmail("yarinaoshi");
  const fill = async (password: string, marketing: boolean, sent = true) => {
    await page.goto("/signup");
    await page.getByLabel("メールアドレス").fill(email);
    await page.getByLabel("パスワード").fill(password);
    await page.getByLabel("お名前（保護者・ご家族）").fill("点検 花子");
    await page.getByLabel("ふりがな").fill("てんけん はなこ");
    await page.getByLabel("電話番号").fill("０９０　１２３４　５６７８");
    await page.locator('input[name="terms"]').check();
    await page.locator('input[name="marketing"]').setChecked(marketing);
    await page.getByRole("button", { name: "確認番号を送る" }).click();
    if (sent) await expect(page).toHaveURL(/\/verify/);
  };
  await fill("password-1111", true);
  // 1分以内のやり直しは、理由を知らせて待ってもらう（入力は消えない）
  await fill("password-2222", false, false);
  await expect(page.getByText("1分に1回だけ送れます")).toBeVisible();
  await expect(page.getByLabel("パスワード")).toHaveValue("password-2222");
  await expect(page.locator('input[name="terms"]')).toBeChecked();
  await page.waitForTimeout(61_000);
  await page.getByRole("button", { name: "確認番号を送る" }).click();
  await expect(page).toHaveURL(/\/verify/);
  await page.waitForTimeout(1500);
  await page.getByLabel("確認番号（6桁）").fill(await otpFor(email, "確認番号"));
  await page.getByRole("button", { name: "登録を完了する" }).click();
  await expect(page).toHaveURL(/\/mypage\/children/);
  const { data } = await db.from("members").select("phone, marketing_opt_in").eq("email", email).single();
  expect(data).toEqual({ phone: "090 1234 5678", marketing_opt_in: false });
  await page.context().clearCookies();
  await page.goto("/login");
  await login(page, email, "password-2222");
  await expect(page).toHaveURL(/\/(events|mypage\/children)/);
});

test("退会したあと、同じメールアドレスでもう一度登録できる", async ({ page }) => {
  const { email } = await family(page, "taikai");
  await page.goto("/mypage/settings");
  await page.locator('input[name="confirm"]').check();
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: /退会/ }).click();
  await expect(page).toHaveURL(/withdrawn=1/);
  await signupMember(page, { email, name: "点検 もう一度", kana: "てんけん もういちど" });
  await expect(page.getByText("会員登録が終わりました")).toBeVisible();
});

test("お子さま：クラスの選び間違いに気づけて、自分で取り消して登録し直せる", async ({ page, browser }) => {
  const { kana } = await family(page, "kurasu");
  const wife = await browser.newPage();
  await signupMember(wife, { email: uniqueEmail("kurasu2"), name: "点検 妻", kana: "てんけん つま" });
  await registerChild(wife, SAKURA_CODE, "点検 kurasu", kana, "年中 りす組");
  await expect(wife.getByText("ほかのクラスで登録されています")).toBeVisible();
  await wife.getByText("クラスは合っています").click();
  await wife.getByRole("button", { name: "登録する" }).click();
  await expect(wife.getByText("お子さまを登録しました")).toBeVisible();
  // やはり間違いだった
  await wife.goto("/mypage/children");
  wife.once("dialog", (d) => d.accept());
  await wife.getByRole("button", { name: "登録を取り消す" }).click();
  await expect(wife.getByText("まだ登録がありません")).toBeVisible();
  await registerChild(wife, SAKURA_CODE, "点検 kurasu", kana, "年少 もも組");
  await expect(wife.getByText("つながっているアカウント 2／3")).toBeVisible();
  await wife.close();
});

test("ないページ・対象でない行事は、日本語で案内する", async ({ page }) => {
  for (const path of ["/zzz", "/admin/zzz", "/legal/zzz"]) {
    await page.goto(path);
    await expect(page.locator("body")).not.toContainText("could not be found");
    await expect(page.locator("body")).toContainText(/ページ|ログイン|管理画面/);
  }
  await family(page, "nashi");
  for (const path of [`/events/${crypto.randomUUID()}`, `/events/${crypto.randomUUID()}/order`, "/mypage/orders/T9999999", "/orders/T9999999/complete"]) {
    await page.goto(path);
    await expect(page.locator("body")).not.toContainText("could not be found");
    await expect(page.getByRole("heading").first()).toBeVisible();
  }
});

test("管理画面：保存し忘れたまま公開できない。2つのタブで、先に直した価格を元に戻さない。公開後も項目を直せる", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const page = await context.newPage();
  await adminLogin(page);
  await page.goto(`/admin/events/${UNDOKAI}`);
  const messages: string[] = [];
  page.on("dialog", (d) => { messages.push(d.message()); void d.accept(); });
  const note = page.locator('textarea[name="contents"]');
  const before = await note.inputValue();
  await note.fill("点検で書いた収録内容");
  await expect(page.getByText("まだ保存していません")).toBeVisible();
  await page.getByRole("button", { name: "非公開にする" }).click();
  await expect.poll(() => messages.join()).toContain("まだ保存していない所があります：行事の項目");
  await expect(page.getByRole("button", { name: "非公開にする" })).toBeVisible();
  await page.locator('form:has(textarea[name="contents"])').getByRole("button", { name: "保存する" }).click();
  await expect(page.getByText("保存しました").first()).toBeVisible();
  await expect(page.getByText("まだ保存していません")).toHaveCount(0);

  const tab2 = await context.newPage();
  await tab2.goto(`/admin/events/${UNDOKAI}`);
  await note.fill(before || "開会式");
  await page.locator('form:has(textarea[name="contents"])').getByRole("button", { name: "保存する" }).click();
  await expect(page.getByText("まだ保存していません")).toHaveCount(0);
  await tab2.locator('textarea[name="contents"]').fill("古い画面からの保存");
  await tab2.locator('form:has(textarea[name="contents"])').getByRole("button", { name: "保存する" }).click();
  await expect(tab2.getByText("別の画面で変更されています")).toBeVisible();
  const { data } = await db.from("events").select("contents").eq("id", UNDOKAI).single();
  expect(data!.contents).toBe(before || "開会式");
  // 止まったあとに同じ画面のほかの欄を保存しても、止まっていた古い内容は保存できない
  await tab2.locator('form', { has: tab2.getByRole("button", { name: "対象を保存する" }) }).getByRole("button", { name: "対象を保存する" }).click();
  await expect(tab2.getByText("対象を保存しました")).toBeVisible();
  await tab2.locator('form:has(textarea[name="contents"])').getByRole("button", { name: "保存する" }).click();
  await tab2.waitForTimeout(1500);
  expect((await db.from("events").select("contents").eq("id", UNDOKAI).single()).data!.contents).toBe(before || "開会式");
  await context.close();
});

test("管理画面：ログインが切れてボタンを押しても、日本語のログイン画面に進む", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const page = await context.newPage();
  await adminLogin(page);
  await page.goto("/admin/schools");
  await context.clearCookies();
  await page.getByRole("button", { name: "登録する" }).first().click();
  await expect(page).toHaveURL(/\/admin\/login\?reason=expired&next=%2Fadmin%2Fschools/);
  await expect(page.getByText("いま押した操作は行われていません")).toBeVisible();
  await expect(page.locator("body")).not.toContainText("couldn’t load");
  await context.close();
});

test("管理画面：選択欄を変えて2回続けて保存しても、1回目に選んだものが元に戻らない", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const page = await context.newPage();
  page.on("dialog", (d) => void d.accept());
  await adminLogin(page);
  await page.goto(`/admin/events/${UNDOKAI}`);
  const { data: before } = await db.from("products").select("id, name, late_sale").eq("event_id", UNDOKAI).eq("media", "dvd").order("sort_order").limit(1).single();
  const form = page.locator("form", { has: page.locator(`input[name="name"][value="${before!.name}"]`) }).first();
  const pick = form.locator('select[name="lateSale"]');
  const next = before!.late_sale ? "no" : "yes";
  await pick.selectOption(next);
  await form.getByRole("button", { name: "保存" }).click();
  await expect(form.getByText("商品を保存しました")).toBeVisible();
  await expect(pick).toHaveValue(next);
  await form.locator('input[name="sortOrder"]').fill("7");
  await expect(form.getByText("まだ保存していません")).toBeVisible();
  await form.getByRole("button", { name: "保存" }).click();
  await expect(form.getByText("まだ保存していません")).toHaveCount(0);
  await expect.poll(async () => (await db.from("products").select("late_sale, sort_order").eq("id", before!.id).single()).data).toEqual({ late_sale: next === "yes", sort_order: 7 });

  // 打って消しただけなら「まだ保存していません」は残らない。「3,500」と打っても、締切後の価格が 1,003 にならない
  const add = page.locator("form", { has: page.getByRole("button", { name: "追加", exact: true }) }).last();
  await add.locator('input[name="name"]').fill("あ");
  await expect(add.getByText("まだ保存していません")).toBeVisible();
  await add.locator('input[name="name"]').fill("");
  await expect(add.getByText("まだ保存していません")).toHaveCount(0);
  await add.locator('input[name="price"]').pressSequentially("3,500");
  await expect(add.locator('input[name="latePrice"]')).toHaveValue("4500");
  await db.from("products").update({ late_sale: before!.late_sale, sort_order: 1 }).eq("id", before!.id);
  await context.close();
});

test("確認前に、別のだれかが同じアドレスで登録し直していたら、その人のパスワードでは入れない", async ({ page }) => {
  const email = uniqueEmail("nottori");
  await page.goto("/signup");
  await page.getByLabel("メールアドレス").fill(email);
  await page.getByLabel("パスワード").fill("password-mine1");
  await page.getByLabel("お名前（保護者・ご家族）").fill("点検 本人");
  await page.getByLabel("ふりがな").fill("てんけん ほんにん");
  await page.getByLabel("電話番号").fill("090-1234-5678");
  await page.locator('input[name="terms"]').check();
  await page.getByRole("button", { name: "確認番号を送る" }).click();
  await expect(page).toHaveURL(/\/verify/);
  // 番号を入れずに閉じて、あとでログインから続ける
  await page.context().clearCookies();
  await page.goto("/login");
  await login(page, email, "password-mine1");
  await expect(page).toHaveURL(/\/verify/);
  // 別のだれかが登録し直した（内容の入れ替えと、番号の送り直し）
  const { data: pending } = await db.rpc("pending_signup", { p_email: email });
  await db.auth.admin.updateUserById(pending![0].user_id, { password: "password-thief", user_metadata: { signup_kind: "member", full_name: "別の 人", full_name_kana: "べつの ひと", signup_id: crypto.randomUUID() } });
  await page.waitForTimeout(1500);
  await db.auth.resend({ type: "signup", email });
  await page.waitForTimeout(1500);
  await page.getByLabel("確認番号（6桁）").fill(await otpFor(email, "確認番号"));
  await page.getByRole("button", { name: "登録を完了する" }).click();
  await expect(page).toHaveURL(/password\/reset\?reason=signup/);
  await page.goto("/login");
  await login(page, email, "password-thief");
  await expect(page.getByText("メールアドレスかパスワードが違います")).toBeVisible();
});

