import { afterEach, describe, expect, it, vi } from "vitest";

// 動画を調べる部品（MediaPipe）が、使われ方の数字を Google に送るのを、ブラウザーに止めさせている。
// この行が消えると「動画はパソコンの中だけで調べます。ほかの会社にも送りません」と書けなくなる
const csp = async () => {
  vi.resetModules();
  const { default: config } = await import("../../next.config");
  const all = (await config.headers!()).find((h) => h.source === "/:path*")!;
  return all.headers.find((h) => h.key === "Content-Security-Policy")?.value;
};
afterEach(() => vi.unstubAllEnvs());

describe("画面のプログラムが通信してよい相手", () => {
  it("本番では、このサイトだけ", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    expect(await csp()).toBe("connect-src 'self'");
  });
  it("Preview では、Vercel のコメント機能だけを足す。Google は入れない", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    const v = (await csp())!;
    expect(v.split(" ").slice(1)).toEqual(["'self'", "https://vercel.live", "wss://ws-us3.pusher.com"]);
    expect(v).not.toMatch(/google/);
  });
});
