// グループチャット（Marmot）の履歴を、画面に出す形にまとめる：ひとこと・リアクション・取り消し。
// 取り消し（kind 5）が効くのは、書いた本人のものだけ。リアクション（kind 7）は 1 人 1 つの絵文字につき 1 つ。
// 画面の部品を持たない（ユニットテストから読む）
export type ChatRumor = { id: string; pubkey: string; created_at: number; kind: number; tags: string[][]; content: string };

export type ReactionSummary = { emoji: string; count: number; mine: string | null; people: string[] };

export type ChatModel = {
  /** 出すひとこと（新しいものから） */
  rows: ChatRumor[];
  byId: Map<string, ChatRumor>;
  reactions: Map<string, ReactionSummary[]>;
};

const CHAT = 9;
const REACTION = 7;
const DELETE = 5;

/** 最後の e タグ（NIP-25：リアクションの相手は最後の e タグ） */
const lastE = (tags: string[][]) => {
  for (let i = tags.length - 1; i >= 0; i--) if (tags[i][0] === "e" && typeof tags[i][1] === "string") return tags[i][1];
  return null;
};

/** 絵文字の中身を整える（長すぎるもの・見えない文字だけのものは「+」） */
export function cleanEmoji(content: string): string {
  const s = content.trim().slice(0, 16);
  return s && s !== "-" ? s : "+";
}

/**
 * lines：古いものから。me：自分。hidden：出さない人（ミュート）。retention：消えるメッセージの秒（0 は消さない）。now：いまの秒
 */
export function buildChatModel(lines: readonly ChatRumor[], me: string, hidden: ReadonlySet<string>, retention: number, now: number): ChatModel {
  const byId = new Map<string, ChatRumor>();
  for (const l of lines) byId.set(l.id, l);
  // 取り消し：書いた本人の取り消しだけ
  const deleted = new Set<string>();
  for (const l of lines) {
    if (l.kind !== DELETE) continue;
    for (const t of l.tags) {
      if (t[0] !== "e" || typeof t[1] !== "string") continue;
      const target = byId.get(t[1]);
      if (target && target.pubkey === l.pubkey) deleted.add(target.id);
    }
  }
  const expired = (l: ChatRumor) => retention > 0 && now - l.created_at > retention;
  const reactions = new Map<string, ReactionSummary[]>();
  const seen = new Set<string>();
  for (const l of lines) {
    if (l.kind !== REACTION || deleted.has(l.id) || expired(l) || hidden.has(l.pubkey)) continue;
    const target = lastE(l.tags);
    if (!target) continue;
    const emoji = cleanEmoji(l.content);
    const once = `${target}\n${l.pubkey}\n${emoji}`;
    if (seen.has(once)) continue;
    seen.add(once);
    const list = reactions.get(target) ?? [];
    let item = list.find((r) => r.emoji === emoji);
    if (!item) {
      item = { emoji, count: 0, mine: null, people: [] };
      list.push(item);
    }
    item.count += 1;
    if (item.people.length < 20) item.people.push(l.pubkey);
    if (l.pubkey === me) item.mine = l.id;
    reactions.set(target, list);
  }
  const rows: ChatRumor[] = [];
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i];
    if (l.kind === CHAT && !deleted.has(l.id) && !expired(l) && !hidden.has(l.pubkey)) rows.push(l);
  }
  return { rows, byId, reactions };
}
