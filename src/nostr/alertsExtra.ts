// 通知に足す種類（Amethyst・通知と投稿のまとまり）：
// - NIP-22 のコメント（kind 1111）：自分の投稿（写真・投票・コミュニティ・広場など kind 1 でないもの）への返信。p か P が自分
// - バッジをもらった（kind 8）
// - 自分のイベントの予定への出欠（kind 31925）
// - 自分の投票への答え（kind 1018。答えには p タグがないので、自分の最近の投票の e で聞く）
// alerts.ts の add() に渡して、ほかの通知と同じく署名を確かめてから出す
import { NDKKind, NDKSubscriptionCacheUsage, type NDKEvent, type NDKRelay, type NDKSubscription, type NostrEvent } from "@nostr-dev-kit/ndk";

import type { AlertItem } from "./alerts";
import { ndk } from "./ndk";
import { subscribeRole } from "./relayUse";

const COMMENT = NDKKind.GenericReply; // 1111
const BADGE_AWARD = 8 as NDKKind;
const RSVP = 31925 as NDKKind;
const POLL = 1068 as NDKKind;
const POLL_RESPONSE = 1018 as NDKKind;

/** 自分の最近の投票（答えを聞く先）。開き直し・つなぎ直しのたびに取り直さないよう、10 分は覚えておく */
const POLL_CACHE_MS = 10 * 60_000;
let myPolls: { owner: string; ids: Set<string>; at: number } | null = null;

let subs: NDKSubscription[] = [];
let generation = 0;

const tagValue = (e: NDKEvent, name: string) => e.tags.find((t) => t[0] === name && t[1])?.[1];
const HEX64 = /^[0-9a-f]{64}$/;

/** 出欠の答え（NIP-52）。知らない値は null */
export type RsvpStatus = "accepted" | "tentative" | "declined";
function rsvpStatus(v: string | undefined): RsvpStatus | null {
  return v === "accepted" || v === "tentative" || v === "declined" ? v : null;
}

/** alerts.ts の classify() の続き。この種類でないもの・自分宛てでないものは null */
export function classifyExtra(event: NDKEvent, owner: string): AlertItem | null {
  const at = event.created_at ?? 0;
  switch (event.kind) {
    case COMMENT: {
      // すぐ上の親（e・p）か、スレッドの元（E・P）が自分のもの。どちらでもなく本文で呼ばれただけならメンション
      const parentP = tagValue(event, "p");
      const rootP = tagValue(event, "P");
      const mentioned = event.tags.some((t) => (t[0] === "p" || t[0] === "P") && t[1] === owner);
      if (!mentioned) return null;
      const isReply = parentP === owner || rootP === owner;
      const parent = tagValue(event, "e") ?? tagValue(event, "a");
      const root = tagValue(event, "E") ?? tagValue(event, "A");
      return {
        key: event.id,
        type: isReply ? "reply" : "mention",
        createdAt: at,
        actors: [event.pubkey],
        targetId: isReply && parent && HEX64.test(parent) ? parent : undefined,
        openId: event.id,
        text: event.content,
        tags: event.tags,
        thread: isReply && root && HEX64.test(root) ? root : undefined,
      };
    }
    case BADGE_AWARD: {
      // バッジを贈れるのは、そのバッジを作った人だけ（a の 2 つ目が贈った人と同じもの）
      const coord = event.tags.find((t) => t[0] === "a" && t[1]?.startsWith("30009:"))?.[1];
      if (!coord || coord.split(":")[1] !== event.pubkey) return null;
      if (!event.tags.some((t) => t[0] === "p" && t[1] === owner)) return null;
      return { key: `badge:${event.id}`, type: "badge", createdAt: at, actors: [event.pubkey], coord };
    }
    case RSVP: {
      // 自分が出した予定（a が 31922・31923 の自分のもの）への答えだけ
      const coord = event.tags.find((t) => t[0] === "a" && /^3192[23]:/.test(t[1] ?? ""))?.[1];
      const status = rsvpStatus(tagValue(event, "status"));
      if (!coord || coord.split(":")[1] !== owner || !status) return null;
      return { key: `rsvp:${coord}:${status}`, type: "rsvp", createdAt: at, actors: [event.pubkey], coord, status };
    }
    case POLL_RESPONSE: {
      const poll = tagValue(event, "e");
      if (!poll || !myPolls || myPolls.owner !== owner || !myPolls.ids.has(poll)) return null;
      return { key: `vote:${poll}`, type: "vote", createdAt: at, actors: [event.pubkey], targetId: poll, openId: poll };
    }
    default:
      return null;
  }
}

