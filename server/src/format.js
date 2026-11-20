// イベント → 通知の文言（付録A の A-5）。純粋な関数なのでテストしやすい
// DM（kind 1059）は暗号文でサーバーには読めないため、本文を載せない

/** @typedef {"reaction"|"reply"|"mention"|"repost"|"zap"|"dm"|"group"} NotifyType */

/**
 * @typedef {object} Message
 * @property {NotifyType} type
 * @property {string} title  1 行目（例: lnとむさんから2,100 satsのZap）
 * @property {string} body   2 行目（例: 「勉強会の資料ありがとう！」）
 * @property {string} url    タップで開く画面（/thread/<id> か /dm）
 */

export const HEX64 = /^[0-9a-f]{64}$/;
/** ビットコインの総量（2,100 万 BTC）を超える金額は読み間違いか細工なので、ここで頭打ちにする */
const MAX_SATS = 21e14;

export function snippet(text, n = 30) {
  // 文字の向きを変える記号（U+202E など）や見えない文字で、通知の文を見せかけで書き換えさせない
  const s = String(text ?? "")
    .replace(/\p{Cc}/gu, " ")
    .replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return s.length > n ? `${s.slice(0, n)}…` : s;
}

const tagValue = (event, name) => event.tags.find((t) => t[0] === name)?.[1];
/** e タグの値は 64 桁の hex のときだけ使う（リンクや fetchEvent に変なものを渡さない） */
const hexTag = (event, name) => {
  const v = tagValue(event, name);
  return typeof v === "string" && HEX64.test(v) ? v : undefined;
};
const lastHexTag = (event, name) => {
  const v = event.tags.filter((t) => t[0] === name).at(-1)?.[1];
  return typeof v === "string" && HEX64.test(v) ? v : undefined;
};

/** BOLT11 の金額（sats）。読めなければ 0。lnbc2100n / lnbc21u / lnbc1m など */
export function bolt11Sats(invoice) {
  const m = /^ln(?:bc|tb|bcrt|tbs)(\d+)([munp]?)1/i.exec(String(invoice ?? ""));
  if (!m) return 0;
  const n = Number(m[1]);
  const btc = { "": 1, m: 1e-3, u: 1e-6, n: 1e-9, p: 1e-12 }[m[2].toLowerCase()];
  const sats = Math.round(n * btc * 1e8);
  return Number.isFinite(sats) && sats > 0 ? Math.min(sats, MAX_SATS) : 0;
}

/**
 * Zap レシートの description（zap request、kind 9734）。形がおかしければ null。
 * 文字列でない・JSON でない・配列・pubkey が hex でない、どれも例外にせず null にする
 * @returns {{ pubkey: string, content: string, kind: number, tags: string[][] } | null}
 */
export function zapRequest(event) {
  const raw = tagValue(event, "description");
  if (typeof raw !== "string" || raw.length > 64 * 1024) return null;
  let req;
  try {
    req = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!req || typeof req !== "object" || Array.isArray(req)) return null;
  if (req.kind !== 9734) return null;
  if (typeof req.pubkey !== "string" || !HEX64.test(req.pubkey)) return null;
  if (req.tags !== undefined && !(Array.isArray(req.tags) && req.tags.every((t) => Array.isArray(t)))) return null;
  if (req.content !== undefined && typeof req.content !== "string") return null;
  return { pubkey: req.pubkey, content: req.content ?? "", kind: 9734, tags: req.tags ?? [] };
}

/** アプリの足あとの中身の kind（src/nostr/footprints.ts と同じ値） */
const FOOTPRINT_KIND = "2771";
/** けむりの「見ました」の中身の kind（src/nostr/stories.ts の STORY_VIEW_KIND と同じ値） */
const STORY_VIEW_KIND = "2772";
/** DM の既読・入力中の中身の kind（src/nostr/customEvents.ts の dmRead・dmTyping と同じ値） */
const DM_READ_KIND = "2781";
const DM_TYPING_KIND = "2782";
/** 外の封筒の k タグがこれなら、DM として知らせない（相手にだけ届く裏の知らせ） */
const QUIET_WRAP_KINDS = new Set([FOOTPRINT_KIND, STORY_VIEW_KIND, DM_READ_KIND, DM_TYPING_KIND]);

