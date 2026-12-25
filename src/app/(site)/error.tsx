"use client";

import { ErrorBody } from "@/components/site/error-body";

export default function SiteError({ error, retry }: { error: unknown; retry: () => void }) {
  return <ErrorBody error={error} retry={retry} />;
}
