"use client";

import { useEffect, useRef, useState } from "react";
import { SubmitButton } from "@/components/forms/submit-button";
import { useSend } from "@/components/forms/use-send";
import { Notice } from "@/components/site/notice";
import { initialFormState, type FormState } from "@/lib/form";

// ジャケット画像の登録。選んだ画像を、保護者の画面と同じ形（縦長 3:4）でその場に出し、
// 大きさが合っているかを登録の前に確かめられるようにする

/** 保護者の画面では、縦長 3:4 の枠いっぱいに出す（はみ出す部分は切れる） */
const RATIO = 3 / 4;
const RECOMMENDED = { width: 900, height: 1200 };
const MINIMUM = { width: 600, height: 800 };
/** 選べる元の画像の上限（登録の前に軽くするので、大きめでもよい） */
const MAX_ORIGINAL_BYTES = 20 * 1024 * 1024;
/** サーバーに送れる上限（これを超えるとサーバーが受け取れない） */
const MAX_SEND_BYTES = 3 * 1024 * 1024;
/** 送る前に、長い辺をこのピクセル数までに縮める */
const SEND_LONG_SIDE = 1600;
const TYPES = ["image/jpeg", "image/png", "image/webp"];

type Picked = { url: string; name: string; bytes: number; sendBytes: number; width: number; height: number };