/** 自分の最近の投票の id（30 日・20 件まで） */
function loadMyPolls(owner: string): Promise<Set<string>> {
  if (myPolls && myPolls.owner === owner && Date.now() - myPolls.at < POLL_CACHE_MS) return Promise.resolve(myPolls.ids);
  return new Promise((resolve) => {
    const ids = new Set<string>();
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      sub.stop();
      myPolls = { owner, ids, at: Date.now() };
      resolve(ids);
    };
    const sub = ndk.subscribe(
      { kinds: [POLL], authors: [owner], since: Math.floor(Date.now() / 1000) - 30 * 86400, limit: 20 },
      {
        closeOnEose: true,
        cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
        // 自分の投票の id を集めるだけ（答えの通知は、答えの署名を確かめてから出す）
        onEvent: (e: NDKEvent) => {
          if (e.pubkey === owner) ids.add(e.id);
        },
        onEose: finish,
      },
    );
    setTimeout(finish, 6000);
  });
}

/**
 * 足した種類の購読を始める。onEvent は alerts.ts の add（署名を確かめてから通知に入れる）。
 * コメントは P（スレッドの元の人）だけに自分が入ることもあるので、#p と #P の 2 つで聞く。
 * 通知の本体と同じく、ふだん読むリレー（general）にだけ聞く。書き手のない条件を NDK に任せると、「使うと決めたリレー」全部
 * （DM 用リレー・部屋・検索など）に送り、新しくつながったリレーのたびにも広げていた（pool monitor）。
 * 端末のキャッシュは読まない（通知の一覧は届いたものから作り直す。起動のたびに SQLite を #p で探さない）
 */
export function startExtraAlerts(
  owner: string,
  onEvent: (e: NDKEvent) => void,
  /** 2 つ目からの写し（署名の違う写しが先に届いても、本物を通すため。alerts.ts の addCopy） */
  onEventDup?: (e: NDKEvent | NostrEvent, relay?: NDKRelay) => void,
) {
  stopExtraAlerts();
  const gen = generation;
  subs.push(
    subscribeRole(
      [
        { kinds: [COMMENT, BADGE_AWARD, RSVP], "#p": [owner], limit: 150 },
        { kinds: [COMMENT], "#P": [owner], limit: 100 },
      ],
      {
        closeOnEose: false,
        cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
        // 署名は受け手（alerts.ts の add）が確かめてから通知に出す。NDK にもその場で確かめさせると、1 件 4〜7ms で
        // 開いた直後に JS が止まっていた（2026-11-26）。確かめていないものは端末のキャッシュに入れない
        skipVerification: true,
        dontSaveToCache: true,
        onEvent,
        onEventDup,
      },
      "general",
    ),
  );
  void loadMyPolls(owner).then((ids) => {
    if (gen !== generation || ids.size === 0) return;
    subs.push(
      subscribeRole(
        { kinds: [POLL_RESPONSE], "#e": [...ids], limit: 200 },
        {
        closeOnEose: false,
        cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
        // 署名は受け手（alerts.ts の add）が確かめてから通知に出す。NDK にもその場で確かめさせると、1 件 4〜7ms で
        // 開いた直後に JS が止まっていた（2026-11-26）。確かめていないものは端末のキャッシュに入れない
        skipVerification: true,
        dontSaveToCache: true,
        onEvent,
        onEventDup,
      },
        "general",
      ),
    );
  });
}

/** 続いている購読（裏から戻ったときの追いつき：alerts.ts の catchUpAlerts） */
export function extraAlertSubs(): readonly NDKSubscription[] {
  return subs;
}

export function stopExtraAlerts() {
  generation += 1;
  for (const s of subs) s.stop();
  subs = [];
}
