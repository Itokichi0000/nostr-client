// 下書きをほかの端末とそろえる（NIP-37、kind 31234。Amethyst の DraftWrapEvent と同じ形）。設定 → 投稿 でオンのときだけ。
// - 下書き（書きかけの kind 1）を、自分あてに NIP-44 で暗号化して content に入れ、d に下書きの id、k に 1、
//   NIP-40 の expiration（90 日）を付けて、置き換え型のイベントとして上げる
// - 消した下書きは、中身を空にした 31234（1 分で消える expiration つき）で上げ直す（NIP-37 の消し方）
// - リモート署名・ブラウザ拡張では暗号化・復号のたびに確認が出るので、送るのは投稿画面を閉じたとき（まとめて）、
//   読むのは下書きの一覧を開いたときだけ
import { NDKEvent, NDKSubscriptionCacheUsage, type NDKKind, type NDKTag } from "@nostr-dev-kit/ndk";
import { useEffect } from "react";
import { create } from "zustand";

import { draftHasSecret, draftVisibleTo, getDraft, putDraft, removeDraft, useDrafts, type Draft } from "@/lib/drafts";
import { kv } from "@/lib/kv";
import { isMediaUrl } from "@/lib/mediaUrl";
import { usePostOptions } from "@/lib/postOptions";
import type { UploadedMedia } from "@/lib/upload";
import { useAccount } from "./account";
import { ndk } from "./ndk";
import { verified } from "./sigQueue";
import { signAndPublishReplaceable, withSignerTimeout } from "./signers";
import { CUSTOM_TAGS } from "./customEvents";

export const DRAFT_WRAP_KIND = 31234 as NDKKind;
const EXPIRE_SEC = 90 * 86400;
/** 1 回に送る・開く数（署名アプリの確認が続けて何十も出ないように） */
const MAX_PER_ROUND = 10;
const MAX_PULL = 20;
const WAIT_MS = 6000;

const nowSec = () => Math.floor(Date.now() / 1000);

/** 送った・受け取った下書き（id → 中身の印と、31234 の時刻）。アカウントごとに端末に置く */
type Synced = Record<string, { hash: string; at: number }>;
const syncedKey = (owner: string) => `noroshi.draftSync.${owner}`;

function loadSynced(owner: string): Synced {
  try {
    const v = JSON.parse(kv.getItem(syncedKey(owner)) ?? "{}") as unknown;
    return v && typeof v === "object" ? (v as Synced) : {};
  } catch {
    return {};
  }
}
function saveSynced(owner: string, s: Synced) {
  kv.setItem(syncedKey(owner), JSON.stringify(s));
}

/** ログアウト・アカウントを消すとき：下書きをそろえた記録を消す */
export function forgetDraftSync(owner: string) {
  try {
    kv.removeItem(syncedKey(owner));
  } catch {}
}

/** ほかの端末と分けない下書き（書き直しは元の投稿に結びつくので送らない） */
const syncable = (d: Draft) => !d.id.startsWith("rewrite:") && /^[\w:.-]{1,200}$/.test(d.id);

/** 中身が変わったかを見る印（文・メンション・添付・返信先） */
function hashOf(d: Draft): string {
  const s = JSON.stringify([d.text, d.mentions, (d.media ?? []).map((m) => m.url), d.reply ?? "", d.quote ?? "", d.community ?? ""]);
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0;
  return `${s.length}:${h}`;
}

/** 下書き → 中の kind 1（ほかのクライアントでも読める形。Noroshi だけのものは noroshi- のタグ） */
function innerOf(d: Draft, owner: string): object {
  const tags: NDKTag[] = [];
  if (d.reply) tags.push(["e", d.reply, "", "reply"]);
  if (d.quote) tags.push(["q", d.quote]);
  if (d.community) tags.push(["a", d.community]);
  for (const [label, pubkey] of d.mentions) tags.push([CUSTOM_TAGS.draftMention, label, pubkey]);
  for (const m of d.media ?? []) tags.push([CUSTOM_TAGS.draftMedia, JSON.stringify(m)]);
  return { kind: 1, pubkey: owner, created_at: Math.floor(d.updatedAt / 1000), content: d.text, tags };
}

const HEX64 = /^[0-9a-f]{64}$/;

function readMedia(raw: string): UploadedMedia | null {
  try {
    const m = JSON.parse(raw) as Record<string, unknown>;
    if (!isMediaUrl(m.url) || typeof m.sha256 !== "string" || typeof m.mime !== "string" || typeof m.size !== "number") return null;
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
    return {
      url: m.url,
      sha256: m.sha256.slice(0, 64),
      mime: m.mime.slice(0, 100),
      size: m.size,
      width: num(m.width),
      height: num(m.height),
      alt: typeof m.alt === "string" ? m.alt.slice(0, 500) : undefined,
    };
  } catch {
    return null;
  }
}

