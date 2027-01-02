// このサイトの JSX の変換先（tsconfig の jsxImportSource）。React の変換に、「言葉の途中で行が変わらないようにする」処理だけを足している。
// 画面の文をひとつずつ部品で包まなくても、全部のページの、全部の文に効く。くわしくは soften.ts。
// 使わないファイルは、先頭に「@jsxImportSource react」と書く（PDF の部品など、HTML ではないもの）

import Link from "next/link";
import * as react from "react/jsx-runtime";
import { softened } from "./soften";

export type { JSX } from "react/jsx-runtime";
export const Fragment = react.Fragment;

const extra = new Set<unknown>([Fragment, Link]);
export const jsx: typeof react.jsx = (type, props, key) => react.jsx(type, softened(type, props, extra), key);
export const jsxs: typeof react.jsxs = (type, props, key) => react.jsxs(type, softened(type, props, extra), key);
