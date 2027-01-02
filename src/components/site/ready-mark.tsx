"use client";

import { useEffect } from "react";

/** 画面のプログラムが動き始めた印を付けて、「ボタンが、まだ使えません」の案内（not-ready.tsx）を消す */
export function ReadyMark() {
  useEffect(() => {
    document.documentElement.dataset.ready = "1";
    const box = document.getElementById("not-ready");
    if (box) box.hidden = true;
  }, []);
  return null;
}
