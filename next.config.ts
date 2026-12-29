import type { NextConfig } from "next";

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
