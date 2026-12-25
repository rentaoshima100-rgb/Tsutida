import type { Metadata } from "next";
import { NotFoundBody } from "@/components/site/not-found-body";
import { SiteFooter } from "@/components/site/site-footer";
import { SiteHeader } from "@/components/site/site-header";

export const metadata: Metadata = { title: "ページが見つかりません", robots: { index: false } };

export default function NotFound() {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8"><NotFoundBody /></main>
      <SiteFooter />
    </>
  );
}
