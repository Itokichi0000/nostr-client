// 返信のタグ（NIP-10）。画面の部品もライブラリも持たない（Node のテストからも読む）

/** 返信先の投稿（NDKEvent のうち、ここで使う部分だけ） */
export type ReplyParent = { id: string; pubkey: string; tags: string[][]; relay?: { url: string } };

/**
 * 返信のタグ（NIP-10 の root / reply 印）。NDK の reply() は返信先の e タグ（返信先自身の reply 印も）を
 * そのまま写すため、返信への返信がひとつ上の投稿への返信として扱われてしまう。そこで自分で組み立てる：
 * スレッドの最初の投稿に root、返信先に reply。p タグは返信先の人を先頭に、返信先の p タグを重複なしで続ける
 */
export function replyTags(parent: ReplyParent, me: string | undefined, skipP?: ReadonlySet<string>): string[][] {
  const hint = (e: ReplyParent) => e.relay?.url ?? "";
  const eTags = parent.tags.filter((t) => t[0] === "e" && t[1]);
  // root の印。印のない古い形式なら最初の e タグが root
  const rootTag = eTags.find((t) => t[3] === "root") ?? (eTags.some((t) => t[3]) ? undefined : eTags[0]);
  const tags: string[][] = [];
  if (rootTag && rootTag[1] !== parent.id) {
    tags.push(["e", rootTag[1], rootTag[2] ?? "", "root", ...(rootTag[4] ? [rootTag[4]] : [])]);
    tags.push(["e", parent.id, hint(parent), "reply", parent.pubkey]);
  } else {
    tags.push(["e", parent.id, hint(parent), "root", parent.pubkey]);
  }
  const people = [parent.pubkey, ...parent.tags.filter((t) => t[0] === "p" && t[1]).map((t) => t[1])];
  // skipP：投稿画面の「通知が届く人」で外した人には付けない（返信先の作者は外せない）
  for (const p of new Set(people)) if (p !== me && (p === parent.pubkey || !skipP?.has(p))) tags.push(["p", p]);
  return tags;
}
