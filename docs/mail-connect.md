# メール連携（Gmail に直接届いた問い合わせを、管理画面の「問い合わせ」に出す）

サイトの問い合わせフォームから届いたものは、何もしなくても「問い合わせ」に入る。
これは、ツチダ映像の Gmail に**直接**届いたメールも同じ画面に入れるための設定。なくてもサイトは動く。

## できること・しないこと

- 決めたラベルが付いたメールだけを、5分ごとにサイトへ写す。
- サイトは、送り主の注文を探して「調べたこと」「食い違い」「返信の下書き」を用意する。
- **返信は送らない。** 送るのは、管理画面で内容を見て「送る」を押したときだけ。
- 会員のメールアドレスと一致した注文だけを見せる。別の人の注文番号が書いてあっても、中身は下書きに出ない。
- 自動返信・不達の知らせは取り込まない。同じメールは1回しか入らない。
- 名前・メール・本文は、対応が済んで一定の期間が過ぎると自動で消える。

## 設定（ツチダ映像の Google アカウントで、本人が行う）

1. サイト側（Vercel の環境変数）に `INBOUND_MAIL_SECRET` を入れる。24文字以上のランダムな文字列（`openssl rand -base64 32`）。
2. Gmail で「注文サイト」というラベルを作り、フィルタで問い合わせのメールに付ける（例：件名か本文に「DVD」「注文」「登録コード」を含む）。
   全部のメールに付けない。関係のないメールまでサイトに写ってしまう。
3. <https://script.google.com> で新しいプロジェクトを作り、下を貼る。
4. 「プロジェクトの設定」→「スクリプト プロパティ」に `SITE`（例：`https://order.t-eizou.com`）と `SECRET`（1と同じ文字列）を入れる。コードには書かない。
5. 「トリガー」で `sync` を「時間主導型・5分おき」にする。

```js
const LABEL = "注文サイト";
const DONE = "注文サイト/取り込み済み";

function sync() {
  const p = PropertiesService.getScriptProperties();
  const label = GmailApp.getUserLabelByName(LABEL);
  if (!label) return;
  const done = GmailApp.getUserLabelByName(DONE) || GmailApp.createLabel(DONE);
  const me = Session.getEffectiveUser().getEmail();
  for (const thread of label.getThreads(0, 20)) {
    let ok = true;
    for (const m of thread.getMessages()) {
      if (m.getFrom().includes(me)) continue; // 自分が送った返信は写さない
      const res = UrlFetchApp.fetch(p.getProperty("SITE") + "/api/inbound-mail", {
        method: "post",
        contentType: "application/json",
        headers: { Authorization: "Bearer " + p.getProperty("SECRET") },
        payload: JSON.stringify({
          messageId: m.getId(),
          from: m.getFrom(),
          subject: m.getSubject().slice(0, 500),
          text: (m.getPlainBody() || "（本文なし）").slice(0, 100000),
          receivedAt: m.getDate().toISOString(),
          autoSubmitted: Boolean(m.getHeader("Auto-Submitted")) && m.getHeader("Auto-Submitted") !== "no",
        }),
        muteHttpExceptions: true,
      });
      if (res.getResponseCode() !== 200) ok = false;
    }
    // 1通でも失敗したら、ラベルを残して次の回にもう一度送る（同じメールは、サイト側で1回しか入らない）
    if (ok) { thread.removeLabel(label); thread.addLabel(done); }
  }
}
```

## 止めるとき

Apps Script のトリガーを消す。サイト側は `INBOUND_MAIL_SECRET` を空にすると、受け取る口がなくなる（404）。

## まだ確かめていないこと

- 本物の Gmail での動作（受け取る側は `tests/server/easier.test.ts` で確かめてある）
- 個人情報の取り扱いの記載（Gmail の中身をサイトに写すため、プライバシーポリシーに書き足すかどうかは弁護士に確認する）
