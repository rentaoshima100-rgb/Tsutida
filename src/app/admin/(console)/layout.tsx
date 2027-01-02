import type { Metadata } from "next";
import { CommandBar } from "@/components/admin/command-bar";
import { AdminNav } from "@/components/admin/nav";
import { requireStaff } from "@/lib/server/auth";
import { adminSignOut } from "../login/actions";

export const metadata: Metadata = { title: { default: "管理画面", template: "%s｜管理画面" }, robots: { index: false } };

export default async function AdminLayout({ children }: LayoutProps<"/admin">) {
  const staff = await requireStaff();
  return (
    <div className="admin-console flex min-h-screen bg-[#f7f4ef] print:block print:bg-white">
      <aside className="sticky top-0 hidden h-screen w-56 shrink-0 overflow-y-auto bg-sidebar p-3 text-sidebar-foreground lg:block print:hidden">
        <div className="mb-4 px-3 py-2">
          <p className="whitespace-nowrap font-display text-[0.95rem] font-bold tracking-[0.08em] text-[#f4a46e]">スクールムービーストア</p>
          <p className="mt-0.5 text-xs text-[#a89c90]">管理画面</p>
        </div>
        <AdminNav />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between gap-3 border-b bg-white px-4 py-2.5 text-sm max-[359px]:gap-2 max-[359px]:px-3 md:px-5 print:hidden">
          <details className="lg:hidden">
            <summary className="cursor-pointer whitespace-nowrap py-1.5 font-bold">メニュー</summary>
            <div className="absolute z-20 mt-2 max-h-[calc(100dvh-5rem)] w-64 overflow-y-auto rounded-xl bg-sidebar p-3 text-sidebar-foreground shadow-lg">
              <AdminNav />
              <form action={adminSignOut} className="mt-3 border-t border-white/15 pt-3 sm:hidden">
                <button type="submit" className="w-full rounded-lg px-3 py-2 text-left text-sm underline">ログアウト（{staff.name}）</button>
              </form>
            </div>
          </details>
          <CommandBar />
          <div className="hidden min-w-0 items-center gap-2 sm:flex md:gap-3">
            <span className="truncate">
              {staff.name}（{staff.role === "maintainer" ? "保守" : "管理者"}）
            </span>
            <form action={adminSignOut} className="shrink-0">
              <button type="submit" className="whitespace-nowrap rounded-md px-2 py-1.5 text-muted-foreground underline hover:bg-accent">ログアウト</button>
            </form>
          </div>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 space-y-5 p-4 md:p-5 print:max-w-none print:p-0">{children}</main>
      </div>
    </div>
  );
}
