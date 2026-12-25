import Link from "next/link";
import { Button } from "@/components/ui/button";

export default function AdminNotFound() {
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">見つかりません</h1>
      <p>消したか、アドレスが違います。</p>
      <Button asChild variant="outline"><Link href="/admin">ダッシュボードに戻る</Link></Button>
    </div>
  );
}
