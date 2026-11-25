#!/usr/bin/env node
// 開発用のローカルリレー（メモリ上だけ。再起動すると消える）。
//   npm run dev-relay            … 空のリレー
//   npm run dev-relay -- --seed  … 付録A の見本と同じサンプルデータ入り
// 既定は ws://localhost:7777。PORT=xxxx で変えられる。
import { sha256 } from "@noble/hashes/sha2.js";
import { finalizeEvent, getPublicKey, matchFilters, nip04, nip19, nip59, verifyEvent } from "nostr-tools";
import { WebSocketServer } from "ws";

import { fakeBolt11 } from "./fake-bolt11.mjs";

const PORT = Number(process.env.PORT ?? 7777);
const SEED = process.argv.includes("--seed");
/**
 * AUTH=1：DM 用リレーによくある、認証（NIP-42）が要るリレーのまねをする。
 * つないだらすぐ AUTH を送り、認証するまで DM（kind 1059）の読み書きを「auth-required」で断る。
 * 読むときは、認証した人宛て（#p）の DM だけを返す
 */
const AUTH = process.env.AUTH === "1";
/** AUTH_REJECT=1：認証を必ず断る（会員だけのリレーのまね。nostr.wine など） */
const AUTH_REJECT = process.env.AUTH_REJECT === "1";
/** AUTH_ON_REQ=1：認証の要る REQ を断るたびに、AUTH をもう一度送る（khatru などの公開リレーのふるまい） */
const AUTH_ON_REQ = process.env.AUTH_ON_REQ === "1";
/** ALLOW_BAD_SIG=1：署名の壊れたイベントも受け取って配る（悪いリレーのまね。アプリが偽物を信じないことを確かめる用） */
const ALLOW_BAD_SIG = process.env.ALLOW_BAD_SIG === "1";
/** LATENCY=400：返事をすべてこのミリ秒だけ遅らせる（遠い公開リレーのまね。DM を送る速さを確かめる用） */
const LATENCY = Number(process.env.LATENCY ?? 0);
const URL_SELF = `ws://localhost:${PORT}`;

/** @type {Map<string, import("nostr-tools").Event>} */
const events = new Map();
/** ALLOW_BAD_SIG のとき：本物と同じ id の偽物（中身を差し替えたもの・署名だけ壊したもの）。読まれたら本物のあとに配る */
const sameIdFakes = [];

const isReplaceable = (k) => k === 0 || k === 3 || (k >= 10000 && k < 20000);
const isEphemeral = (k) => k >= 20000 && k < 30000;

function store(event) {
  if (isEphemeral(event.kind)) return true;
  if (isReplaceable(event.kind)) {
    for (const [id, e] of events) {
      if (e.kind === event.kind && e.pubkey === event.pubkey) {
        if (e.created_at >= event.created_at) return false;
        events.delete(id);
      }
    }
  }
  events.set(event.id, event);
  return true;
}

function query(filters) {
  const out = [];
  for (const filter of filters) {
    const matched = [...events.values()]
      .filter((e) => matchFilters([filter], e))
      .sort((a, b) => b.created_at - a.created_at);
    out.push(...(filter.limit !== undefined ? matched.slice(0, filter.limit) : matched));
  }
  return [...new Map(out.map((e) => [e.id, e])).values()];
}

