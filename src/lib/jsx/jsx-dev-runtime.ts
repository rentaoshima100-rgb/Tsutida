// 開発のとき（next dev・テスト）の変換先。中身は jsx-runtime.ts と同じ

import Link from "next/link";
import * as react from "react/jsx-dev-runtime";
import { softened } from "./soften";

export type { JSX } from "react/jsx-dev-runtime";
export const Fragment = react.Fragment;

type Dev = (type: unknown, props: unknown, ...rest: unknown[]) => unknown;
const extra = new Set<unknown>([Fragment, Link]);
export const jsxDEV: Dev = (type, props, ...rest) => (react as unknown as { jsxDEV: Dev }).jsxDEV(type, softened(type, props, extra), ...rest);
