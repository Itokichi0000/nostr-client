// ライブ配信のお知らせ（NIP-53 kind 30311）を出す・続ける・終える。
// 映像そのものは OBS・zap.stream・YouTube などで流し、ここではその URL・題・時刻を Nostr に告げる。
// NIP-53 では 1 時間更新のない「ライブ中」は終わったものとみなされるので、アプリを開いているあいだは 45 分ごとに出し直す
import { NDKEvent, nip19 } from "@nostr-dev-kit/ndk";
import { create } from "zustand";

import { kv } from "@/lib/kv";
import { parseUrl } from "@/lib/urlParts";
import { publishNote } from "./actions";
import { LIVE_KIND } from "./calendar";
import { ndk } from "./ndk";
import { signAndPublishReplaceable } from "./signers";
import { t } from "@/i18n";

/** 出し直す間（NIP-53 の 1 時間より前に） */
const REFRESH_MS = 45 * 60_000;
const keyOf = (me: string) => `noroshi.live.mine.${me}`;

export type LiveDraft = {
  title: string;
  /** 配信の URL（https。HLS の .m3u8 なら zap.stream などのクライアントでその場で見られる） */
  streaming: string;
  summary?: string;
  /** 決めた時刻に始める（なければ、いまから） */
  starts?: number;
};

/** いま出している自分の配信（端末に覚えて、開き直しても続ける） */
/** at：始めた時刻、last：最後に出した時刻（どちらも unix 秒） */
type Mine = { d: string; tags: string[][]; status: "live" | "planned"; at: number; last: number };
export const useMyLive = create<{ mine: Mine | null }>()(() => ({ mine: null }));

/** 配信の URL として受け付けるか（https だけ） */
export function isStreamUrl(url: string): boolean {
  const u = parseUrl(url);
  return !!u && u.protocol === "https:" && !!u.hostname;
}

function load(me: string): Mine | null {
  try {
    const raw = JSON.parse(kv.getItem(keyOf(me)) ?? "null") as Mine | null;
    return raw && typeof raw.d === "string" && Array.isArray(raw.tags) ? { ...raw, last: raw.last ?? raw.at } : null;
  } catch {
    return null;
  }
}

function save(me: string, mine: Mine | null) {
  if (mine) kv.setItem(keyOf(me), JSON.stringify(mine));
  else kv.removeItem(keyOf(me));
  useMyLive.setState({ mine });
}

async function publish(tags: string[][]): Promise<NDKEvent> {
  const ev = new NDKEvent(ndk, { kind: LIVE_KIND, content: "", tags });
  await signAndPublishReplaceable(ev);
  return ev;
}

/** 配信のお知らせを出す。announce なら、タイムラインにも投稿で知らせる（配信のカードが付く） */
export async function startLive(draft: LiveDraft, announce: boolean): Promise<NDKEvent> {
  const me = ndk.signer?.pubkey;
  if (!me) throw new Error(t("署名方式でログインすると使えます"));
  const title = draft.title.trim();
  if (!title) throw new Error(t("配信の題を入れてください"));
  if (!isStreamUrl(draft.streaming)) throw new Error(t("配信の URL（https:// から始まるもの）を入れてください"));
  const now = Math.floor(Date.now() / 1000);
  const planned = !!draft.starts && draft.starts > now + 60;
  const d = `noroshi-${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const tags: string[][] = [
    ["d", d],
    ["title", title.slice(0, 120)],
    ["streaming", draft.streaming.trim()],
    ["status", planned ? "planned" : "live"],
    ["starts", String(planned ? draft.starts : now)],
    ["p", me, "", "Host"],
    ["alt", t("ライブ配信：{title}", { title: title.slice(0, 120) })],
  ];
  if (draft.summary?.trim()) tags.push(["summary", draft.summary.trim().slice(0, 300)]);
  const ev = await publish(tags);
  save(me, { d, tags, status: planned ? "planned" : "live", at: now, last: now });
  if (announce) {
    const naddr = nip19.naddrEncode({ kind: LIVE_KIND, pubkey: me, identifier: d });
    const head = planned ? t("📅 ライブ配信の予定") : t("🔴 ライブ配信中");
    await publishNote(t("{head}：{title}", { head, title }) + `\nnostr:${naddr}`, undefined, [["a", `${LIVE_KIND}:${me}:${d}`]]);
  }
  return ev;
}

/** 配信を終える（status を ended にして出し直す）。event は自分の配信のお知らせ */
export async function endLive(event: NDKEvent): Promise<void> {
  const me = ndk.signer?.pubkey;
  if (!me || event.pubkey !== me) throw new Error(t("自分の配信だけを終えられます"));
  const now = Math.floor(Date.now() / 1000);
  const tags = event.tags.filter((t) => t[0] !== "status" && t[0] !== "ends").map((t) => [...t]);
  tags.push(["status", "ended"], ["ends", String(now)]);
  await publish(tags);
  const mine = useMyLive.getState().mine ?? load(me);
  if (mine && mine.d === event.tagValue("d")) save(me, null);
}

/** 予定の配信を、いま始める */
export async function goLive(event: NDKEvent): Promise<void> {
  const me = ndk.signer?.pubkey;
  if (!me || event.pubkey !== me) throw new Error(t("自分の配信だけを始められます"));
  const now = Math.floor(Date.now() / 1000);
  const tags = event.tags.filter((t) => t[0] !== "status" && t[0] !== "starts").map((t) => [...t]);
  tags.push(["status", "live"], ["starts", String(now)]);
  await publish(tags);
  save(me, { d: event.tagValue("d") ?? "", tags, status: "live", at: now, last: now });
}

let timer: ReturnType<typeof setInterval> | null = null;

/** ログインしているあいだ、ライブ中の自分の配信を出し直し続ける（Services から） */
export function keepLiveFresh(me: string): () => void {
  useMyLive.setState({ mine: load(me) });
  const tick = () => {
    const mine = useMyLive.getState().mine;
    if (!mine || mine.status !== "live" || ndk.signer?.pubkey !== me) return;
    const now = Math.floor(Date.now() / 1000);
    // 6 時間を過ぎたら、出し直さない（終え忘れた配信が、いつまでもライブ中に見えないように）
    if (now - mine.at > 6 * 3600) return save(me, null);
    if ((now - mine.last) * 1000 < REFRESH_MS - 60_000) return;
    void publish(mine.tags)
      .then(() => save(me, { ...mine, last: now }))
      .catch(() => {});
  };
  // 閉じていたあいだに時間がたっていれば、開いたときにすぐ出し直す
  tick();
  timer = setInterval(tick, 60_000);
  return () => {
    if (timer) clearInterval(timer);
    timer = null;
  };
}
