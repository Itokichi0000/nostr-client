// イベント → 通知の文言（付録A の A-5）。純粋な関数なのでテストしやすい
// DM（kind 1059）は暗号文でサーバーには読めないため、本文を載せない

/** @typedef {"reaction"|"reply"|"mention"|"repost"|"zap"|"dm"} NotifyType */

/**
 * @typedef {object} Message
 * @property {NotifyType} type
 * @property {string} title  1 行目（例: lnとむさんから2,100 satsのZap）
 * @property {string} body   2 行目（例: 「勉強会の資料ありがとう！」）
 * @property {string} url    タップで開く画面（/thread/<id> か /dm）
 */

export function snippet(text, n = 30) {
  const s = String(text ?? "").replace(/\s+/g, " ").trim();
  return s.length > n ? `${s.slice(0, n)}…` : s;
}

const tagValue = (event, name) => event.tags.find((t) => t[0] === name)?.[1];
const lastTag = (event, name) => event.tags.filter((t) => t[0] === name).at(-1)?.[1];

/** BOLT11 の金額（sats）。読めなければ 0。lnbc2100n / lnbc21u / lnbc1m など */
export function bolt11Sats(invoice) {
  const m = /^ln(?:bc|tb|bcrt|tbs)(\d+)([munp]?)1/i.exec(String(invoice ?? ""));
  if (!m) return 0;
  const n = Number(m[1]);
  const btc = { "": 1, m: 1e-3, u: 1e-6, n: 1e-9, p: 1e-12 }[m[2].toLowerCase()];
  return Math.round(n * btc * 1e8);
}

function zapRequest(event) {
  try {
    return JSON.parse(tagValue(event, "description") ?? "{}");
  } catch {
    return {};
  }
}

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
      return zapRequest(event).pubkey === owner ? null : "zap";
    case 1059:
      return "dm";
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
 * @returns {Message | null}
 */
export function buildMessage(event, owner, lookup) {
  const type = notifyType(event, owner);
  if (!type) return null;
  const target = lastTag(event, "e");
  const quote = (id) => {
    const text = id ? lookup.note(id) : undefined;
    return text ? `「${snippet(text, 21)}」` : "";
  };

  switch (type) {
    case "zap": {
      const req = zapRequest(event);
      const sats = bolt11Sats(tagValue(event, "bolt11"));
      const who = lookup.name(req.pubkey ?? event.pubkey);
      return {
        type,
        title: `${who}さんから${sats.toLocaleString("en-US")} satsのZap`,
        body: req.content ? `「${snippet(req.content)}」` : quote(tagValue(event, "e")),
        url: tagValue(event, "e") ? `/thread/${tagValue(event, "e")}` : "/alerts",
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
        url: `/thread/${event.id}`,
      };
    case "dm":
      return { type, title: "新しいDMが届きました", body: "本文はアプリを開くと表示されます", url: "/dm" };
  }
  return null;
}