/** 通知の種類。自分宛てでない・自分の操作なら null */
export function notifyType(event, owner) {
  if (event.pubkey === owner) return null;
  switch (event.kind) {
    case 7:
      return event.content === "-" ? null : "reaction";
    case 6:
    case 16:
      return "repost";
    case 9735:
      return zapRequest(event)?.pubkey === owner ? null : "zap";
    case 1059:
      // アプリの足あと（だれかがプロフィールを見た）・けむりの「見ました」・DM の既読と入力中は DM ではないので知らせない。外の封筒の k タグでわかる
      return event.tags.some((t) => t[0] === "k" && QUIET_WRAP_KINDS.has(t[1])) ? null : "dm";
    case 1:
      return event.tags.some((t) => t[0] === "e") ? "reply" : "mention";
    default:
      return null;
  }
}

/**
 * @param {{kind:number,pubkey:string,content:string,tags:string[][],id:string}} event
 * @param {string} owner 通知を受け取る人の公開鍵（hex）
 * @param {{ name: (pubkey: string) => string, note: (id: string) => string | undefined }} lookup
 * @param {{ zapVerified?: boolean }} [opts] zapVerified が false なら、送り主と金額を出さない（レシートの出どころを確かめられなかったとき）
 * @returns {Message | null}
 */
export function buildMessage(event, owner, lookup, { zapVerified = true } = {}) {
  const type = notifyType(event, owner);
  if (!type) return null;
  const target = lastHexTag(event, "e");
  const quote = (id) => {
    const text = id ? lookup.note(id) : undefined;
    return text ? `「${snippet(text, 21)}」` : "";
  };

  switch (type) {
    case "zap": {
      const req = zapRequest(event);
      const zapped = hexTag(event, "e");
      const url = zapped ? `/thread/${zapped}` : "/alerts";
      // 出どころ（自分の LNURL の nostrPubkey）を確かめられなかったレシートは、金額と名前を信じない
      if (!req || !zapVerified) return { type, title: "Zap が届いたかもしれません", body: "", url };
      const sats = bolt11Sats(tagValue(event, "bolt11"));
      return {
        type,
        title: `${lookup.name(req.pubkey)}さんから${sats.toLocaleString("en-US")} satsのZap`,
        body: req.content ? `「${snippet(req.content)}」` : quote(zapped),
        url,
      };
    }
    case "reaction":
      return {
        type,
        title: `${lookup.name(event.pubkey)}さんがいいねしました`,
        body: quote(target),
        url: target ? `/thread/${target}` : "/alerts",
      };
    case "repost":
      return {
        type,
        title: `${lookup.name(event.pubkey)}さんがリポストしました`,
        body: quote(target),
        url: target ? `/thread/${target}` : "/alerts",
      };
    case "reply":
    case "mention":
      return {
        type,
        title: `${lookup.name(event.pubkey)}さんが${type === "reply" ? "返信" : "メンション"}しました`,
        body: snippet(event.content, 60),
        url: HEX64.test(event.id ?? "") ? `/thread/${event.id}` : "/alerts",
      };
    case "dm":
      return { type, title: "新しいDMが届きました", body: "本文はアプリを開くと表示されます", url: "/dm" };
  }
  return null;
}

/**
 * 同じ投稿への いいね をまとめた通知（5 分のあいだに続けて届いたぶん）
 * @param {string} first いいねした最初の人の名前
 * @param {number} count いいねした人数（first を含む）
 */
export function buildReactionSummary(first, count, target, lookup) {
  const text = target ? lookup.note(target) : undefined;
  const others = Math.max(0, count - 1);
  return {
    type: "reaction",
    title: others > 0 ? `${first}さんほか ${others} 人がいいねしました` : `${first}さんがいいねしました`,
    body: text ? `「${snippet(text, 21)}」` : "",
    url: target ? `/thread/${target}` : "/alerts",
  };
}

/** グループチャット（Marmot）の新着の知らせ（サーバーは中身もグループの名前も読めないので、決まった文だけ） */
export function buildGroupMessage() {
  return { type: "group", title: "グループチャットに新しいメッセージ", body: "内容はアプリを開くと表示されます", url: "/marmot" };
}
