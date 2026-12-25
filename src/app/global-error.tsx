"use client";

import { ErrorBody } from "@/components/site/error-body";
import "./globals.css";

// いちばん外側（ヘッダーなどの共通の部分）でエラーになったとき
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="ja">
      <body className="bg-background text-foreground">
        <main className="mx-auto w-full max-w-3xl px-4 py-12"><ErrorBody error={error} retry={retry} /></main>
      </body>
    </html>
  );
}
