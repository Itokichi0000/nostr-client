// 投稿本文を表示用のかたまりに分ける（URL・画像・動画・nostr: 参照・ハッシュタグ・カスタム絵文字）
import { nip19 } from "@nostr-dev-kit/ndk";

import { isMediaUrl } from "./mediaUrl";
import { t } from "@/i18n";

/** x：中身の sha256（Blossom のハッシュ）。fallback：読めなかったときに試す予備の URL（NIP-92） */
export type ImageMeta = { width?: number; height?: number; blurhash?: string; alt?: string; mime?: string; x?: string; fallback?: string[] };

export type Segment =
  | { type: "text"; text: string }
  | { type: "link"; url: string }
  | { type: "image"; url: string; meta?: ImageMeta }
  | { type: "video"; url: string }
  | { type: "mention"; pubkey: string; raw: string }
  | { type: "note"; id: string; raw: string; ref: string }
  | { type: "address"; naddr: string; raw: string }
  | { type: "hashtag"; tag: string }
  | { type: "emoji"; shortcode: string; url: string }
  | { type: "invoice"; pr: string };

/** 文の中に並ぶもの（それ以外はブロックとして縦に並べる） */
export type InlineSegment = Extract<Segment, { type: "text" | "link" | "mention" | "hashtag" | "emoji" }>;

export type Block =
  | { type: "text"; segments: InlineSegment[] }
  | { type: "images"; images: Extract<Segment, { type: "image" }>[] }
  | { type: "video"; url: string }
  | { type: "note"; id: string; raw: string; ref: string }
  | { type: "address"; naddr: string; raw: string }
  | { type: "invoice"; pr: string };

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|avif|heic)(\?.*)?$/i;
const VIDEO_EXT = /\.(mp4|mov|webm|m4v|m3u8)(\?.*)?$/i;

