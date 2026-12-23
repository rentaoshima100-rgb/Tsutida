/**
 * 学校・園の名前を比べるための形。全角・半角、大文字・小文字、空白の違いは同じ名前とみなす。
 * DB の school_name_key()（20261223000100）と同じ決まりにする
 */
export function schoolNameKey(name: string): string {
  return name.normalize("NFKC").toLowerCase().replace(/\s/g, "");
}
