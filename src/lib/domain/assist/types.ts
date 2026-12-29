// 文を読み取って、画面の欄を埋めるための形。読み取った値は必ず人が見てから使う

/** どの言葉から取ったか（欄の下に出す） */
export type Sources = Partial<Record<string, string>>;

export type EventDraft = {
  schoolId?: string;
  name?: string;
  heldOn?: string;
  saleDate?: string;
  saleTime?: string;
  deadlineDate?: string;
  deadlineTime?: string;
  scope?: "all" | "grades";
  grades?: string[];
  deliveryMethod?: "either" | "school" | "mail";
  discs?: { media: "dvd" | "bluray"; price: number | null; secondPrice: number | null }[];
  /** 「ブルーレイはいりません」「DVDのみ」と書いてあったもの */
  notSold?: ("dvd" | "bluray")[];
  contents?: string;
};

export type OrderDraft = {
  eventId?: string;
  children: { grade?: string; className?: string; name?: string; kana?: string; quantities: Record<string, number> }[];
  buyerName?: string;
  buyerKana?: string;
  buyerPhone?: string;
  buyerEmail?: string;
  postalCode?: string;
  address?: string;
  deliveryMethod?: "school" | "mail";
  paymentMethod?: "konbini" | "bank_transfer" | "cash";
};

export type ReadResult<T> = {
  draft: T;
  sources: Sources;
  /** 書いてないこと・聞くこと */
  asks: string[];
  /** 読み取れたが、確かめてほしいこと */
  warnings: string[];
  /** どの欄にも使わなかった言葉。黙って捨てない */
  unused?: string[];
  by: "rules" | "ai";
};
