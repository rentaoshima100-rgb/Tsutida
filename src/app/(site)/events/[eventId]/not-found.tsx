import Link from "next/link";
import { NotFoundBody } from "@/components/site/not-found-body";

// 対象でない学年・クラスの行事や、非公開になった行事のアドレスを開いたとき（家族から送られてきた場合など）
export default function EventNotFound() {
  return (
    <NotFoundBody title="この行事は表示できません">
      <p className="leading-8">次のどれかの場合は、表示されません。</p>
      <ul className="list-disc space-y-1 pl-6 leading-8">
        <li>お子さまのクラスが、この行事の対象ではない</li>
        <li>お子さまの登録がまだ済んでいない（<Link href="/mypage/children" className="font-bold text-brand underline underline-offset-4">お子さまを登録する</Link>）</li>
        <li>この行事の販売が取りやめになった</li>
      </ul>
    </NotFoundBody>
  );
}