function formatBytes(n: number) {
  return n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(n / 1024))}KB`;
}

function Frame({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <figure className="w-32 shrink-0 space-y-1 sm:w-36">
      <div className="aspect-[3/4] w-full overflow-hidden rounded-lg border bg-surface">{children}</div>
      <figcaption className="text-center text-xs text-muted-foreground">{label}</figcaption>
    </figure>
  );
}

export function JacketUpload({
  action,
  currentUrl,
}: {
  action: (prev: FormState, fd: FormData) => Promise<FormState>;
  currentUrl: string | null;
}) {
  const [state, formAction, keepOnLost] = useSend(action, initialFormState);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // 登録できたら、選んだ画像の表示を消す（「いまの画像」に新しい画像が出る）
  const [seen, setSeen] = useState(state);
  if (state !== seen) {
    setSeen(state);
    if (state.ok) setPicked(null);
  }
  useEffect(() => {
    if (state.ok && inputRef.current) inputRef.current.value = "";
  }, [state]);
  // 使い終えたプレビュー用のアドレスを片付ける
  const pickedUrl = picked?.url;
  useEffect(() => {
    return () => {
      if (pickedUrl) URL.revokeObjectURL(pickedUrl);
    };
  }, [pickedUrl]);

  /**
   * 選んだ画像を、登録の前に軽くする（長い辺を 1600 ピクセルまでに縮めて JPEG にする）。
   * スマートフォンやデジタルカメラの写真は数MBあり、そのまま送るとサーバーが受け取れないため
   */
  async function shrink(img: HTMLImageElement, name: string): Promise<File | null> {
    const scale = Math.min(1, SEND_LONG_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    const g = canvas.getContext("2d");
    if (!g) return null;
    g.fillStyle = "#ffffff"; // 透明な部分は白にする
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.86));
    if (!blob) return null;
    return new File([blob], `${name.replace(/\.[^.]+$/, "")}.jpg`, { type: "image/jpeg" });
  }

  function onPick(file: File | undefined) {
    setProblem(null);
    setPicked(null);
    if (!file) return;
    if (!TYPES.includes(file.type)) {
      setProblem("JPEG・PNG・WebP の画像を選んでください。");
      if (inputRef.current) inputRef.current.value = "";
      return;
    }
    if (file.size > MAX_ORIGINAL_BYTES) {
      setProblem(`画像は20MB以下にしてください（選んだ画像は ${formatBytes(file.size)}）。`);
      if (inputRef.current) inputRef.current.value = "";
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new window.Image();
    img.onload = async () => {
      let send: File = file;
      try {
        const small = await shrink(img, file.name);
        // 縮めたものを、送るファイルとして入力欄に入れ直す
        if (small && inputRef.current && typeof DataTransfer !== "undefined") {
          const dt = new DataTransfer();
          dt.items.add(small);
          inputRef.current.files = dt.files;
          send = small;
        }
      } catch {
        // 縮められなかったときは、元の画像のまま送る（大きすぎる場合は下で止める）
      }
      if (send.size > MAX_SEND_BYTES) {
        URL.revokeObjectURL(url);
        if (inputRef.current) inputRef.current.value = "";
        setProblem(`この画像は大きすぎて登録できません（${formatBytes(send.size)}）。3MB以下の画像を選んでください。`);
        return;
      }
      setPicked({ url, name: file.name, bytes: file.size, sendBytes: send.size, width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      if (inputRef.current) inputRef.current.value = "";
      setProblem("画像を読み込めませんでした。別のファイルを選んでください。");
    };
    img.src = url;
  }

  const ratio = picked ? picked.width / picked.height : null;
  const tooSmall = picked ? picked.width < MINIMUM.width || picked.height < MINIMUM.height : false;
  const offRatio = ratio !== null && Math.abs(ratio - RATIO) > 0.03;
  // 枠に合わせたときに切れる向き
  const cropNote = !offRatio || ratio === null ? null : ratio > RATIO ? "横が長いので、左右が切れます。" : "縦が長いので、上下が切れます。";

  return (
    <form action={formAction} onReset={keepOnLost} className="space-y-3 text-sm">
      {state.message ? <Notice tone={state.ok ? "success" : "error"}>{state.message}</Notice> : null}
      <div className="flex flex-wrap gap-4">
        <Frame label="いまの画像">
          {currentUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={currentUrl} alt="いまのジャケット画像" className="size-full object-cover" />
          ) : (
            <div className="flex size-full items-center justify-center text-xs text-muted-foreground">なし</div>
          )}
        </Frame>
        <Frame label="選んだ画像（保護者の画面での見え方）">
          {picked ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={picked.url} alt="選んだ画像のプレビュー" className="size-full object-cover" />
          ) : (
            <div className="flex size-full items-center justify-center px-2 text-center text-xs text-muted-foreground">画像を選ぶと、ここに出ます</div>
          )}
        </Frame>
        <div className="min-w-0 flex-1 basis-56 space-y-2">
          <div className="rounded-lg bg-surface p-3 text-xs leading-relaxed">
            <p className="font-bold">画像の大きさ</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-4">
              <li>形：縦長（横3：縦4）</li>
              <li>おすすめ：横 {RECOMMENDED.width} × 縦 {RECOMMENDED.height} ピクセル</li>
              <li>最小：横 {MINIMUM.width} × 縦 {MINIMUM.height} ピクセル（これより小さいと、ぼやけます）</li>
              <li>形式：JPEG・PNG・WebP、20MBまで</li>
            </ul>
            <p className="mt-1 text-muted-foreground">形が違う画像は、枠に合わせて中央で切り抜いて表示します。スマートフォンやカメラの大きな写真は、登録のときに自動で軽くします。</p>
          </div>
          <input
            ref={inputRef}
            type="file"
            name="file"
            aria-label="ジャケットの画像"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => onPick(e.target.files?.[0])}
            className="w-full min-w-0 text-sm"
            aria-describedby="jacket-check"
          />
          <div id="jacket-check" aria-live="polite" className="space-y-1 text-xs">
            {problem ? <p className="font-bold text-danger">{problem}</p> : null}
            {picked ? (
              <>
                <p>
                  選んだ画像：横 {picked.width} × 縦 {picked.height} ピクセル、{formatBytes(picked.bytes)}
                  {picked.sendBytes < picked.bytes ? `（${formatBytes(picked.sendBytes)} に軽くして登録します）` : ""}
                </p>
                {tooSmall ? <p className="font-bold text-warn">小さめの画像です。ぼやけて見えることがあります（最小は横 {MINIMUM.width} × 縦 {MINIMUM.height}）。</p> : null}
                {cropNote ? <p className="font-bold text-warn">形が横3：縦4ではありません。{cropNote}プレビューで、切れ方を確かめてください。</p> : null}
                {!tooSmall && !offRatio ? <p className="font-bold text-ok">大きさと形は、ちょうどよいです。</p> : null}
              </>
            ) : null}
          </div>
          <SubmitButton variant="outline" size="sm" disabled={!picked}>この画像を登録する</SubmitButton>
        </div>
      </div>
    </form>
  );
}