/** 中の kind 1 → 下書き（形の合わないものは null） */
function draftFrom(id: string, inner: unknown, at: number): Draft | null {
  if (!inner || typeof inner !== "object") return null;
  const e = inner as { kind?: unknown; content?: unknown; tags?: unknown };
  if (e.kind !== 1 || typeof e.content !== "string" || !Array.isArray(e.tags)) return null;
  const tags = (e.tags as unknown[]).filter((t): t is string[] => Array.isArray(t) && t.every((x) => typeof x === "string"));
  const reply = tags.find((t) => t[0] === "e" && HEX64.test(t[1] ?? ""))?.[1];
  const quote = tags.find((t) => t[0] === "q" && HEX64.test(t[1] ?? ""))?.[1];
  const community = tags.find((t) => t[0] === "a" && /^34550:[0-9a-f]{64}:/.test(t[1] ?? ""))?.[1];
  const mentions = tags
    .filter((t) => t[0] === CUSTOM_TAGS.draftMention && t[1] && HEX64.test(t[2] ?? ""))
    .slice(0, 50)
    .map((t) => [t[1].slice(0, 100), t[2]] as [string, string]);
  const media = tags
    .filter((t) => t[0] === CUSTOM_TAGS.draftMedia && t[1])
    .slice(0, 10)
    .map((t) => readMedia(t[1]))
    .filter((m): m is UploadedMedia => !!m);
  return {
    id,
    text: e.content.slice(0, 20_000),
    mentions,
    updatedAt: at * 1000,
    ...(reply ? { reply } : {}),
    ...(quote ? { quote } : {}),
    ...(community ? { community } : {}),
    ...(media.length > 0 ? { media } : {}),
  };
}

/** いまのアカウント（署名できるときだけ）。開いた直後は署名者を作り直しているので、少しだけ待つ */
async function signingOwner(): Promise<string | null> {
  const owner = useAccount.getState().pubkey;
  for (let i = 0; owner && !ndk.signer && i < 30; i++) await new Promise((r) => setTimeout(r, 300));
  if (!owner || !ndk.signer || useAccount.getState().pubkey !== owner) return null;
  const me = (await withSignerTimeout(ndk.signer.user())).pubkey;
  return me === owner ? owner : null;
}

let chain: Promise<void> = Promise.resolve();
/** 順番に 1 つずつ（署名アプリに同時に頼まない） */
function queued(fn: () => Promise<void>): Promise<void> {
  const run = chain.catch(() => {}).then(fn);
  chain = run.catch(() => {});
  return run;
}

/** 変えた下書きを送り、消した下書きは空にして上げ直す */
export function pushDrafts(): Promise<void> {
  return queued(async () => {
    if (!usePostOptions.getState().syncDrafts) return;
    const owner = await signingOwner();
    if (!owner) return;
    const synced = loadSynced(owner);
    // 送るのは、このアカウントの下書きだけ（前の版の owner のない下書き・秘密鍵の入った下書きは送らない）
    const all = useDrafts.getState().drafts;
    const local = all.filter((d) => d.owner === owner && syncable(d) && !draftHasSecret(d));
    let budget = MAX_PER_ROUND;
    for (const d of local) {
      if (budget <= 0) break;
      const hash = hashOf(d);
      if (synced[d.id]?.hash === hash) continue;
      budget -= 1;
      const content = await withSignerTimeout(ndk.signer!.encrypt(ndk.getUser({ pubkey: owner }), JSON.stringify(innerOf(d, owner)), "nip44"));
      // 書き手を決めておく（暗号化を待つあいだにアカウントを切り替えたら、署名しない）
      const at = nowSec();
      const ev = new NDKEvent(ndk, {
        kind: DRAFT_WRAP_KIND,
        pubkey: owner,
        content,
        tags: [["d", d.id], ["k", "1"], ["expiration", String(at + EXPIRE_SEC)]],
      });
      await signAndPublishReplaceable(ev, (synced[d.id]?.at ?? 0) + 1);
      synced[d.id] = { hash, at: ev.created_at ?? at };
      saveSynced(owner, synced);
    }
    // 消した下書き：中身を空にした 31234（NIP-37 の消し方。1 分で消える）。
    // 前の版で送った下書き（いまは owner のないもの）は、端末に残っていれば消したことにしない
    const ids = new Set(all.filter((d) => draftVisibleTo(d, owner)).map((d) => d.id));
    for (const id of Object.keys(synced)) {
      if (budget <= 0) break;
      if (ids.has(id)) continue;
      budget -= 1;
      const ev = new NDKEvent(ndk, { kind: DRAFT_WRAP_KIND, pubkey: owner, content: "", tags: [["d", id], ["k", "1"], ["expiration", String(nowSec() + 60)]] });
      await signAndPublishReplaceable(ev, (synced[id]?.at ?? 0) + 1);
      delete synced[id];
      saveSynced(owner, synced);
    }
  });
}

