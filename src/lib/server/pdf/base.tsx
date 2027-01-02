/** @jsxImportSource react */
import "server-only";
import path from "node:path";
import { Font, renderToBuffer, StyleSheet, Text, View } from "@react-pdf/renderer";
import QRCode from "qrcode";
import type { ComponentProps, ReactElement } from "react";
import { toSjisText } from "@/lib/domain/text";
import { phrases } from "@/lib/typography/phrases";

// PDF はサーバーでその場で作り、保存しない（13章）。日本語フォントは Noto Sans JP（OFL）

// 全角の記号・かな・漢字（U+3000〜U+30FF、U+3400〜U+9FFF、U+F900〜U+FAFF、U+FF00〜U+FFEF）
const CJK = /[\u3000-\u30ff\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/;
const NO_LINE_START = new Set(Array.from("、。，．・：；？！）〕］｝〉》」』】ゝゞーぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ々…‥,.)]}!?％%"));
const NO_LINE_END = new Set(Array.from("（〔［｛〈《「『【([{"));

/** 1文字ずつに分ける。行頭に「）」「。」などが来ない・行末に「（」などが残らないよう、その文字は前の文字とまとめる（禁則） */
function letters(word: string): string[] {
  const parts: string[] = [];
  for (const c of Array.from(word)) {
    const prev = parts[parts.length - 1];
    if (prev !== undefined && (NO_LINE_START.has(c) || NO_LINE_END.has(prev.slice(-1)))) parts[parts.length - 1] = prev + c;
    else parts.push(c);
  }
  return parts;
}

let registered = false;
export function ensureFonts() {
  if (registered) return;
  const dir = path.join(process.cwd(), "assets", "fonts");
  Font.register({
    family: "NotoSansJP",
    fonts: [
      { src: path.join(dir, "NotoSansJP-Regular.ttf"), fontWeight: "normal" },
      { src: path.join(dir, "NotoSansJP-Bold.ttf"), fontWeight: "bold" },
    ],
  });
  // 日本語は語の切れ目に空白がないので、1文字ずつ折り返せるようにする（間の "" は、折った所に「-」を付けないため）
  Font.registerHyphenationCallback((word) => (CJK.test(word) ? letters(word).flatMap((p) => [p, ""]) : [word]));
  registered = true;
}

export const base = StyleSheet.create({
  page: { fontFamily: "NotoSansJP", fontSize: 10, color: "#2b2724", padding: 36 },
  h1: { fontSize: 16, fontWeight: "bold", marginBottom: 6 },
  h2: { fontSize: 12, fontWeight: "bold", marginTop: 10, marginBottom: 4 },
  muted: { color: "#6b625b" },
  small: { fontSize: 8 },
  bold: { fontWeight: "bold" },
});

type Style = ComponentProps<typeof View>["style"];

/**
 * 文章と、長くなる題。画面と同じ決まりで、言葉の途中（「くださ｜い」）で行が変わらないように、まとまりごとに並べる。
 * react-pdf は漢字・かな・カナの境目で文を切ってから行を決めるので、1つの Text に「折ってよい所」だけを伝えることはできない。
 * box：外側のすき間など
 */
export function Para({ children, style, box }: { children: string; style?: Style; box?: Style }) {
  return (
    <View style={box}>
      {children.split("\n").map((line, i) => (
        <View key={i} style={{ flexDirection: "row", flexWrap: "wrap" }}>
          {/* まとまりの終わりの空白は、そのままだと消える */}
          {phrases(line || " ").map((p, j) => <Text key={j} style={[{ maxWidth: "100%" }, ...(Array.isArray(style) ? style : style ? [style] : [])]}>{p.text.replaceAll(" ", "\u00a0")}</Text>)}
        </View>
      ))}
    </View>
  );
}

export async function qrDataUrl(text: string): Promise<string> {
  return QRCode.toDataURL(text, { errorCorrectionLevel: "M", margin: 1, width: 300 });
}

export async function renderPdf(doc: ReactElement): Promise<Buffer> {
  ensureFonts();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return renderToBuffer(doc as any);
}

export function pdfResponse(buffer: Buffer, filename: string, inline = true): Response {
  return new Response(new Uint8Array(buffer) as unknown as BodyInit, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(filename)}`,
      "Cache-Control": "private, no-store",
    },
  });
}

/** Shift_JIS では「?」になってしまう字（送り状に使う前に、画面で知らせる） */
export async function sjisMissing(text: string): Promise<string[]> {
  const iconv = await import("iconv-lite");
  return [...new Set(Array.from(toSjisText(text)).filter((c) => c !== "?" && iconv.default.encode(c, "CP932").toString("latin1") === "?"))];
}

/** CSV（Excel 向けは BOM つき UTF-8、発送サービスによっては Shift_JIS。13章） */
export async function csvResponse(rows: (string | number | null | undefined)[][], filename: string, encoding: "utf8bom" | "sjis" = "utf8bom"): Promise<Response> {
  const text = rows
    .map((r) =>
      r
        .map((v) => {
          const s = v === null || v === undefined ? "" : String(v);
          // 表計算ソフトの数式として読まれないようにする
          const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
          return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
        })
        .join(","),
    )
    .join("\r\n");
  let body: Buffer;
  if (encoding === "sjis") {
    const iconv = await import("iconv-lite");
    body = iconv.default.encode(toSjisText(text.replace(/\r\n/g, "\n")).replace(/\n/g, "\r\n") + "\r\n", "CP932");
  } else {
    body = Buffer.from("\uFEFF" + text + "\r\n", "utf8");
  }
  return new Response(new Uint8Array(body) as unknown as BodyInit, {
    headers: {
      "Content-Type": `text/csv; charset=${encoding === "sjis" ? "Shift_JIS" : "UTF-8"}`,
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
      "Cache-Control": "private, no-store",
    },
  });
}
