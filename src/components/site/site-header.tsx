import Link from "next/link";
import { getMember } from "@/lib/server/auth";

export async function SiteHeader() {
  const member = await getMember();
  return (
    <header className="border-b border-border bg-background">
      {/* 画面を拡大して見ている人（幅が320pxより狭くなる）には、メニューを次の行に送る。スマホ幅（〜393px）でもサイト名とボタンが折り返さないよう、狭いときは余白と文字を少し詰める */}
      <div className="mx-auto flex max-w-3xl items-center justify-between gap-2 px-3 py-2 min-[400px]:gap-3 min-[400px]:px-4 max-[20rem]:flex-wrap max-[20rem]:gap-y-0 [.translated-ltr_&]:flex-wrap [.translated-ltr_&]:gap-y-0">
        {/* 店の名前は、ブラウザーの翻訳で変えない（チラシの名前と同じにしておく）。訳したメニューが長いときは、次の行に送る（Chrome は、翻訳すると <html> に translated-ltr を付ける） */}
        <Link href={member ? "/events" : "/"} translate="no" className="flex min-h-11 min-w-0 flex-col justify-center leading-tight">
          <span className="text-[0.7rem] font-bold tracking-wide text-muted-foreground">ツチダ映像</span>
          {/* サイト名はデザインの指定どおり、丸ゴシックのテラコッタ色。狭い画面（320px）でも1行に収める */}
          <span className="whitespace-nowrap font-display text-[0.72rem] font-bold tracking-0 text-brand min-[340px]:text-[0.85rem] min-[340px]:tracking-[0.04em] min-[380px]:text-[0.95rem] min-[380px]:tracking-[0.08em] min-[400px]:text-[1.05rem]">
            スクールムービーストア
          </span>
        </Link>
        {member ? (
          <nav aria-label="会員メニュー" className="flex shrink-0 items-center gap-1 text-sm">
            <Link href="/events" className="inline-flex min-h-11 items-center whitespace-nowrap rounded-lg px-2.5 font-bold hover:bg-accent">
              行事
            </Link>
            <Link href="/mypage" className="inline-flex min-h-11 items-center whitespace-nowrap rounded-lg px-2.5 font-bold hover:bg-accent">
              マイページ
            </Link>
          </nav>
        ) : (
          <nav aria-label="ログイン" className="flex shrink-0 items-center gap-1 text-sm min-[400px]:gap-2">
            <Link href="/login" className="inline-flex min-h-11 items-center whitespace-nowrap rounded-lg px-1.5 font-bold hover:bg-accent min-[360px]:px-2.5 min-[400px]:px-3">
              ログイン
            </Link>
            <Link href="/signup" className="inline-flex min-h-11 items-center whitespace-nowrap rounded-lg bg-brand px-2 min-[360px]:px-2.5 font-bold text-white hover:bg-brand-strong min-[400px]:px-3">
              会員登録
            </Link>
          </nav>
        )}
      </div>
    </header>
  );
}
