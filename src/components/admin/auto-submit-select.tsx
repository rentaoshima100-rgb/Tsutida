"use client";

/** 選んだらすぐに、その内容で画面を切り替える選択欄（「表示」を押し忘れて、前の内容を見てしまうのを防ぐ） */
export function AutoSubmitSelect({ children, ...props }: Omit<React.ComponentProps<"select">, "onChange">) {
  return (
    <select {...props} onChange={(e) => e.currentTarget.form?.requestSubmit()}>
      {children}
    </select>
  );
}
