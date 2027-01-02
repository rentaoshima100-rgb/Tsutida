import type { Metadata, Viewport } from "next";
import { Noto_Sans_JP, Zen_Maru_Gothic } from "next/font/google";
import { Toaster } from "@/components/ui/sonner";
import { isDemo } from "@/lib/demo";
import "./globals.css";

// デザインの指定のフォント。本文は Noto Sans JP、見出しとサイト名は Zen Maru Gothic
const noto = Noto_Sans_JP({ weight: ["400", "500", "700"], subsets: ["latin"], variable: "--font-noto", display: "swap", preload: false });
const zenMaru = Zen_Maru_Gothic({ weight: ["500", "700"], subsets: ["latin"], variable: "--font-zen-maru", display: "swap", preload: false });

export const metadata: Metadata = {
  title: {
    default: "ツチダ映像 DVD・Blu-ray ネット注文",
    template: "%s｜ツチダ映像 DVD・Blu-ray ネット注文",
  },
  description: "ツチダ映像が撮影した、幼稚園・保育園・こども園と小学校の行事のDVD・Blu-rayを注文できるサイトです。",
  // デモは、検索に出さない（保護者が本物と間違えて注文しないように）
  robots: { index: !isDemo(), follow: !isDemo() },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#b8501c",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ja" className={`${noto.variable} ${zenMaru.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col bg-background text-foreground">
        {children}
        <Toaster position="top-center" richColors />
      </body>
    </html>
  );
}
