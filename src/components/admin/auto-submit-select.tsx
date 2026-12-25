"use client";

/**
 * 選んだらすぐに、その内容で画面を切り替える選択欄（「表示」を押し忘れて、前の内容を見てしまうのを防ぐ）。
 * guard に入力欄を囲む要素の id を渡すと、入力の途中で切り替えるときに確かめる
 */
export function AutoSubmitSelect({ children, guard, ...props }: Omit<React.ComponentProps<"select">, "onChange"> & { guard?: string }) {
  return (
    <select
      {...props}
      onChange={(e) => {
        const typed = guard
          ? Array.from(document.getElementById(guard)?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input:not([type=hidden]):not([type=radio]):not([type=number]), textarea") ?? []).some((el) => el.value.trim() !== "")
          : false;
        if (typed && !window.confirm("入力の途中です。切り替えると、下の欄に入れた内容は消えます。よろしいですか？")) {
          e.currentTarget.value = String(props.defaultValue ?? "");
          return;
        }
        e.currentTarget.form?.requestSubmit();
      }}
    >
      {children}
    </select>
  );
}