// ─── NIP-29 の管理（最小限）。本物のグループのリレーと同じく、管理の操作は管理者の一覧（39001）にいる人のものだけ受け取り、
// 部屋の一覧（39001 管理者・39002 メンバー・39005 ピン留め）をリレーの鍵で作り直す。9005 は消した発言をリレーからも消す ───
const GROUP_MOD_KINDS = new Set([9000, 9001, 9005, 9010]);
const RELAY_SK = sha256(new TextEncoder().encode("noroshi-dev-relay-nip29"));
const groupIdOf = (event) => {
  const h = event.tags.filter((t) => t[0] === "h");
  return h.length === 1 ? h[0][1] : null;
};
/** その部屋のいちばん新しい（リレーが作る）一覧 */
function latestGroupList(kind, id) {
  let best = null;
  for (const e of events.values()) if (e.kind === kind && e.tags.some((t) => t[0] === "d" && t[1] === id) && (!best || e.created_at > best.created_at)) best = e;
  return best;
}
/** 断るわけ（受け取るなら null） */
function groupModeration(event) {
  const id = groupIdOf(event);
  if (!id) return "invalid: missing h tag";
  const admins = latestGroupList(39001, id);
  if (!admins?.tags.some((t) => t[0] === "p" && t[1] === event.pubkey)) return "restricted: you are not an admin of this group";
  return null;
}
/** 部屋の一覧を作り直す（前の版は消す）。作り直したイベントを返す */
function rewriteGroupList(kind, id, tags) {
  const prev = latestGroupList(kind, id);
  for (const [eid, e] of events) if (e.kind === kind && e.tags.some((t) => t[0] === "d" && t[1] === id)) events.delete(eid);
  const created_at = Math.max(Math.floor(Date.now() / 1000), (prev?.created_at ?? 0) + 1);
  const next = finalizeEvent({ kind, created_at, content: prev?.content ?? "", tags: [["d", id], ...tags] }, RELAY_SK);
  events.set(next.id, next);
  return next;
}
function applyGroupModeration(event) {
  const id = groupIdOf(event);
  const out = [];
  if (event.kind === 9010) out.push(rewriteGroupList(39005, id, event.tags.filter((t) => (t[0] === "e" || t[0] === "a") && t[1]).map((t) => [t[0], t[1]])));
  if (event.kind === 9005) {
    for (const t of event.tags) {
      const target = t[0] === "e" ? events.get(t[1]) : null;
      if (target && groupIdOf(target) === id) events.delete(target.id);
    }
  }
  if (event.kind === 9000 || event.kind === 9001) {
    const p = event.tags.find((t) => t[0] === "p")?.slice(1) ?? [];
    const [who, ...roles] = p;
    if (!who) return out;
    const members = (latestGroupList(39002, id)?.tags ?? []).filter((t) => t[0] === "p" && t[1] !== who);
    const admins = (latestGroupList(39001, id)?.tags ?? []).filter((t) => t[0] === "p" && t[1] !== who);
    if (event.kind === 9000) {
      members.push(["p", who]);
      if (roles.length > 0) admins.push(["p", who, ...roles]);
    }
    out.push(rewriteGroupList(39002, id, members), rewriteGroupList(39001, id, admins));
  }
  return out;
}

/** いま購読している人に配る */
function broadcast(event) {
  for (const [client, clientSubs] of subs) {
    for (const [subId, filters] of clientSubs) {
      if (matchFilters(filters, event) && client.readyState === client.OPEN) {
        client.send(JSON.stringify(["EVENT", subId, event]));
      }
    }
  }
}

const wss = new WebSocketServer({ port: PORT });
/** 黙らせた接続（BLACKHOLE） */
const blackholed = new WeakSet();
/** 受け取った REQ の合計（開発用。購読を作り直しすぎていないかを見る） */
let reqTotal = 0;
/** ブラウザ（Origin の付いた接続）がつながった数の合計（開発用。アプリが切ってつなぎ直していないかを見る。確かめる側の接続は数えない） */
let browserConnections = 0;
/** 認証がないので断った REQ の数（AUTH=1 のとき） */
let refusedTotal = 0;
/** REQ の形（条件の名前と kind）ごとの数（開発用。どの読み込みが REQ を増やしているかを見る。scripts/soak-outbox.mjs） */
const reqShapes = new Map();
const shapeOf = (filters) =>
  filters
    .map((f) => `${Object.keys(f).filter((k) => k !== "limit" && k !== "since" && k !== "until").sort().join("+")}${f.kinds ? `[${f.kinds.join(",")}]` : ""}`)
    .join(" | ");
