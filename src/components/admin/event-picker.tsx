import { AutoSubmitSelect } from "@/components/admin/auto-submit-select";
import { EventOptions } from "@/components/admin/event-options";
import { eventOptions } from "@/lib/server/event-options";
import { selectClass } from "@/components/admin/ui";
import { createAdminClient } from "@/lib/supabase/server";

/** 行事を選ぶ（A10〜A12・A06）。年度の新しい順に、すべての行事 */
export async function EventPicker({ value, publishedOnly }: { value: string; publishedOnly?: boolean }) {
  const events = await eventOptions({ publishedOnly });
  return (
    <form className="flex flex-wrap items-end gap-2 rounded-xl border bg-white p-3 text-sm">
      <label className="min-w-0 max-w-full space-y-1">
        <span className="block text-xs text-muted-foreground">行事</span>
        <AutoSubmitSelect name="event" defaultValue={value} className={`${selectClass} min-w-0 w-[40rem]`}>
          <option value="" disabled>選ぶ</option>
          <EventOptions events={events} />
        </AutoSubmitSelect>
      </label>
    </form>
  );
}

export async function pickedEvent(eventId: string) {
  if (!/^[0-9a-f-]{36}$/.test(eventId)) return null;
  const { data } = await createAdminClient()
    .from("events")
    .select("id, name, deadline_at, late_enabled, late_until, production_fixed_at, late_production_fixed_at, school:schools!inner(name)")
    .eq("id", eventId)
    .maybeSingle();
  return data;
}