const TOKEN =
  /(https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+)|((?:nostr:)?(?:npub1|nprofile1|note1|nevent1|naddr1)[02-9ac-hj-np-z]+)|(#[^\s#.,!?、。！？「」()（）:]+)|(:[a-zA-Z0-9_+-]+:)|((?:lightning:)?ln(?:bc|tb|bcrt)[0-9]{0,20}[munp]?1[02-9ac-hj-np-z]{50,2000}(?![02-9ac-hj-np-z]))/gi;

function decodeRef(raw: string): Segment | null {
  try {
    const bare = raw.replace(/^nostr:/i, "");
    const decoded = nip19.decode(bare);
    switch (decoded.type) {
      case "npub":
        return { type: "mention", pubkey: decoded.data, raw };
      case "nprofile":
        return { type: "mention", pubkey: decoded.data.pubkey, raw };
      case "note":
        return { type: "note", id: decoded.data, raw, ref: bare };
      case "nevent":
        return { type: "note", id: decoded.data.id, raw, ref: bare };
      case "naddr":
        return { type: "address", naddr: bare, raw };
      default:
        return null;
    }
  } catch {
    return null;
  }
}

type Tags = string[][];

/**
 * blurhash（画像を読むまでのぼかしの絵）として使ってよい文字列か。他人が書いたものなので形を確かめる。
 * iPhone の expo-image は "/" で始まる値などで、ネイティブの側が配列の範囲の外を読んでアプリごと落ちる（JS では捕まえられない）。
 * blurhash は base83 の文字だけで、6 文字から（大きくても 100 文字ほど）
 */
export function cleanBlurhash(value: unknown): string | undefined {
  return typeof value === "string" && /^[0-9A-Za-z#$%*+,\-.:;=?@[\]^_{|}~]{6,100}$/.test(value) ? value : undefined;
}

/** NIP-92 の imeta タグ（url ごとの大きさ・blurhash・代替テキスト） */
export function imageMetaFromTags(tags: Tags): Map<string, ImageMeta> {
  const out = new Map<string, ImageMeta>();
  for (const t of tags) {
    if (t[0] !== "imeta") continue;
    const fields = new Map<string, string>();
    // fallback はいくつでも書ける（NIP-92）。多すぎるものは捨てる
    const fallback: string[] = [];
    for (const part of t.slice(1)) {
      const i = part.indexOf(" ");
      if (i <= 0) continue;
      if (part.slice(0, i) === "fallback") {
        if (fallback.length < 4) fallback.push(part.slice(i + 1).trim());
      } else fields.set(part.slice(0, i), part.slice(i + 1));
    }
    const url = fields.get("url");
    if (!url) continue;
    const [w, h] = (fields.get("dim") ?? "").split("x").map(Number);
    out.set(url, {
      width: w > 0 ? w : undefined,
      height: h > 0 ? h : undefined,
      blurhash: cleanBlurhash(fields.get("blurhash")),
      alt: fields.get("alt"),
      mime: fields.get("m"),
      x: /^[0-9a-f]{64}$/i.test(fields.get("x") ?? "") ? fields.get("x")!.toLowerCase() : undefined,
      fallback: fallback.length > 0 ? fallback : undefined,
    });
  }
  return out;
}

/** NIP-30 のカスタム絵文字（:shortcode: → 画像の URL） */
export function emojiFromTags(tags: Tags): Map<string, string> {
  const out = new Map<string, string>();
  // 画像は https だけ（http を通すと、iPhone では見ただけで家の中の機械・この端末へ GET を送らせられる。lib/mediaUrl.ts）
  for (const t of tags) if (t[0] === "emoji" && t[1] && isMediaUrl(t[2])) out.set(t[1], t[2]);
  return out;
}

/** URL の末尾の句読点・閉じかっこを取る（文の終わりの「。」や「)」を URL に含めない） */
const URL_TAIL = new Set([")", "]", "}", ">", ".", ",", "!", "?", "、", "。"]);
function trimUrlTail(url: string): string {
  let end = url.length;
  while (end > 0 && URL_TAIL.has(url[end - 1]!)) end--;
  return end === url.length ? url : url.slice(0, end);
}

export function parseContent(content: string, tags: Tags = []): Segment[] {
  const out: Segment[] = [];
  const meta = imageMetaFromTags(tags);
  const emojis = emojiFromTags(tags);
  let last = 0;
  const pushText = (text: string) => {
    if (!text) return;
    const prev = out[out.length - 1];
    if (prev?.type === "text") prev.text += text;
    else out.push({ type: "text", text });
  };

  for (const m of content.matchAll(TOKEN)) {
    const index = m.index ?? 0;
    pushText(content.slice(last, index));
    last = index + m[0].length;

    if (m[1]) {
      // 文末の句読点や閉じかっこは URL に含めない（後ろから数える。/[…]+$/ は、途中に句読点の長く続く URL で時間が 2 乗で増える）
      const url = trimUrlTail(m[1]);
      last = index + url.length;
      const im = meta.get(url);
      // imeta は動画にも付くので、拡張子と種類（m）で動画を先に見分ける。
      // 開いただけで読みにいく画像・動画は https だけ（isMediaUrl。http:// で家の中の機械を指す URL を書かれても読まない）。ほかはリンク
      if (!isMediaUrl(url)) out.push({ type: "link", url });
      else if (VIDEO_EXT.test(url) || im?.mime?.startsWith("video/")) out.push({ type: "video", url });
      else if (IMAGE_EXT.test(url) || (im && (!im.mime || im.mime.startsWith("image/")))) {
        out.push({ type: "image", url, meta: im });
      } else out.push({ type: "link", url });
    } else if (m[2]) {
      const seg = decodeRef(m[2]);
      if (seg) out.push(seg);
      else pushText(m[2]);
    } else if (m[3]) {
      out.push({ type: "hashtag", tag: m[3].slice(1) });
    } else if (m[5]) {
      out.push({ type: "invoice", pr: m[5].replace(/^lightning:/i, "").toLowerCase() });
    } else if (m[4]) {
      const url = emojis.get(m[4].slice(1, -1));
      if (url) out.push({ type: "emoji", shortcode: m[4].slice(1, -1), url });
      else pushText(m[4]);
    }
  }
  pushText(content.slice(last));
  return out;
}

/**
 * 文のかたまりと、画像・動画・引用などのブロックに分ける。
 * 続けて並んだ画像は 1 つのギャラリーにまとめ、ブロックの前後の改行は詰める
 */
export function toBlocks(segments: Segment[]): Block[] {
  const blocks: Block[] = [];
  for (const seg of segments) {
    const last = blocks[blocks.length - 1];
    switch (seg.type) {
      case "image":
        if (last?.type === "images") last.images.push(seg);
        else if (last?.type === "text" && isBlank(last) && blocks[blocks.length - 2]?.type === "images") {
          // 画像のあいだの改行だけのかたまりは捨てて、同じギャラリーに入れる
          blocks.pop();
          (blocks[blocks.length - 1] as Extract<Block, { type: "images" }>).images.push(seg);
        } else blocks.push({ type: "images", images: [seg] });
        break;
      case "video":
        blocks.push({ type: "video", url: seg.url });
        break;
      case "note":
        blocks.push({ type: "note", id: seg.id, raw: seg.raw, ref: seg.ref });
        break;
      case "address":
        blocks.push({ type: "address", naddr: seg.naddr, raw: seg.raw });
        break;
      case "invoice":
        blocks.push({ type: "invoice", pr: seg.pr });
        break;
      default:
        if (last?.type === "text") last.segments.push(seg);
        else blocks.push({ type: "text", segments: [seg] });
    }
  }
  // ブロックの前後の空白を詰め、空になった文のかたまりは消す
  return blocks
    .map((b, i) => {
      if (b.type !== "text") return b;
      const segments = b.segments.map((s) => ({ ...s }));
      const first = segments[0];
      const tail = segments[segments.length - 1];
      // trimStart / trimEnd を使う（/\s+$/ は、途中に長い空白のある文で時間が 2 乗で増える。4 万個の空白で 1 秒を超えた）
      if (i > 0 && first?.type === "text") first.text = first.text.trimStart();
      if (i < blocks.length - 1 && tail?.type === "text") tail.text = tail.text.trimEnd();
      return { type: "text" as const, segments: segments.filter((s) => s.type !== "text" || s.text.length > 0) };
    })
    .filter((b) => b.type !== "text" || b.segments.length > 0);
}

function isBlank(b: Extract<Block, { type: "text" }>): boolean {
  return b.segments.every((s) => s.type === "text" && !s.text.trim());
}

/** 1 行に入る半角文字の数の目安（全角は 2 と数える） */
const LINE = 38;
const charWidth = (ch: string) => (/[\u1100-\uffef]/.test(ch) ? 2 : 1);
/** リンク・メンションなどは文字の代わりにこの幅として数える */
const inlineWidth = (s: InlineSegment) => (s.type === "link" ? 30 : s.type === "emoji" ? 2 : 14);

/** 文のかたまりの、画面上でのおおよその行数 */
function estimateLines(b: Extract<Block, { type: "text" }>): number {
  let lines = 1;
  let col = 0;
  const advance = (w: number) => {
    col += w;
    if (col > LINE) {
      lines += 1;
      col = w;
    }
  };
  for (const s of b.segments) {
    if (s.type !== "text") {
      advance(inlineWidth(s));
      continue;
    }
    for (const ch of s.text) {
      if (ch === "\n") {
        lines += 1;
        col = 0;
      } else advance(charWidth(ch));
    }
  }
  return lines;
}

/** 先頭から maxLines 行ぶんだけ残す */
function cutBlock(b: Extract<Block, { type: "text" }>, maxLines: number): InlineSegment[] {
  let lines = 1;
  let col = 0;
  const out: InlineSegment[] = [];
  const over = () => lines > maxLines;
  for (const s of b.segments) {
    if (s.type !== "text") {
      col += inlineWidth(s);
      if (col > LINE) {
        lines += 1;
        col = inlineWidth(s);
      }
      if (over()) break;
      out.push(s);
      continue;
    }
    let text = "";
    for (const ch of s.text) {
      if (ch === "\n") {
        lines += 1;
        col = 0;
      } else {
        col += charWidth(ch);
        if (col > LINE) {
          lines += 1;
          col = charWidth(ch);
        }
      }
      if (over()) break;
      text += ch;
    }
    if (text) out.push({ type: "text", text });
    if (over()) break;
  }
  const last = out[out.length - 1];
  if (last?.type === "text") last.text = last.text.trimEnd();
  out.push({ type: "text", text: "…" });
  return out;
}

/**
 * 長い投稿をタイムラインで折りたたむ。目安で maxLines 行を超えたら、先頭の keepLines 行だけ残す
 * （少しだけ長い投稿を「続きを読む」にしないよう、超えた分が少なければ全部出す）
 */
export function truncateBlocks(blocks: Block[], maxLines = 11, keepLines = 7): { blocks: Block[]; truncated: boolean } {
  const total = blocks.reduce((n, b) => n + (b.type === "text" ? estimateLines(b) : 0), 0);
  if (total <= maxLines) return { blocks, truncated: false };
  const out: Block[] = [];
  let used = 0;
  for (const b of blocks) {
    if (b.type !== "text") {
      out.push(b);
      continue;
    }
    const n = estimateLines(b);
    if (used + n <= keepLines) {
      out.push(b);
      used += n;
      continue;
    }
    const room = keepLines - used;
    if (room > 0) out.push({ type: "text", segments: cutBlock(b, room) });
    return { blocks: out, truncated: true };
  }
  return { blocks: out, truncated: true };
}

/** NIP-36 の閲覧注意。理由が空でもタグがあれば注意を出す */
export function contentWarning(tags: Tags): string | null {
  const t = tags.find((x) => x[0] === "content-warning");
  if (!t) return null;
  return t[1]?.trim() || "";
}

/** BOLT11 の請求書から金額（sats）を読む。金額が入っていなければ undefined */
export function invoiceSats(pr: string): number | undefined {
  const m = pr.toLowerCase().match(/^ln(?:bc|tb|bcrt)(\d+)([munp])?1/);
  if (!m) return undefined;
  const n = Number(m[1]);
  const btc = { m: 1e-3, u: 1e-6, n: 1e-9, p: 1e-12 }[m[2] as "m" | "u" | "n" | "p"] ?? 1;
  return Math.round(n * btc * 1e8);
}

/**
 * 請求書（BOLT11）の金額をミリサトシで読む（ぴったりの値。読めない・金額がないときは undefined）。
 * Zap で、相手のサーバーが頼んだ金額と違う請求書を返していないか確かめるのに使う
 */
export function invoiceMsat(pr: string): number | undefined {
  const m = pr.trim().toLowerCase().match(/^(?:lightning:)?ln(?:bc|tb|bcrt|sb)(\d+)([munp])?1[02-9ac-hj-np-z]+$/);
  if (!m || m[1].length > 15) return undefined;
  const n = BigInt(m[1]);
  // 1 BTC = 1000 億ミリサトシ。p（ピコ）は 10 の倍数のときだけ、ミリサトシで割り切れる
  const unit = m[2];
  let msat: bigint;
  if (unit === "p") {
    if (n % 10n !== 0n) return undefined;
    msat = n / 10n;
  } else {
    const per: Record<string, bigint> = { m: 100_000_000n, u: 100_000n, n: 100n };
    msat = n * (unit ? per[unit] : 100_000_000_000n);
  }
  if (msat <= 0n || msat > BigInt(Number.MAX_SAFE_INTEGER)) return undefined;
  return Number(msat);
}

/** 本文の最初のリンク（プレビューを出す候補） */
export function firstLink(blocks: Block[]): string | undefined {
  for (const b of blocks) {
    if (b.type !== "text") continue;
    const link = b.segments.find((s) => s.type === "link");
    if (link && link.type === "link") return link.url;
  }
  return undefined;
}

/** naddr が指すイベントの種類（kind）。読めなければ undefined */
export function addressKind(naddr: string): number | undefined {
  try {
    const d = nip19.decode(naddr.replace(/^nostr:/i, ""));
    return d.type === "naddr" ? d.data.kind : undefined;
  } catch {
    return undefined;
  }
}

/** 一覧・返信先に出すひとこと用に、nostr: の参照を読める言葉にする（「nostr:nevent1…」の長い文字列を出さない） */
export function readableRefs(text: string): string {
  return text
    .replace(/(?:nostr:)?(?:note1|nevent1)[02-9ac-hj-np-z]{20,}/gi, t("［投稿］"))
    .replace(/(?:nostr:)?naddr1[02-9ac-hj-np-z]{20,}/gi, t("［記事］"))
    .replace(/(?:nostr:)?(?:npub1|nprofile1)[02-9ac-hj-np-z]{20,}/gi, t("［プロフィール］"))
    .replace(/\s+/g, " ")
    .trim();
}
