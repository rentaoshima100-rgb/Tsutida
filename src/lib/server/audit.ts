import "server-only";
import { createAdminClient } from "@/lib/supabase/server";
import type { Json } from "@/lib/database.types";

// 操作の記録（14章）：注文の状態の変更、返金、登録コードの再発行、つながりの解除、設定の変更

export type AuditEntry = {
  actorId: string | null;
  actorType: "staff" | "member" | "system";
  action: string;
  targetType?: string;
  targetId?: string;
  detail?: Record<string, unknown>;
};

export async function writeAudit(entry: AuditEntry | AuditEntry[]) {
  const rows = (Array.isArray(entry) ? entry : [entry]).map((e) => ({
    actor_id: e.actorId,
    actor_type: e.actorType,
    action: e.action,
    target_type: e.targetType ?? null,
    target_id: e.targetId ?? null,
    detail: (e.detail ?? {}) as { [key: string]: Json },
  }));
  if (rows.length === 0) return;
  const { error } = await createAdminClient().from("audit_logs").insert(rows);
  if (error) throw error;
}

/** 操作の名前（A17 の表示） */
export const AUDIT_ACTION_LABEL: Record<string, string> = {
  "order.paid_cash": "現金の入金を確認",
  "order.cancel": "注文の取り消し",
  "order.cancel_items": "明細の取り消し・返金",
  "order.refund_retry": "返金のやり直し",
  "order.memo": "注文のメモ",
  "order.exchange": "交換対応の記録",
  "order.exchange_edit": "交換対応の記録を直した",
  "order.proxy_create": "代理注文の作成",
  "order.contact": "連絡先・お届け先の変更",
  "order.undo": "押し間違いを戻した（入金・発送・納品）",
  "inquiry.reply": "問い合わせへの返信",
  "inquiry.close": "問い合わせを対応済みに",
  "inquiry.create": "問い合わせの取り込み",
  "event.fix_production": "本数の確定",
  "order.attention_clear": "要対応の解除",
  "items.in_production": "制作中に変更",
  "items.delivered": "納品済みに変更",
  "items.shipped": "発送済みに変更",
  "code.issue": "登録コードの発行",
  "code.reissue": "登録コードの変更",
  "code.revoke": "登録コードの無効化",
  "child.correct": "お子さまの名前・クラスの直し",
  "link.revoke": "つながりの解除",
  "event.create": "行事の作成",
  "event.delete": "行事の削除",
  "class.delete": "クラスの削除",
  "school.delete": "学校・園の削除",
  "event.update": "行事の変更",
  "event.publish": "行事の公開",
  "event.unpublish": "行事の非公開",
  "event.extend_deadline": "締切の延長",
  "event.cancel": "行事の中止",
  "product.cancel": "商品の中止",
  "event.late_notice": "締切後の受付のお知らせ",
  "video.read": "動画を調べた結果の保存",
  "sample.create": "見本の動画を出した",
  "sample.stop": "見本の動画を止めた",
  "sample.start": "見本の動画をまた出した",
  "sample.delete": "見本の動画を消した",
  "school.create": "学校・園の登録",
  "school.update": "学校・園の変更",
  "class.save": "クラスの変更",
  "class.merge": "クラスをまとめた",
  "year.copy_classes": "前年のクラスをコピー",
  "settings.update": "設定の変更",
  "template.update": "メールの文面の変更",
  "mail.admin_message": "個別のお知らせの送信",
  "mail.resend": "メールの送り直し",
  "staff.create": "管理者の追加",
  "staff.update": "管理者の変更",
  "member.link_revoke": "つながりの解除",
  "member.export": "会員名簿の出力",
  "member.withdraw": "退会",
  "member.consent": "お知らせの同意の変更",
};
