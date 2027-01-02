import { expect, type Page } from "@playwright/test";
import { registerChild, SAKURA_CODE, signupMember, test, uniqueEmail, uniqueKana } from "./helpers";

// 画面を翻訳して使う人、電波が切れた人、古いスマートフォンの人が、行き止まりにならないこと

const EVENT = "/events/00000000-0000-4000-8000-000000001001";
/** ボタンは、0.6秒より早い2回目を「2度押し」として受け付けない（submit-button.tsx） */
const DOUBLE_TAP = 700;

/**
 * Chrome の翻訳と同じ書きかえを、翻訳と同じように、ページとは別の世界（isolated world）から行う。
 * 隣り合う文字をつなげ、数字とそれ以外に分けて <font><font>訳</font></font> に差しかえる。もとの文字は画面から外れる（React は知らない）。
 * 訳した文は、もとの文と同じにしておく（テストがボタンを見つけられるように）
 */
const TRANSLATOR = `(() => {
  const TEXT = 3, own = new WeakSet();
  const skip = (e) => e.closest("script,style,noscript,textarea,title,[translate=no]");
  const inFont = (n) => { for (let c = n.parentNode; c; c = c.parentNode) if (c.nodeName === "FONT") return true; return false; };
  const wrap = (t) => { const [o, i, n] = [document.createElement("font"), document.createElement("font"), document.createTextNode(t)]; own.add(n); i.append(n); o.append(i); for (const f of [o, i]) f.setAttribute("style", "vertical-align: inherit;"); return o; };
  const merge = (p) => { for (let c = p.firstChild; c; c = c.nextSibling) while (c.nodeType === TEXT && c.nextSibling?.nodeType === TEXT) { c.data += c.nextSibling.data; c.nextSibling.remove(); } };
  const translate = (root) => {
    if (!root?.isConnected) return;
    for (const e of [root, ...root.querySelectorAll("*")]) merge(e);
    const list = [], walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) { const n = walk.currentNode; if (/\\S/.test(n.data) && !own.has(n) && !inFont(n) && !skip(n.parentElement)) list.push(n); }
    for (const t of list) { for (const s of t.data.split(/(\\d+)/).filter(Boolean)) t.parentNode.insertBefore(wrap(s), t); t.remove(); }
  };
  addEventListener("load", () => setTimeout(() => {
    document.documentElement.classList.add("translated-ltr");
    translate(document.body);
    new MutationObserver((records) => { const at = new Set(); for (const r of records) for (const n of r.addedNodes) if (!own.has(n) && n.nodeName !== "FONT" && !inFont(n)) at.add(n.nodeType === TEXT ? n.parentNode : n); at.forEach((n) => n?.nodeType === 1 && translate(n)); }).observe(document.body, { childList: true, subtree: true });
    document.documentElement.dataset.translated = "1";
  }, 300));
})()`;

async function translatePages(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Page.enable");
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: TRANSLATOR, worldName: "translate" });
}
const ready = (page: Page) => page.waitForFunction(() => document.documentElement.dataset.translated === "1");

test("画面を翻訳したままでも、お子さまの登録・注文・取り消しができて、金額も変わる", async ({ page }) => {
  await signupMember(page, { email: uniqueEmail("maria"), name: "マリア シルバ", kana: "マリア シルバ" });
  await translatePages(page);
  const errors: string[] = [];
  page.on("console", (m) => { if (/NotFoundError/.test(m.text())) errors.push(m.text()); });

  await page.goto("/mypage/children");
  await ready(page);
  await page.getByLabel("登録コード（8文字）").fill(SAKURA_CODE);
  await page.getByRole("button", { name: "次へ" }).click();
  await page.getByRole("radio", { name: "年少", exact: true }).check({ force: true });
  await page.locator("#className").fill("もも組");
  await page.getByLabel("お子さまのお名前").fill("シルバ ルカ");
  await page.locator("#fullNameKana").fill(`シルバ ${uniqueKana()}`);
  await page.getByRole("button", { name: "登録する" }).click();
  await expect(page.getByText("お子さまを登録しました")).toBeVisible();

  await page.goto(`${EVENT}/order`);
  await ready(page);
  const total = page.getByText("合計（税込）").locator("xpath=ancestor::div[@aria-live][1]");
  const plus = page.getByRole("group", { name: /DVDの枚数/ }).getByRole("button", { name: "1枚増やす" });
  await plus.click();
  await expect(total).toContainText("3,150円");
  await plus.click();
  await expect(total).toContainText("5,775円");
  await page.getByText("学校・園で受け取る").first().click();
  await page.locator('input[value="konbini"]').check();
  await page.getByRole("button", { name: "確認へ進む" }).click();
  await expect(page).toHaveURL(/\/confirm/);
  await page.getByRole("button", { name: /注文を確定する/ }).click();
  await expect(page.getByRole("heading", { name: "ご注文ありがとうございます" })).toBeVisible();

  const orderNo = /T\d{7}/.exec(page.url())![0];
  await page.goto(`/mypage/orders/${orderNo}`);
  await ready(page);
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "このご注文を取り消す" }).click();
  await expect(page.getByText("取り消しました").first()).toBeVisible();
  expect(errors).toEqual([]);
});

