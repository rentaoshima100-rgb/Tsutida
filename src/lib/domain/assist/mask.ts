// AI に渡す前に、電話・メール・郵便番号・分かっている名前を記号に置き換える。返ってきた文では元に戻す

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
    t = t.replace(/(?<![\d-])[0０][\d０-９]{1,4}[-ー−(（\s]?[\d０-９]{1,4}[-ー−)）\s]?[\d０-９]{3,4}(?![\d-])/g, (v) => (v.normalize("NFKC").replace(/\D/g, "").length >= 10 ? token("P", v) : v));
    t = t.replace(/〒?\s?(?<!\d)[\d０-９]{3}[-ー−][\d０-９]{4}(?!\d)/g, (v) => token("Z", v));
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
