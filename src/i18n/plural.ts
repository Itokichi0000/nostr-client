// 英語の単数・複数（訳の関数で使う）：plural(n, "post", "posts") → "1 post" / "3 posts"
// 辞書のファイル（en/*.ts）から読むので、i18n/index.ts とは分けている（読み込みが輪にならないように）
export function plural(n: number | string | undefined, one: string, many: string): string {
  const num = typeof n === "number" ? n : Number(String(n ?? "").replace(/,/g, ""));
  return `${n ?? 0} ${num === 1 ? one : many}`;
}