/** ほかの端末の下書きを読んで、この端末の一覧に足す（新しいものだけを開く）。返すのは足した数 */
export function pullDrafts(): Promise<number> {
  let added = 0;
  return queued(async () => {
    if (!usePostOptions.getState().syncDrafts) return;
    const owner = await signingOwner();
    if (!owner) return;
    const got: NDKEvent[] = [];
    await new Promise<void>((resolve) => {
      const sub = ndk.subscribe(
        { kinds: [DRAFT_WRAP_KIND], authors: [owner], "#k": ["1"], limit: 50 },
        {
          closeOnEose: true,
          cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
          onEvent: (e: NDKEvent) => {
            if (e.pubkey === owner && got.length < 200) got.push(e);
          },
          onEose: () => resolve(),
        },
      );
      setTimeout(() => {
        sub.stop();
        resolve();
      }, WAIT_MS);
    });
    // d ごとに、署名を確かめたもののうちいちばん新しいもの（先に選ぶと、偽の新しい版 1 つで本物が隠れる）
    const byD = new Map<string, NDKEvent[]>();
    for (const e of got) {
      const d = e.tagValue("d");
      if (!d) continue;
      byD.set(d, [...(byD.get(d) ?? []), e]);
    }
    const latest: NDKEvent[] = [];
    for (const list of byD.values()) {
      for (const e of list.sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0))) {
        if (await verified(e)) {
          latest.push(e);
          break;
        }
      }
    }
    const synced = loadSynced(owner);
    let opened = 0;
    for (const e of latest.sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0))) {
      const id = e.tagValue("d")!;
      const at = e.created_at ?? 0;
      if (!syncable({ id } as Draft)) continue;
      const exp = Number(e.tagValue("expiration"));
      const local = getDraft(id, owner);
      // もう知っている版（自分で送った・前に開いた）は開かない
      if ((synced[id]?.at ?? 0) >= at) continue;
      if (!e.content) {
        // ほかの端末で消した下書き。そのあとこの端末で書き足していなければ、こちらでも消す（このアカウントのものだけ）
        if (local && local.owner === owner && local.updatedAt <= at * 1000) removeDraft(id, owner);
        delete synced[id];
        saveSynced(owner, synced);
        continue;
      }
      if ((Number.isFinite(exp) && exp > 0 && exp <= nowSec()) || opened >= MAX_PULL) continue;
      if (local && local.updatedAt >= at * 1000) continue;
      opened += 1;
      try {
        const plain = await withSignerTimeout(ndk.signer!.decrypt(ndk.getUser({ pubkey: owner }), e.content, "nip44"));
        const draft = draftFrom(id, JSON.parse(plain), at);
        if (!draft || useAccount.getState().pubkey !== owner) continue;
        putDraft({ ...draft, owner });
        synced[id] = { hash: hashOf(draft), at };
        saveSynced(owner, synced);
        added += 1;
      } catch {
        // 開けない下書き（ほかのアカウントのもの・壊れたもの）は飛ばす
      }
    }
  }).then(() => added);
}

// ─── いつ送るか：投稿画面を閉じたとき・下書きを消したとき（まとめて） ─────────────

let composing = 0;
let pushTimer: ReturnType<typeof setTimeout> | null = null;
let watching = false;
/**
 * 閉じてから送るまで待つ時間。送信の取り消し（5 秒待ってから上げる）のあいだに送ると、上げたあとに消す分と合わせて
 * 署名の確認が 2 回ふえるので、それより長く待つ（上がった下書きは消えているので、送らずに済む）
 */
const PUSH_DELAY_MS = 8000;

function schedulePush(ms = PUSH_DELAY_MS) {
  if (!usePostOptions.getState().syncDrafts) return;
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    pushTimer = null;
    if (composing === 0) void pushDrafts().catch(() => {});
  }, ms);
}

/** 下書きが変わったら（消した・送った）、投稿画面を開いていなければ少し待ってから送る */
function ensureWatching() {
  if (watching) return;
  watching = true;
  useDrafts.subscribe((s, prev) => {
    if (s.drafts !== prev.drafts && composing === 0) schedulePush();
  });
}

/** 投稿画面で呼ぶ：開いているあいだは送らず、閉じたら変えた下書きをまとめて送る */
export function useDraftSyncWhileComposing() {
  useEffect(() => {
    ensureWatching();
    composing += 1;
    return () => {
      composing -= 1;
      // 閉じたときの下書きの保存を待ってから送る
      schedulePush();
    };
  }, []);
}

/** 下書きの一覧に出す、ほかの端末の下書きを読んでいるようす */
const usePullState = create<{ loading: boolean; added: number }>()(() => ({ loading: false, added: 0 }));

/** 下書きの一覧で呼ぶ：開いたときに、ほかの端末の下書きを読む（オフのときは何もしない） */
export function useDraftPull(): { loading: boolean; added: number } {
  const on = usePostOptions((s) => s.syncDrafts);
  const owner = useAccount((s) => s.pubkey);
  useEffect(() => {
    if (!on || !owner) return;
    ensureWatching();
    usePullState.setState({ loading: true, added: 0 });
    void pullDrafts()
      .catch(() => 0)
      .then((added) => usePullState.setState({ loading: false, added }));
  }, [on, owner]);
  return usePullState();
}
