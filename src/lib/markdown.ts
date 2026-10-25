// 長文記事（NIP-23）の本文に使う、ごく簡単な Markdown の読み取り。
// 見出し・段落・引用・箇条書き・コード・画像・区切り線と、文中のリンク・太字・コードだけを扱う（HTML は文字のまま出す）

export type MdBlock =
  | { type: "heading"; level: number; text: string }
  | { type: "para"; text: string }
  | { type: "quote"; text: string }
  | { type: "list"; ordered: boolean; items: string[] }
  | { type: "code"; text: string }
  | { type: "image"; url: string; alt: string }
  | { type: "hr" };

export type MdInline =
  | { type: "text"; text: string }
  | { type: "link"; text: string; url: string }
  | { type: "bold"; text: string }
  | { type: "code"; text: string };

// 見出しの終わりの「 ##」と空白は、正規表現ではなく trimHeading で取る
// （/(.*?)\s*#*\s*$/ の形は、空白の多い行で時間が 3 乗で増え、細工した記事を開くと画面が止まる）
const HEADING = /^(#{1,6})[ \t]+(.*)$/;
const HR = /^\s*([-*_])(\s*\1){2,}\s*$/;
const IMAGE = /^!\[([^\]]*)\]\((https?:\/\/\S+?)(?:\s+"[^"]*")?\)\s*$/;
const QUOTE = /^>\s?(.*)$/;
const ITEM = /^\s*([-*+]|\d+[.)])\s+(.*)$/;
const FENCE = /^\s*(```|~~~)/;

/** 見出しの終わりの空白と「#」の並びを取る */
function trimHeading(text: string): string {
  let end = text.length;
  while (end > 0 && /\s/.test(text[end - 1])) end--;
  let hashes = end;
  while (hashes > 0 && text[hashes - 1] === "#") hashes--;
  // 「# C#」の # は残す（前が空白のときだけ、閉じの # として取る）
  if (hashes < end && (hashes === 0 || /\s/.test(text[hashes - 1]))) end = hashes;
  while (end > 0 && /\s/.test(text[end - 1])) end--;
  return text.slice(0, end);
}

export function parseMarkdown(src: string): MdBlock[] {
  const out: MdBlock[] = [];
  const lines = src.replace(/\r\n?/g, "\n").split("\n");
  let para: string[] = [];
  const flush = () => {
    const text = para.join("\n").trim();
    if (text) out.push({ type: "para", text });
    para = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = line.match(FENCE);
    if (fence) {
      flush();
      const body: string[] = [];
      for (i++; i < lines.length && !lines[i].trimStart().startsWith(fence[1]); i++) body.push(lines[i]);
      out.push({ type: "code", text: body.join("\n") });
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    let m: RegExpMatchArray | null;
    if ((m = line.match(HEADING))) {
      flush();
      out.push({ type: "heading", level: m[1].length, text: trimHeading(m[2]) });
    } else if (HR.test(line)) {
      flush();
      out.push({ type: "hr" });
    } else if ((m = line.match(IMAGE))) {
      flush();
      out.push({ type: "image", alt: m[1], url: m[2] });
    } else if ((m = line.match(QUOTE))) {
      flush();
      const prev = out[out.length - 1];
      if (prev?.type === "quote") prev.text += `\n${m[1]}`;
      else out.push({ type: "quote", text: m[1] });
    } else if ((m = line.match(ITEM))) {
      flush();
      const ordered = /\d/.test(m[1]);
      const prev = out[out.length - 1];
      if (prev?.type === "list" && prev.ordered === ordered) prev.items.push(m[2]);
      else out.push({ type: "list", ordered, items: [m[2]] });
    } else {
      // 箇条書きの続きの行（字下げあり）は直前の項目につなげる
      const prev = out[out.length - 1];
      if (para.length === 0 && prev?.type === "list" && /^\s{2,}/.test(line)) {
        prev.items[prev.items.length - 1] += `\n${line.trim()}`;
      } else {
        para.push(line);
      }
    }
  }
  flush();
  return out;
}

// 長さに上限を付ける（上限がないと「[」が何万も続く本文で、時間が 2 乗で増える）
const INLINE = /!\[([^\]]{0,500})\]\((\S{1,2048}?)\)|\[([^\]]{1,500})\]\((\S{1,2048}?)\)|\*\*(.{1,2000}?)\*\*|__(.{1,2000}?)__|`([^`]{1,2000})`/g;

export function parseInline(text: string): MdInline[] {
  const out: MdInline[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    const at = m.index ?? 0;
    if (at > last) out.push({ type: "text", text: text.slice(last, at) });
    if (m[2] !== undefined) out.push({ type: "link", text: m[1] || "画像", url: m[2] });
    else if (m[4] !== undefined) out.push({ type: "link", text: m[3], url: m[4] });
    else if (m[5] !== undefined || m[6] !== undefined) out.push({ type: "bold", text: m[5] ?? m[6] });
    else out.push({ type: "code", text: m[7] });
    last = at + m[0].length;
  }
  if (last < text.length) out.push({ type: "text", text: text.slice(last) });
  return out;
}
