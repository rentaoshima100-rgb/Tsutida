/** 管理画面の中の行き先だけを通す（ほかのサイトや、ログインの画面そのものへは戻さない）。URL とパスのどちらも受け取る */
export function safeAdminPath(value: string | null | undefined): string | null {
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value, "http://localhost");
  } catch {
    return null;
  }
  const path = url.pathname;
  if (path !== "/admin" && !path.startsWith("/admin/")) return null;
  if (path.startsWith("/admin/login") || path.includes("//")) return null;
  return path + url.search;
}
