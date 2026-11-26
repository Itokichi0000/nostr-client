// 連投：長い文を、読みやすい長さの投稿にいくつかに分ける。
// 段落 → 文 → 空白の順に区切りを探し、URL や nostr: の参照は途中で切らない

/** 1 つの投稿の長さ（文字数。番号の分は別） */
export const THREAD_CHUNK = 300;

const len = (s: string) => [...s].length;

/** 文の終わりで区切る（句点・感嘆符・疑問符・改行のあと） */
function sentences(paragraph: string): string[] {
  return paragraph.match(/[^。！？!?\n]+[。！？!?\n]*|[。！？!?\n]+/g) ?? [paragraph];
}

/** 区切りが見つからない長い文は、空白か上限の位置で切る（URL などの途中では切らない） */
/** 文の最後の空白より後ろ（空白のない終わりのかたまり）で、URL・nostr: が始まる位置。なければ -1（正規表現を使わず、長さに比例する時間で） */
function trailingLinkStart(text: string): number {
  let from = text.length;
  while (from > 0 && !/\s/.test(text[from - 1])) from -= 1;
  const tail = text.slice(from);
  const hits = ["http://", "https://", "nostr:"].map((p) => tail.indexOf(p)).filter((i) => i >= 0);
  return hits.length ? from + Math.min(...hits) : -1;
}

function hardSplit(text: string, max: number): string[] {
  const out: string[] = [];
  let rest = text;
  while (len(rest) > max) {
    const chars = [...rest];
    const head = chars.slice(0, max).join("");
    const space = head.lastIndexOf(" ");
    // URL・nostr: の途中なら、その前で切る（最後の空白より後ろの、いちばん前の http:// ・https:// ・nostr:）
    const token = trailingLinkStart(head);
    let cut = token > 0 ? token : space > max / 3 ? space + 1 : head.length;
    if (cut <= 0) cut = head.length;
    out.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest) out.push(rest);
  return out;
}

/** 文を投稿の大きさに分ける。分けなくてよいときは 1 つだけ返す */
export function splitThread(text: string, max = THREAD_CHUNK): string[] {
  const body = text.trim();
  if (len(body) <= max) return body ? [body] : [];
  // 小さな区切りと、その前に置く区切り（段落のはじめは空行、文のつづきはそのまま）
  const pieces: { text: string; sep: string }[] = [];
  for (const para of body.split(/\n{2,}/)) {
    const parts = len(para) <= max ? [para] : sentences(para).flatMap((s) => (len(s) <= max ? [s] : hardSplit(s, max)));
    parts.forEach((text, i) => pieces.push({ text, sep: i === 0 ? "\n\n" : "" }));
  }
  // 上限まで 1 つの投稿に詰める
  const chunks: string[] = [];
  let cur = "";
  for (const { text: t, sep } of pieces) {
    const next = cur ? cur + sep + t : t;
    if (cur && len(next.trim()) > max) {
      chunks.push(cur.trim());
      cur = t;
    } else cur = next;
  }
  if (cur.trim()) chunks.push(cur.trim());
  return chunks;
}

/** 連投の番号（1/3 など）を付ける */
export function numberThread(chunks: string[]): string[] {
  if (chunks.length < 2) return chunks;
  return chunks.map((c, i) => `${c}\n\n(${i + 1}/${chunks.length})`);
}