/** @type {Map<import("ws").WebSocket, Map<string, object[]>>} */
const subs = new Map();
/** 最近受け取った REQ（開発用。["STATS", { recent: true }] で返す。送り直しの since を確かめる） */
const recentReqs = [];
/**
 * 自動の確認から、走らせたまま変えるふるまい（["CONFIG", {...}] で足し、["CONFIG", null] で戻す）。
 * 送ってきた接続（確かめる側）には効かせない
 * - maxLimit：1 回に返す数の上限（公開リレーの max_limit のまね。strfry は 500）
 * - closeNext：[{ match: { "#p": [..], kinds: [..], limit: 300 }, reason, count }] 条件に合う REQ を count 回 CLOSED で断る
 *   （配列は 1 つでも含めば、数・文字はそのまま同じなら合う）
 * - authKinds：この kind を読む REQ は認証が要る（認証していなければ AUTH を送り、auth-required で断る）
 * - fakesFirst：本物と同じ id の偽物（ALLOW_BAD_SIG）を、本物より先に配る（ほかのリレーが先に偽の写しを届けたのと同じ形。
 *   NDK は購読ごとに id で重なりを除くので、あとから届く本物の写しを取りこぼさないかを見る）
 * - rejectKinds：この kind の EVENT を「blocked」で断る（送れなかったときに、押した瞬間に足した数が戻るか・演出を確かめる）
 */
let config = {};
/** CONFIG を送ってきた接続（確かめる側の接続） */
let configFrom = null;
const matchRule = (filters, match) =>
  filters.some((f) =>
    Object.entries(match).every(([k, v]) => (Array.isArray(v) ? Array.isArray(f[k]) && v.some((x) => f[k].includes(x)) : f[k] === v)),
  );

