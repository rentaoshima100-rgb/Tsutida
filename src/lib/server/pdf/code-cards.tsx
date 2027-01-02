/** @jsxImportSource react */
import "server-only";
import { Document, Image, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import { base, Para } from "./base";

// 登録コードのカード（A03）：A4 に 2列×5段（1枚 91×55mm）。全員共通のコードなので、10枚とも同じ内容。
// 必要な枚数だけ印刷して、切って配る

export type CardData = {
  code: string; // 4文字ずつハイフンで区切った形
  qr: string; // data URL
  schoolName: string;
  fiscalYear: number;
  siteUrl: string;
};

const MM = 72 / 25.4;
const s = StyleSheet.create({
  page: { ...base.page, padding: 0, paddingTop: 11 * MM, paddingLeft: 14 * MM, flexDirection: "row", flexWrap: "wrap" },
  card: {
    width: 91 * MM,
    height: 55 * MM,
    padding: 3.5 * MM,
    borderWidth: 0.5,
    borderColor: "#a89c90",
    borderStyle: "dashed",
    flexDirection: "column",
    justifyContent: "space-between",
  },
  row: { flexDirection: "row", justifyContent: "space-between" },
  title: { fontSize: 7.5, color: "#6b625b" },
  heading: { fontSize: 11, fontWeight: "bold" },
  meta: { fontSize: 9 },
  code: { fontSize: 18, fontWeight: "bold", letterSpacing: 2, textAlign: "center", backgroundColor: "#f7f4ef" },
  how: { fontSize: 8, color: "#2b2724", lineHeight: 1.35 },
  // 下の帯とくっつくと読み取りにくいので、説明が4行になってもすき間が残る大きさにする
  qr: { width: 20 * MM, height: 20 * MM },
});

/** 学校・園ごとに1ページ（A4 に10枚） */
export function CodeCardsDocument({ cards }: { cards: CardData[] }) {
  return (
    <Document title="登録コードのカード" author="ツチダ映像">
      {cards.map((card) => <Page key={card.code} size="A4" style={s.page}>
        {Array.from({ length: 10 }, (_, i) => (
          <View key={i} style={s.card} wrap={false}>
            <View style={s.row}>
              <View style={{ flex: 1, paddingRight: 4 }}>
                <Text style={s.title}>ツチダ映像 DVD・Blu-ray ネット注文</Text>
                <Text style={s.heading}>登録コード</Text>
                <Para style={s.meta}>{card.schoolName}</Para>
                <Text style={s.meta}>{card.fiscalYear}年度</Text>
              </View>
              {/* eslint-disable-next-line jsx-a11y/alt-text */}
              <Image src={card.qr} style={s.qr} />
            </View>
            <Text style={s.code}>{card.code}</Text>
            <Para style={s.how}>
              {`QRコードか「${card.siteUrl}」から会員登録をして、このコードを入力してください。ご家族もきょうだいも、同じコードです。ほかの方には教えないでください。`}
            </Para>
          </View>
        ))}
      </Page>)}
    </Document>
  );
}
