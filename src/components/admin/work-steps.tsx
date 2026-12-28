import Link from "next/link";

const STEPS = [["production", "1. 集計・制作"], ["sorting", "2. 仕分け（学校・園へ納品）"], ["shipping", "3. 発送（郵送）"]] as const;

/** 集計 → 仕分け → 発送。選んだ行事を持ったまま移る（選び直しをなくす） */
export function WorkSteps({ current, eventId }: { current: (typeof STEPS)[number][0]; eventId: string }) {
  return (
    <nav aria-label="作業の順番" className="flex flex-wrap gap-2 text-sm">
      {STEPS.map(([key, label]) => (
        <Link key={key} href={`/admin/${key}${eventId ? `?event=${eventId}` : ""}`} aria-current={key === current ? "page" : undefined} className={`whitespace-nowrap rounded-lg border px-3 py-1.5 ${key === current ? "border-2 border-ink bg-white font-bold" : "bg-white text-brand underline"}`}>{label}</Link>
      ))}
    </nav>
  );
}