test("押したときに電波が切れても、打った内容は消えない。つながったら、そのまま続けられる", async ({ page, context }) => {
  const email = uniqueEmail("denpa");
  await page.goto("/signup");
  await page.getByLabel("メールアドレス").fill(email);
  await page.getByLabel("パスワード").fill("password-1234");
  await page.getByLabel("お名前（保護者・ご家族）").fill("電波 花子");
  await page.getByLabel("ふりがな").fill("でんぱ はなこ");
  await page.getByLabel("電話番号").fill("090-1234-5678");
  await page.locator('input[name="terms"]').check();
  await context.setOffline(true);
  await page.getByRole("button", { name: "確認番号を送る" }).click();
  // 理由の文は、ボタンよりずっと上にある。そこまで画面が動く
  await expect(page.getByText("通信がつながりませんでした")).toBeInViewport();
  await expect(page.getByLabel("メールアドレス")).toHaveValue(email);
  await expect(page.getByLabel("パスワード")).toHaveValue("password-1234");
  await expect(page.getByLabel("お名前（保護者・ご家族）")).toHaveValue("電波 花子");
  await expect(page.locator('input[name="terms"]')).toBeChecked();
  await context.setOffline(false);
  await page.waitForTimeout(DOUBLE_TAP);
  await page.getByRole("button", { name: "確認番号を送る" }).click();
  await expect(page).toHaveURL(/\/verify/);

  // 注文の確定：返事が届かなくても、確認の画面のまま。もう一度押して、注文は1件
  await context.clearCookies();
  await signupMember(page, { email: uniqueEmail("denpa2"), name: "電波 太郎", kana: "でんぱ たろう" });
  await registerChild(page, SAKURA_CODE, "電波 一郎", `でんぱ ${uniqueKana()}`, "年少 もも組");
  await expect(page.getByText("お子さまを登録しました")).toBeVisible();
  await page.goto(`${EVENT}/order`);
  await page.getByRole("group", { name: /DVDの枚数/ }).getByRole("button", { name: "1枚増やす" }).click();
  await page.getByText("学校・園で受け取る").first().click();
  await page.locator('input[value="konbini"]').check();
  await page.getByRole("button", { name: "確認へ進む" }).click();
  await expect(page).toHaveURL(/\/confirm/);
  await context.setOffline(true);
  await page.getByRole("button", { name: /注文を確定する/ }).click();
  await expect(page.getByText("お返事が届きませんでした")).toBeInViewport();
  await context.setOffline(false);
  await page.waitForTimeout(DOUBLE_TAP);
  await page.getByRole("button", { name: /注文を確定する/ }).click();
  await expect(page.getByRole("heading", { name: "ご注文ありがとうございます" })).toBeVisible();
  await page.goto("/mypage");
  await expect(page.getByText(/注文番号 T\d{7}/)).toHaveCount(1);
});

test("画面のプログラムが動き始めないとき（古いスマートフォンなど）は、理由と電話番号を出す。ふつうのときは出ない", async ({ page }) => {
  await page.goto("/signup");
  await page.waitForTimeout(10_500);
  await expect(page.locator("#not-ready")).toBeHidden();
  await page.route(/\/_next\/static\/.*\.js/, (r) => r.abort());
  await page.reload();
  await expect(page.locator("#not-ready")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("#not-ready")).toContainText("ボタンが、まだ使えません");
  await expect(page.locator("#not-ready").getByRole("link")).toHaveAttribute("href", /^tel:/);
});
