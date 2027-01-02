import { createHash } from "node:crypto";
import type { NextConfig } from "next";

// 画面のボタンには、Next.js がこの鍵から作る番号が付いている。鍵を決めておかないと、14日ごとに作り直されて番号が変わり、
// サイトを新しくしたときに注文の途中だった人のボタンが、どれも押せなくなる（Server Action was not found）。
// いつも同じ鍵になるように、もとからある秘密の値をもとにして作る（この鍵から、もとの値は分からない）
if (!process.env.NEXT_SERVER_ACTIONS_ENCRYPTION_KEY && process.env.SUPABASE_SECRET_KEY) {
  process.env.NEXT_SERVER_ACTIONS_ENCRYPTION_KEY = createHash("sha256").update(`server-actions:${process.env.SUPABASE_SECRET_KEY}`).digest("base64");
}

// 画面はほぼすべてログイン中の利用者ごとに変わるため、Cache Components は使わず、
// リクエストごとに描く従来の方式にする（保守の手間を小さくするため）
// 画面のプログラムが通信してよい相手を、このサイトだけにする。動画を調べる部品（MediaPipe）は、使われ方の数字を
// Google に送ろうとするが、これでブラウザーが止める。お子さまの映像も、ほかのサイトには送りようがない。
// ログインの画面から管理画面へは、ページを読み込み直さずに移るので、全部のページに付ける。Preview だけ、Vercel のコメント機能を通す
const connect = ["'self'", ...(process.env.VERCEL_ENV === "preview" ? ["https://vercel.live", "wss://ws-us3.pusher.com"] : [])].join(" ");
const securityHeaders = [
  { key: "Content-Security-Policy", value: `connect-src ${connect}` },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // 画像の登録など、フォームで送れる大きさ（初期値は 1MB。超えるとページごとエラーになる）
  experimental: { serverActions: { bodySizeLimit: "4mb" } },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  // PDF の日本語フォントを関数に含める（13章）
  outputFileTracingIncludes: {
    "/admin/**/*": ["./assets/fonts/**/*"],
    "/api/**/*": ["./assets/fonts/**/*"],
    "/mypage/**/*": ["./assets/fonts/**/*"],
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
