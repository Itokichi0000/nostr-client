// 投稿への Zap の受領（kind 9735）を、その投稿の数に足してよいか（受け取った人の側の確かめ。純粋な関数だけ）。
//
// 受領の p タグ（受け取った人）は、受領を書いた人が好きに書ける。前は「受領を書いたのが p タグの人の Zap のサーバーか」
// だけを見ていたので、自分の kind 0 の lud16 を自分の LNURL のサーバーに向け、e=<ほかの人の投稿>・p=<自分> の受領を
// 自分のサーバーの鍵で書くと、好きな額がほかの人の投稿の Zap に足された（2026-11-27 の点検）。
// 投稿に足すのは、受け取った人が投稿の作者か、投稿の zap タグ（NIP-57 付録 G の分け先）の人のときだけにする
const HEX64 = /^[0-9a-f]{64}$/;

/** 投稿の形（NDKEvent・NostrEvent のどちらでも） */
export type ZapPost = { pubkey?: unknown; tags?: unknown };

/** この投稿への Zap を受け取れる人：作者と、zap タグの人（重なりは 1 つ） */
export function zapRecipientsOf(post: ZapPost): string[] {
  const out = new Set<string>();
  if (typeof post.pubkey === "string" && HEX64.test(post.pubkey)) out.add(post.pubkey);
  if (Array.isArray(post.tags))
    for (const t of post.tags) {
      if (Array.isArray(t) && t[0] === "zap" && typeof t[1] === "string" && HEX64.test(t[1])) out.add(t[1]);
      // 他人が書いたタグなので、多すぎる分け先は見ない
      if (out.size > 32) break;
    }
  return [...out];
}

/** 受領の受け取った人（p）が、この投稿の Zap を受け取れる人か。受け取れる人がわからないときは false */
export function recipientAllowed(recipient: unknown, recipients: readonly string[] | null | undefined): boolean {
  return typeof recipient === "string" && HEX64.test(recipient) && !!recipients && recipients.includes(recipient);
}

/**
 * 受領の確かめの答え。ok：数に足す。unknown：確かめられない（Zap のサーバーに聞けない・聞かない設定・投稿の作者がまだ
 * わからない）。数には足さず、「確かめられない Zap がある」とだけ出す。bad：偽物（捨てる）
 */
export type ZapVerdict = "ok" | "unknown" | "bad";

/** 受け取った人の Zap のサーバーの鍵（provider。聞けなかったら undefined、Zap を受け取れない人は null）と、受領を書いた人から */
export function providerVerdict(provider: string | null | undefined, receiptSigner: string): ZapVerdict {
  if (provider === undefined) return "unknown";
  return typeof provider === "string" && provider === receiptSigner ? "ok" : "bad";
}
