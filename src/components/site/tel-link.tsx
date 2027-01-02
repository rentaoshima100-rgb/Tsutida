/** 押すと電話がかかる電話番号 */
export function TelLink({ phone }: { phone: string }) {
  return (
    <a href={`tel:${phone.replace(/[^\d+]/g, "")}`} className="tap whitespace-nowrap font-bold underline underline-offset-4">
      {phone}
    </a>
  );
}
