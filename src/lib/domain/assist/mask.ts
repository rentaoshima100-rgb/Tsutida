// AI に渡す前に、電話・メール・郵便番号・分かっている名前を記号に置き換える。返ってきた文では元に戻す

const D = "[\\d０-９]";
/** 番号の間に入るもの：いろいろな長さの横棒、かっこ、空白、「の」、読点 */
const BARS = "\\-－‐‑‒–—―−ーｰ";
const SEP = `[${BARS}()（）\\s.．・の、,]{0,2}`;

export type MaskMap = Record<string, string>;

export function maskPersonal(texts: string[], names: string[] = []): { texts: string[]; map: MaskMap } {
  const map: MaskMap = {};
  const byValue = new Map<string, string>();
  const token = (prefix: string, value: string) => {
    const known = byValue.get(value);
    if (known) return known;
    const t = `[[${prefix}${Object.keys(map).length + 1}]]`;
    map[t] = value;
    byValue.set(value, t);
    return t;
  };
  // 長い名前から置き換える（「山田」で「山田花子」が途切れないように）
  const list = [...new Set(names.map((n) => n.trim()).filter((n) => n.length >= 2))].sort((a, b) => b.length - a.length);
  const out = texts.map((text) => {
    let t = text;
    t = t.replace(/[^\s@<>（）()「」、。]+@[^\s@<>（）()「」、。]+\.[a-zA-Z0-9.\-]+/g, (v) => token("M", v));
    // 全角の数字と「－」、「090の1234の5678」「090、1234、5678」のような書き方も伏せる
    t = t.replace(new RegExp(`(?<![\\d０-９])[0０]${D}{1,4}${SEP}${D}{1,4}${SEP}${D}{3,4}(?![\\d０-９])`, "g"), (v) => (/^\d{10,11}$/.test(v.normalize("NFKC").replace(/\D/g, "")) ? token("P", v) : v));
    t = t.replace(new RegExp(`〒?\\s?(?<![\\d０-９])${D}{3}\\s?[${BARS}の]\\s?${D}{4}(?![\\d０-９])`, "g"), (v) => token("Z", v));
    for (const n of list) {
      const re = new RegExp([...n.replace(/\s/g, "")].map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[\\s　]?"), "g");
      t = t.replace(re, (v) => token("N", v));
    }
    return t;
  });
  return { texts: out, map };
}

export function unmask(text: string, map: MaskMap): string {
  return text.replace(/\[\[[A-Z]\d+\]\]/g, (t) => map[t] ?? t);
}
