import { describe, expect, it } from "vitest";
import { findHowTo, HOWTO_KEYS } from "@/lib/domain/assist/howto";

const keys = (t: string) => findHowTo(t).map((h) => h.key);

describe("やり方を聞ける欄", () => {
  // 反対役のテスターが、前に「手順が1つも出なかった」と確かめた10の聞き方と、言い方を変えたもの
  it.each<[string, string]>([
    ["返金のやり方", "refund"], ["お金を返すにはどうすれば", "refund"], ["返金", "refund"],
    ["注文を取り消したい", "cancel"], ["キャンセルしたいと言われた", "cancel"], ["キャンセル", "cancel"],
    ["締切を延ばしたい", "extend"], ["締め切りをのばすには", "extend"], ["締切の延長のやり方", "extend"],
    ["子どもの名前が間違ってる", "child"], ["名前の漢字を直したい", "child"], ["クラスが変わった", "child"],
    ["お届け先を変えたい", "contact"], ["引っ越したと言われた", "contact"],
    ["払込票をもう一度印刷したい", "slip"], ["払込票をなくしたと言われた", "slip"],
    ["DVDが再生できないと言われた", "exchange"], ["ディスクが割れてた", "exchange"], ["交換のやり方", "exchange"],
    ["コードをなくした人に何て言えばいい", "lost_code"], ["登録コードがわからないと言われた", "lost_code"],
    ["パスワードを忘れたと言われた", "login"], ["ログインできないらしい", "login"],
    ["入金の確かめ方", "paid_check"], ["現金を受け取った", "paid_check"],
    ["4月になったら何をすればいい", "april"], ["新年度の準備", "april"],
    ["納品済みを押し間違えた", "undo"], ["領収書の宛名を変えたい", "receipt"],
    ["締切を過ぎたけど注文したいと言われた", "late"],
    ["チラシの作り方を教えて", "flyer"], ["電話の注文はどうやって入れる", "proxy"], ["価格を変えたい", "price"], ["見本の動画を作りたい", "sample"],
  ])("「%s」→ %s", (t, want) => expect(keys(t)[0]).toBe(want));

  it.each(["運動会のチラシ", "みどり小の支払い待ち", "今月の売上はいくら", "まだ払ってない人", "返金は何件", "T0000012", "行事を作る", "学校の一覧", "代理注文", "さくら幼稚園 運動会", "昨日の注文", "山田さん"])("「%s」：画面を開きたいだけなので、手順は出さない", (t) => expect(keys(t)).toEqual([]));

  it("手順は3つまで、言葉の重なりなし", () => {
    for (const k of HOWTO_KEYS) expect(HOWTO_KEYS.filter((x) => x === k)).toHaveLength(1);
    for (const t of ["返金", "4月にすること", "コードをなくした"]) for (const h of findHowTo(t)) { expect(h.steps).toHaveLength(3); expect(h.links.length).toBeGreaterThan(0); }
  });
});
