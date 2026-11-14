// 長文記事（NIP-23）の本文に使う、簡単な Markdown の読み取り。
// 見出し（# と、下線の === / ---）・段落・引用・箇条書き（入れ子・チェック）・表・コード・画像・区切り線と、
// 文中のリンク・太字・斜体・取り消し線・コードだけを扱う（HTML は文字のまま出す）。
// 他人が書いた本文に当てるので、正規表現の量指定子には必ず上限を付ける（10-32 章。細工した記事で画面を止めない）
import { t } from "@/i18n";

export type MdListItem = {
  text: string;
  /** 入れ子の深さ（0 から。3 まで） */
  level: number;
  /** 番号つきの箇条書きの番号（書いてあった数） */
  num?: number;
  /** チェックの付いた項目（- [ ] / - [x]）。チェックのない項目は undefined */
  checked?: boolean;
};

export type MdBlock =
  | { type: "heading"; level: number; text: string }
  | { type: "para"; text: string }
  | { type: "quote"; text: string }
  | { type: "list"; ordered: boolean; items: MdListItem[] }
  | { type: "table"; head: string[]; rows: string[][]; align: ("left" | "center" | "right")[] }
  | { type: "code"; text: string; lang?: string }
  | { type: "image"; url: string; alt: string }
  | { type: "hr" };

export type MdInline =
  | { type: "text"; text: string }
  | { type: "link"; text: string; url: string }
  | { type: "bold"; text: string }
  | { type: "italic"; text: string }
  | { type: "strike"; text: string }
  | { type: "code"; text: string };

