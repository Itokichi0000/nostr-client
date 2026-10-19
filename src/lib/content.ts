// 投稿本文を表示用のかたまりに分ける（URL・画像・nostr: 参照・ハッシュタグ）
import { nip19 } from "@nostr-dev-kit/ndk";

export type Segment =
  | { type: "text"; text: string }
  | { type: "link"; url: string }
  | { type: "image"; url: string }
  | { type: "mention"; pubkey: string; raw: string }
  | { type: "note"; id: string; raw: string }
  | { type: "hashtag"; tag: string };

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|avif|heic)(\?.*)?$/i;

const TOKEN =
  /(https?:\/\/[^\s<>"]+)|((?:nostr:)?(?:npub1|nprofile1|note1|nevent1)[02-9ac-hj-np-z]+)|(#[^\s#.,!?、。！？「」()（）]+)/gi;

function decodeRef(raw: string): Segment | null {
  try {
    const decoded = nip19.decode(raw.replace(/^nostr:/i, ""));
    switch (decoded.type) {
      case "npub":
        return { type: "mention", pubkey: decoded.data, raw };
      case "nprofile":
        return { type: "mention", pubkey: decoded.data.pubkey, raw };
      case "note":
        return { type: "note", id: decoded.data, raw };
      case "nevent":
        return { type: "note", id: decoded.data.id, raw };
      default:
        return null;
    }
  } catch {
    return null;
  }
}

export function parseContent(content: string): Segment[] {
  const out: Segment[] = [];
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
      // 文末の句読点や閉じかっこは URL に含めない
      const url = m[1].replace(/[)\]}>.,!?、。]+$/, "");
      last = index + url.length;
      out.push(IMAGE_EXT.test(url) ? { type: "image", url } : { type: "link", url });
    } else if (m[2]) {
      const seg = decodeRef(m[2]);
      if (seg) out.push(seg);
      else pushText(m[2]);
    } else if (m[3]) {
      out.push({ type: "hashtag", tag: m[3].slice(1) });
    }
  }
  pushText(content.slice(last));

  // 画像の直前・直後の改行は詰める（画像はブロックで表示するため）
  return out
    .map((s, i) => {
      if (s.type !== "text") return s;
      let text = s.text;
      if (out[i + 1]?.type === "image") text = text.replace(/\s+$/, "");
      if (out[i - 1]?.type === "image") text = text.replace(/^\s+/, "");
      return { ...s, text };
    })
    .filter((s) => s.type !== "text" || s.text.length > 0);
}
