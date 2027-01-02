"use client";

import { ActionForm } from "@/components/admin/action-form";
import { unlinkChild } from "./actions";

/** 間違えて登録したお子さまの取り消し（ご注文がまだないときだけ） */
export function UnlinkForm({ childId, fiscalYear, name, classLabel }: { childId: string; fiscalYear: number; name: string; classLabel: string }) {
  return (
    <ActionForm
      action={unlinkChild.bind(null, childId, fiscalYear)}
      confirm={`${name}さん（${classLabel}）の登録を取り消します。よろしいですか？\nもう一度登録するときは、登録コードを入力してください。`}
      className="w-full text-right"
    >
      <button type="submit" className="min-h-11 text-sm text-muted-foreground underline underline-offset-4">登録を取り消す</button>
    </ActionForm>
  );
}