wss.on("connection", (ws, req) => {
  if (req?.headers?.origin) browserConnections += 1;
  subs.set(ws, new Map());
  // LATENCY：返事を遅らせる（遠い公開リレーのまね）
  const send = (msg) =>
    LATENCY > 0
      ? setTimeout(() => ws.readyState === ws.OPEN && ws.send(JSON.stringify(msg)), LATENCY)
      : ws.readyState === ws.OPEN && ws.send(JSON.stringify(msg));
  const challenge = Math.random().toString(36).slice(2);
  /** 認証した人の公開鍵 */
  let authed = null;
  /** CONFIG の authKinds で、この接続に AUTH を送ったか */
  let authAsked = false;
  if (AUTH) send(["AUTH", challenge]);
  const needsAuth = (filters) => filters.some((f) => !f.kinds || f.kinds.includes(1059));

  ws.on("message", (data) => {
    // 切れているのに気づかない接続のまね（BLACKHOLE のあと）：受け取っても何も返さない
    if (blackholed.has(ws)) return;
    let msg;
    try {
      msg = JSON.parse(String(data));
    } catch {
      return send(["NOTICE", "invalid: json"]);
    }
    const [type, ...rest] = msg;

    if (type === "AUTH") {
      const event = rest[0];
      const tag = (k) => event?.tags?.find((t) => t[0] === k)?.[1];
      const ok =
        verifyEvent(event) &&
        event.kind === 22242 &&
        tag("challenge") === challenge &&
        (tag("relay") ?? "").replace(/\/$/, "") === URL_SELF &&
        Math.abs(event.created_at - Math.floor(Date.now() / 1000)) < 600;
      if (ok && AUTH_REJECT) return send(["OK", event.id, false, "restricted: not a member"]);
      if (ok) authed = event.pubkey;
      return send(["OK", event?.id ?? "", ok, ok ? "" : "auth-required: bad auth event"]);
    }
    if (type === "EVENT") {
      const event = rest[0];
      const genuine = verifyEvent(event);
      if (!genuine && !(ALLOW_BAD_SIG && typeof event?.id === "string")) return send(["OK", event?.id ?? "", false, "invalid: bad signature"]);
      if (AUTH && event.kind === 1059 && !authed) return send(["OK", event.id, false, "auth-required: please authenticate"]);
      if (ws !== configFrom && config.rejectKinds?.includes(event?.kind)) return send(["OK", event.id, false, "blocked: not accepted here"]);
      // NIP-29 の管理（9000・9001・9005・9010）：部屋の管理者の一覧（39001）にいる人のものだけ受け取る
      if (genuine && GROUP_MOD_KINDS.has(event.kind)) {
        const why = groupModeration(event);
        if (why) return send(["OK", event.id, false, why]);
      }
      // 偽物（署名の合わないもの）は、本物の置き換え型を消さずに横に置く（悪いリレーは本物も偽物も配る）。
      // 本物と同じ id の偽物（中身を差し替えたもの・署名だけ壊したもの）も、いま購読している人には配る
      let fresh;
      if (genuine) fresh = !events.has(event.id) && store(event);
      else {
        if (events.has(event.id)) sameIdFakes.push(event);
        else events.set(event.id, event);
        if (sameIdFakes.length > 1000) sameIdFakes.shift();
        fresh = true;
      }
      send(["OK", event.id, true, fresh ? "" : "duplicate:"]);
      if (!fresh) return;
      broadcast(event);
      // 管理を受け取ったら、リレーが署名する部屋の一覧（39001・39002・39005）を作り直して配る
      if (genuine && GROUP_MOD_KINDS.has(event.kind)) for (const e of applyGroupModeration(event)) broadcast(e);
    } else if (type === "REQ") {
      const [subId, ...filters] = rest;
      if (ws !== configFrom) {
        if (config.authKinds && !authed && filters.some((f) => f.kinds?.some((k) => config.authKinds.includes(k)))) {
          refusedTotal += 1;
          // 多くのリレーと同じく、AUTH はこの接続で 1 回だけ送る（断るたびに送り直すのは AUTH_ON_REQ）
          if (!authAsked) send(["AUTH", challenge]);
          authAsked = true;
          return send(["CLOSED", subId, "auth-required: please authenticate"]);
        }
        const rule = (config.closeNext ?? []).find((r) => r.count > 0 && matchRule(filters, r.match));
        if (rule) {
          rule.count -= 1;
          refusedTotal += 1;
          return send(["CLOSED", subId, rule.reason]);
        }
      }
      if (AUTH && needsAuth(filters)) {
        if (!authed) {
          refusedTotal += 1;
          if (AUTH_ON_REQ) send(["AUTH", challenge]);
          return send(["CLOSED", subId, "auth-required: please authenticate"]);
        }
        // 認証した人宛ての DM だけ（ほかの人の DM は、宛先を知っていても読ませない）
        if (filters.some((f) => !(f["#p"]?.length === 1 && f["#p"][0] === authed)))
          return send(["CLOSED", subId, "restricted: you can only read your own DMs"]);
      }
      reqTotal += 1;
      const shape = shapeOf(filters);
      reqShapes.set(shape, (reqShapes.get(shape) ?? 0) + 1);
      if (ws !== configFrom) {
        recentReqs.push({ subId, filters, at: Date.now() });
        if (recentReqs.length > 300) recentReqs.shift();
      }
      subs.get(ws).set(subId, filters);
      const capped = config.maxLimit && ws !== configFrom ? filters.map((f) => ({ ...f, limit: Math.min(f.limit ?? config.maxLimit, config.maxLimit) })) : filters;
      const fakes = sameIdFakes.filter((e) => matchFilters(filters, e));
      const fakesFirst = !!config.fakesFirst && ws !== configFrom;
      if (fakesFirst) for (const e of fakes) send(["EVENT", subId, e]);
      for (const e of query(capped)) send(["EVENT", subId, e]);
      if (!fakesFirst) for (const e of fakes) send(["EVENT", subId, e]);
      send(["EOSE", subId]);
    } else if (type === "CLOSE") {
      subs.get(ws).delete(rest[0]);
    } else if (type === "BLACKHOLE") {
      // 開発用：いまある接続（送ってきた接続のほか）を、閉じないまま黙らせる。
      // Mac のスリープ・回線の切り替えのあとに残る、開いて見えるのに届かない接続のまね。新しい接続はふつうに使える
      for (const other of subs.keys()) if (other !== ws) blackholed.add(other);
      send(["BLACKHOLE", blackholed.size]);
    } else if (type === "DROP") {
      // 開発用：いまある接続（送ってきた接続のほか）を切る。アプリはつなぎ直すので、リレーの「切れた・つながった」が起きる
      // （公開リレーで NDK が一時的なリレーをつないでは外す出入りのまね。設定の画面がそのたびに描き直していないかを見る）
      let dropped = 0;
      for (const other of subs.keys())
        if (other !== ws) {
          other.terminate();
          dropped += 1;
        }
      send(["DROP", dropped]);
    } else if (type === "STATS") {
      // 開発用：いま開いている購読の数（長く動かしたときに購読が溜まっていかないかを見る。scripts/soak.mjs）
      let open = 0;
      for (const clientSubs of subs.values()) open += clientSubs.size;
      send([
        "STATS",
        {
          connections: subs.size,
          browserConnections,
          subscriptions: open,
          events: events.size,
          reqs: reqTotal,
          shapes: Object.fromEntries(reqShapes),
          refused: refusedTotal,
          ...(rest[0]?.recent ? { recent: recentReqs } : {}),
        },
      ]);
    } else if (type === "CONFIG") {
      // 開発用：走らせたままふるまいを変える（自動の確認で、公開リレーの断り方・上限をまねる）
      config = rest[0] ? { ...config, ...rest[0] } : {};
      configFrom = rest[0] ? ws : null;
      send(["CONFIG", config]);
    } else if (type === "COUNT") {
      const [subId, ...filters] = rest;
      send(["COUNT", subId, { count: query(filters.map(({ limit: _l, ...f }) => f)).length }]);
    }
  });

  ws.on("close", () => subs.delete(ws));
});