// 見出しの終わりの「 ##」と空白は、正規表現ではなく trimHeading で取る
// （/(.*?)\s*#*\s*$/ の形は、空白の多い行で時間が 3 乗で増え、細工した記事を開くと画面が止まる）
const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*)$/;
const HEADING_EMPTY = /^ {0,3}(#{1,6})[ \t]*$/;
const SETEXT_1 = /^ {0,3}={1,400}[ \t]{0,40}$/;
const SETEXT_2 = /^ {0,3}-{1,400}[ \t]{0,40}$/;
const HR = /^\s{0,40}([-*_])(\s{0,40}\1){2,400}\s{0,40}$/;
const IMAGE = /^!\[([^\]]{0,500})\]\((https?:\/\/\S{1,2048}?)(?:\s{1,10}"[^"]{0,500}")?\)\s{0,40}$/;
const QUOTE = /^ {0,3}>\s?(.*)$/;
const ITEM = /^([ \t]{0,40})([-*+]|\d{1,9}[.)])[ \t]{1,40}(.*)$/;
const TASK = /^\[([ xX])\][ \t]{1,10}/;
const FENCE = /^\s{0,3}(```|~~~)\s{0,10}([\w+-]{0,30})/;
/** 表の区切りの 1 つのます（:---:・---: など） */
const TABLE_RULE = /^\s{0,20}(:?)-{1,200}(:?)\s{0,20}$/;

/** 表は列 10・行 200 まで（巨大な表で描き直しが重くならないように） */
const MAX_COLS = 10;
const MAX_ROWS = 200;
/** 1 つの記事で読むのは 4 万行まで */
const MAX_LINES = 40_000;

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

/** 字下げの幅（タブは 4） */
function indentWidth(s: string): number {
  let w = 0;
  for (const c of s) w += c === "\t" ? 4 : 1;
  return w;
}

/** 表の 1 行を、ますに分ける（前後の | はあってもなくてもよい。\| は文字の |） */
function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const cells: string[] = [];
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "\\" && s[i + 1] === "|") {
      cur += "|";
      i++;
    } else if (c === "|") {
      cells.push(cur.trim());
      cur = "";
    } else cur += c;
  }
  cells.push(cur.trim());
  return cells.slice(0, MAX_COLS);
}

/** 表の区切りの行か（返すのは列ごとの寄せ） */
function tableRule(line: string): ("left" | "center" | "right")[] | null {
  if (!line.includes("-") || line.length > 2000) return null;
  const cells = splitRow(line);
  if (cells.length === 0) return null;
  const align: ("left" | "center" | "right")[] = [];
  for (const c of cells) {
    const m = c.match(TABLE_RULE);
    if (!m) return null;
    align.push(m[1] && m[2] ? "center" : m[2] ? "right" : "left");
  }
  return align;
}

export function parseMarkdown(src: string): MdBlock[] {
  const out: MdBlock[] = [];
  const lines = src.replace(/\r\n?/g, "\n").split("\n").slice(0, MAX_LINES);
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
      out.push({ type: "code", text: body.join("\n"), lang: fence[2] || undefined });
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    // 下線の見出し（前の行が段落のときだけ。「---」だけの行は区切り線）
    if (para.length > 0 && (SETEXT_1.test(line) || SETEXT_2.test(line))) {
      const text = para.join(" ").trim();
      para = [];
      out.push({ type: "heading", level: SETEXT_1.test(line) ? 1 : 2, text });
      continue;
    }
    // 表：| のある行のすぐ下に区切りの行
    if (line.includes("|") && i + 1 < lines.length) {
      const align = tableRule(lines[i + 1]);
      const head = align ? splitRow(line) : null;
      if (align && head && head.length === align.length && (head.length > 1 || line.trim().startsWith("|"))) {
        flush();
        const rows: string[][] = [];
        for (i += 2; i < lines.length && lines[i].includes("|") && lines[i].trim(); i++) {
          if (rows.length < MAX_ROWS) rows.push(splitRow(lines[i]));
        }
        i--;
        out.push({ type: "table", head, rows, align });
        continue;
      }
    }
    let m: RegExpMatchArray | null;
    if ((m = line.match(HEADING))) {
      flush();
      out.push({ type: "heading", level: m[1].length, text: trimHeading(m[2]) });
    } else if (HEADING_EMPTY.test(line)) {
      flush();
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
      const ordered = /\d/.test(m[2]);
      const level = Math.min(3, Math.floor(indentWidth(m[1]) / 2));
      let text = m[3];
      let checked: boolean | undefined;
      const task = text.match(TASK);
      if (task) {
        checked = task[1] !== " ";
        text = text.slice(task[0].length);
      }
      const item: MdListItem = { text, level, num: ordered ? Number.parseInt(m[2], 10) : undefined, checked };
      const prev = out[out.length - 1];
      // 入れ子の項目は、記号の種類が違っても同じ箇条書きにつなげる
      if (prev?.type === "list" && (prev.ordered === ordered || level > 0)) prev.items.push(item);
      else out.push({ type: "list", ordered, items: [item] });
    } else {
      // 箇条書きの続きの行（字下げあり）は直前の項目につなげる
      const prev = out[out.length - 1];
      if (para.length === 0 && prev?.type === "list" && /^\s{2,}/.test(line)) {
        prev.items[prev.items.length - 1].text += `\n${line.trim()}`;
      } else {
        para.push(line);
      }
    }
  }
  flush();
  return out;
}

// 長さに上限を付ける（上限がないと「[」が何万も続く本文で、時間が 2 乗で増える）
// リンクの文字は「[」を 1 段だけの組（[a [b] c]）でしか含めない（「[」が 10 万続く記事で 0.3 秒 → 1 ミリ秒）
// 並び：画像・リンク・自動のリンク（<https://…>）・太字（** と __）・取り消し線・コード・斜体（* と _）
const INLINE =
  /!\[((?:[^[\]]|\[[^[\]]{0,100}\]){0,500})\]\((\S{1,2048}?)\)|\[((?:[^[\]]|\[[^[\]]{0,100}\]){1,500})\]\((\S{1,2048}?)\)|<(https?:\/\/[^\s<>]{1,2048})>|\*\*(.{1,2000}?)\*\*|__(.{1,2000}?)__|~~(.{1,2000}?)~~|`([^`]{1,2000})`|\*([^*\s](?:[^*\n]{0,2000}?[^*\s])?)\*|(?<![0-9A-Za-z_])_([^_\s](?:[^_\n]{0,2000}?[^_\s])?)_(?![0-9A-Za-z_])/g;

export function parseInline(text: string): MdInline[] {
  const out: MdInline[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    const at = m.index ?? 0;
    if (at > last) out.push({ type: "text", text: text.slice(last, at) });
    if (m[2] !== undefined) out.push({ type: "link", text: m[1] || t("画像"), url: m[2] });
    else if (m[4] !== undefined) out.push({ type: "link", text: m[3], url: m[4] });
    else if (m[5] !== undefined) out.push({ type: "link", text: m[5], url: m[5] });
    else if (m[6] !== undefined || m[7] !== undefined) out.push({ type: "bold", text: m[6] ?? m[7] });
    else if (m[8] !== undefined) out.push({ type: "strike", text: m[8] });
    else if (m[9] !== undefined) out.push({ type: "code", text: m[9] });
    else out.push({ type: "italic", text: m[10] ?? m[11] });
    last = at + m[0].length;
  }
  if (last < text.length) out.push({ type: "text", text: text.slice(last) });
  return out;
}

/** 文中の Markdown の印を取った、画面に出る文（ハイライトの文と比べるため） */
export function plainInline(text: string): string {
  return parseInline(text)
    .map((p) => p.text)
    .join("");
}

/** ブロックの、画面に出る文（段落・引用・見出し・箇条書き。ほかは空） */
export function blockPlainText(block: MdBlock): string {
  switch (block.type) {
    case "para":
    case "quote":
    case "heading":
      return plainInline(block.text);
    case "list":
      return block.items.map((it) => plainInline(it.text)).join("\n");
    default:
      return "";
  }
}

/** 記事の頭の文（まとめのない記事のカードに出す。見出し・表・コードは飛ばす） */
export function articleExcerpt(src: string, n = 140): string {
  const out: string[] = [];
  let len = 0;
  for (const b of parseMarkdown(src.slice(0, 4000))) {
    if (b.type !== "para" && b.type !== "quote" && b.type !== "list") continue;
    const t = blockPlainText(b).replace(/\s+/g, " ").trim();
    if (!t) continue;
    out.push(t);
    len += t.length;
    if (len >= n) break;
  }
  const s = out.join(" ");
  return s.length > n ? `${s.slice(0, n)}…` : s;
}
