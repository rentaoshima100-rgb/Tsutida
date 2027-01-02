import { TriangleAlert } from "lucide-react";
import { ReadyMark } from "@/components/site/ready-mark";
import { TelLink } from "@/components/site/tel-link";
import { getPublicSettings } from "@/lib/server/settings";

// 古いスマートフォンや、電波が弱くて途中までしか届かなかったときは、画面は見えるのに、ボタンを押しても何も起きない。
// 10秒たっても画面のプログラム（ReadyMark）が動き始めなければ、理由と、次にすることを画面の下に出す。動き始めたら消える。
// 古いブラウザーでも動くように、ここだけは昔の書き方で書く
const WATCH = `(function(){var d=document;setTimeout(function(){var b=d.getElementById("not-ready");if(b&&!d.documentElement.getAttribute("data-ready"))b.hidden=false},10000)})()`;

export async function NotReady() {
  const { business_info: b } = await getPublicSettings();
  return (
    <>
      <div id="not-ready" hidden role="alert" className="fixed inset-x-0 bottom-0 z-50 border-t border-[#e9d9bf] bg-[#fbf3e1] px-4 py-4 text-[0.95rem] leading-relaxed">
        <div className="mx-auto flex max-w-3xl gap-3">
          <TriangleAlert className="mt-0.5 size-5 shrink-0" aria-hidden />
          <div className="min-w-0 space-y-1">
            <p className="font-bold">ボタンが、まだ使えません</p>
            <p>ページの準備に時間がかかっています。電波のよい所で、ページを読み込み直してください。</p>
            <p>何度試しても同じときは、スマートフォンのOSが古いかもしれません。OSを新しくするか、ほかのスマートフォンやパソコンでお試しください。</p>
            {b.phone && b.phone !== "（未設定）" ? <p>お電話でもご注文いただけます：<TelLink phone={b.phone} /></p> : null}
          </div>
        </div>
      </div>
      <noscript>
        <p className="fixed inset-x-0 bottom-0 z-50 border-t border-[#e9d9bf] bg-[#fbf3e1] px-4 py-4 text-center text-[0.95rem] leading-relaxed">ボタンを使うには、ブラウザーの設定で JavaScript をオンにしてください。</p>
      </noscript>
      <script dangerouslySetInnerHTML={{ __html: WATCH }} />
      <ReadyMark />
    </>
  );
}