// ─── サンプルデータ（付録A の見本と同じ内容） ─────────────────────────

function seed() {
  const now = Math.floor(Date.now() / 1000);
  // 名前から決まる鍵（毎回同じ npub になる）。開発専用なので公開リレーには出さないこと
  const key = (name) => sha256(new TextEncoder().encode(`sats-os-nostr-dev:${name}`));
  const users = {
    me: { name: "のろし", about: "Bitcoin と Nostr の勉強会をしています" },
    mika: { name: "hodler_mika", about: "セルフカストディ勉強中" },
    tom: { name: "lnとむ", about: "ライトニングノード運用" },
    taro: { name: "ノード太郎", about: "リレーとノードの話が好き" },
    satoko: { name: "サトコ", about: "勉強会の参加者" },
  };
  for (const u of Object.values(users)) u.sk = key(u.name);
  for (const u of Object.values(users)) u.pk = getPublicKey(u.sk);

  const sign = (user, template) => {
    const e = finalizeEvent({ tags: [], content: "", ...template }, user.sk);
    store(e);
    return e;
  };

  for (const [id, u] of Object.entries(users)) {
    sign(u, {
      kind: 0,
      created_at: now - 86400 * 30,
      content: JSON.stringify({ name: u.name, display_name: u.name, about: u.about, nip05: `${id}@dev.local` }),
    });
  }
  // 自分は全員をフォロー
  sign(users.me, {
    kind: 3,
    created_at: now - 86400 * 7,
    tags: [users.mika, users.tom, users.taro, users.satoko].map((u) => ["p", u.pk]),
  });
  sign(users.me, {
    kind: 10002,
    created_at: now - 86400 * 7,
    tags: [["r", `ws://localhost:${PORT}`]],
  });

  const note = (user, minutesAgo, content, tags = []) =>
    sign(user, { kind: 1, created_at: now - minutesAgo * 60, content, tags });
  const react = (user, target, minutesAgo) =>
    sign(user, {
      kind: 7,
      created_at: now - minutesAgo * 60,
      content: "+",
      tags: [
        ["e", target.id],
        ["p", target.pubkey],
      ],
    });
  const zap = (from, target, sats, minutesAgo, comment = "") => {
    const request = finalizeEvent(
      {
        kind: 9734,
        created_at: now - minutesAgo * 60,
        content: comment,
        tags: [
          ["p", target.pubkey],
          ["e", target.id],
          ["amount", String(sats * 1000)],
        ],
      },
      from.sk,
    );
    // 本来は LNURL サーバーが署名する。開発用なので送り手の鍵で代用する
    sign(from, {
      kind: 9735,
      created_at: now - minutesAgo * 60,
      tags: [
        ["p", target.pubkey],
        ["e", target.id],
        ["bolt11", fakeBolt11(sats, now - minutesAgo * 60)],
        ["description", JSON.stringify(request)],
      ],
    });
  };
  const reply = (user, minutesAgo, content, parent, root = parent) =>
    note(user, minutesAgo, content, [
      ["e", root.id, "", "root"],
      ...(parent.id !== root.id ? [["e", parent.id, "", "reply"]] : []),
      ["p", parent.pubkey],
    ]);

  const n1 = note(users.mika, 3, "今夜は駅前でハードウェアウォレットの勉強会。セルフカストディ始めたい人ぜひ。");
  const n2 = note(
    users.tom,
    12,
    "ノードのチャネル整理完了。手数料の設定ちょっと見直した。\nhttps://placehold.co/600x300/2a1d10/9a7a52.png",
  );
  const n3 = note(users.taro, 40, "リレーを日本向けに絞ったらタイムラインがだいぶ快適になった。");
  const n4 = note(users.me, 90, "新しいカフェ、来週オープンです");
  note(users.satoko, 60 * 26, `nostr:${nip19.npubEncode(users.me.pk)} 次の勉強会いつですか？`, [["p", users.me.pk]]);
  sign(users.mika, {
    kind: 6,
    created_at: now - 60 * 25,
    content: JSON.stringify(n4),
    tags: [
      ["e", n4.id],
      ["p", n4.pubkey],
    ],
  });

  // n1: 返信 4・リポスト 2・いいね 18・Zap 2,100
  const r1 = reply(users.taro, 2, "参加します！初心者でも大丈夫ですか？", n1);
  reply(users.mika, 1, "大丈夫です！手ぶらでどうぞ", r1, n1);
  reply(users.satoko, 2, "行きたい…！", n1);
  reply(users.tom, 1, "資料あとで共有します", n1);
  for (const [i, u] of [users.tom, users.taro].entries()) {
    sign(u, { kind: 6, created_at: now - 60 - i, content: JSON.stringify(n1), tags: [["e", n1.id], ["p", n1.pubkey]] });
  }
  react(users.me, n1, 2);
  for (let i = 0; i < 17; i++) {
    react({ sk: key(`fan-${i}`) }, n1, 2);
  }
  zap(users.me, n1, 2100, 2, "勉強会の資料ありがとう！");

  // n2: 返信 1・いいね 7・Zap 500
  reply(users.mika, 8, "おつかれさま！", n2);
  for (let i = 0; i < 7; i++) {
    react({ sk: key(`fan2-${i}`) }, n2, 5);
  }
  zap(users.taro, n2, 500, 6);

  // 自分の投稿への反応（フェーズ3の通知の確認用）
  react(users.mika, n4, 30);
  react(users.taro, n4, 29);
  zap(users.tom, n4, 2100, 7, "勉強会の資料ありがとう！");

  // DM（付録A の A-3・A-4）。NIP-17 は相手宛てと自分宛ての 2 通を包む
  const dm = (from, to, minutesAgo, content) => {
    const rumor = nip59.createRumor(
      { kind: 14, created_at: now - minutesAgo * 60, content, tags: [["p", to.pk]] },
      from.sk,
    );
    for (const recipient of [to, from]) {
      store(nip59.createWrap(nip59.createSeal(rumor, from.sk, recipient.pk), recipient.pk));
    }
  };
  dm(users.mika, users.me, 17, "今日の勉強会、何時からでしたっけ？");
  dm(users.me, users.mika, 14, "19時からです！ハードウェアウォレットあれば持ってきてください");
  dm(users.mika, users.me, 2, "了解です！じゃあ19時に駅前で");
  dm(users.satoko, users.me, 25, "資料のリンク送ってもらえますか？");
  dm(users.tom, users.me, 60 * 26, "チャネル開けましたか？");
  dm(users.me, users.tom, 60 * 25, "チャネル開けました、ありがとう");
  // 古い NIP-04 の DM（受信・表示だけ対応）
  sign(users.taro, {
    kind: 4,
    created_at: now - 86400 * 3,
    content: nip04.encrypt(users.taro.sk, users.me.pk, "また今度リレーの話しましょう"),
    tags: [["p", users.me.pk]],
  });

  return { me: users.me, n3 };
}

wss.on("listening", () => {
  console.log(`[dev-relay] ws://localhost:${PORT} で待ち受け中`);
  if (SEED) {
    const { me } = seed();
    console.log(`[dev-relay] サンプルデータ ${events.size} 件を入れました`);
    console.log(`[dev-relay] このnpubでログイン: ${nip19.npubEncode(me.pk)}`);
  }
});
