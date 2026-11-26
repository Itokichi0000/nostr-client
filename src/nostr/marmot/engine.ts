// Marmot（MLS を Nostr の上で使う、端から端まで暗号化したグループチャット）の本体。
// プロトコルと暗号は marmot-ts（MIT。White Noise の実装 MDK と相互に確かめてあるもの）に任せ、ここではアプリとつなぐだけ：
//   ・ライブラリは、使う人だけが使うときに読み込む（await import。Web 版では別のファイルになる）
//   ・通信は network.ts（NDK）、署名は signer.ts（いまの署名方式）、保存は kvStore（Web は IndexedDB、iPhone・Android は SQLite）
//   ・招待（Welcome）は DM の受信（dm/store.ts）が封筒を開けて inbox.ts に置いたものを読む
// いまの NIP-17 のグループ DM とは別のしくみ（相手も Marmot に対応したアプリを使っている必要がある）
import type { GroupRumorHistory, MarmotClient, MarmotGroup as LibGroup, MarmotGroupSnapshot } from "@internet-privacy/marmot-ts";
import type { NostrEvent } from "applesauce-core/helpers/event";
import { getEventHash } from "nostr-tools/pure";

import { feedback } from "@/lib/feedback";
import { cleanName } from "@/lib/format";
import { writeRelayUrls } from "../dm/store";
import { isMuted } from "../mute";
import { isFollowing } from "../myFollows";
import { relaysFor } from "../relayUse";
import { AccountChangedError } from "../signers";
import { knownWriteRelays } from "../userRelays";
import { forgetMarmotFlags, isMarmotOn, marmotSlot, setMarmotOn } from "./flags";
import { createGate, type Gate } from "./gate";
import { onWelcomeStored, welcomeStore, type WelcomeRumor } from "./inbox";
import { forgetMarmotStores, openMarmotStores } from "./kvStore";
import { marmotNetwork, resetKeyPackageSend, takeKeyPackageSend } from "./network";
import { marmotSigner } from "./signer";
import { blobLike, MAX_MARMOT_MEDIA_BYTES, marmotBlobTransport, marmotImageTransport, marmotMediaEndpoints } from "./transfer";
import { forgetGroupMeta, forgetMarmotMeta, loadMarmotMeta, noteLast, resetMarmotState, useMarmot, type MarmotGroup, type MarmotInvite } from "./state";
import { t } from "@/i18n";

type Lib = typeof import("@internet-privacy/marmot-ts");
type Client = MarmotClient<GroupRumorHistory>;
type Group = LibGroup<GroupRumorHistory>;
export type MarmotRumor = { id: string; pubkey: string; created_at: number; kind: number; tags: string[][]; content: string };

/** 鍵パッケージ（ほかの人が自分を招待するのに使う） */
const KEY_PACKAGE_KIND = 30443;
/** チャットのひとこと（Marmot の中で使う kind。White Noise と同じ） */
export const CHAT_KIND = 9;
/** リアクション（NIP-25 と同じ形を、グループの中で送る。White Noise と同じ） */
export const REACTION_KIND = 7;
/** 取り消し（NIP-09 と同じ形。自分のリアクション・ひとことを消す） */
export const DELETE_KIND = 5;
/** 履歴から読む kind */
export const HISTORY_KINDS = [CHAT_KIND, REACTION_KIND, DELETE_KIND];
/** グループを作るときのリレーの数・鍵パッケージを出すリレーの数 */
const MAX_GROUP_RELAYS = 4;
const MAX_KEY_PACKAGE_RELAYS = 5;
/** 相手の鍵パッケージを探しにいくリレーの数 */
const MAX_LOOKUP_RELAYS = 8;
/** Marmot を使っているかを一度に調べる、フォローの人の数 */
const MAX_SUGGEST_AUTHORS = 500;
/** 「いま届いた」とみなす新しさ（秒） */
const FRESH_SEC = 90;
/** 1 つのグループの人数の上限（招待するときに見る） */
export const MAX_MARMOT_MEMBERS = 50;

type Running = { owner: string; lib: Lib; client: Client; gate: Gate; sync: { unsubscribe(): void }; off: (() => void)[] };

let running: Running | null = null;
let starting: { owner: string; done: Promise<void> } | null = null;
/** 止めた・替えたあとに終わった仕事を捨てるための番号 */
let generation = 0;

const HEX64 = /^[0-9a-f]{64}$/;
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const bytesToHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

function need(): Running {
  if (!running) throw new Error(t("グループチャットは、まだ読み込み中です。少し待ってからお試しください"));
  return running;
}

function toView(s: MarmotGroupSnapshot): MarmotGroup {
  const data = s.groupData;
  return {
    id: s.id,
    // 名前・説明は参加者が書いたもの（見えない文字・向きを変える記号を取る）
    name: cleanName(data?.name ?? "").slice(0, 80) || t("名前のないグループ"),
    description: cleanName(data?.description ?? "").slice(0, 300),
    members: s.members.filter((p) => HEX64.test(p)),
    admins: (data?.adminPubkeys ?? []).filter((p) => HEX64.test(p)),
    relays: [...(data?.relays ?? [])],
    status: s.status,
    supported: s.profileSupport.kind === "supported",
    undelivered: s.pendingWelcomes.map((o) => o.recipient.pubkey),
    media: !!data?.encryptedMedia,
    retention: Math.max(0, Math.min(Number(data?.messageRetention ?? 0n), 10 * 365 * 86400)),
    image: imageOf(data?.imageSource),
    disbandable: !!data?.protocolLifecycle,
    tag: data?.nostrGroupId && data.nostrGroupId.length === 32 ? bytesToHex(data.nostrGroupId) : null,
  };
}

type ImageSource = NonNullable<MarmotGroupSnapshot["groupData"]>["imageSource"] | undefined;
function imageOf(src: ImageSource): MarmotGroup["image"] {
  if (!src || src.kind === "none") return { kind: "none" };
  if (src.kind === "url") return /^https:\/\/[^\s]{1,2000}$/.test(src.url) ? { kind: "url", url: src.url } : { kind: "none" };
  return { kind: "blossom", key: String(src.snapshotIdentity).replace(/[^0-9a-zA-Z_-]/g, "").slice(0, 64) || "image" };
}

function publishGroups(snapshots: readonly MarmotGroupSnapshot[], owner: string) {
  if (useMarmot.getState().owner !== owner) return;
  const groups: Record<string, MarmotGroup> = {};
  for (const s of snapshots) groups[s.id] = toView(s);
  useMarmot.setState({ groups });
}

/** 一覧の「最後のひとこと」に出す文（写真だけのひとことは「写真」） */
function lineText(rumor: Pick<MarmotRumor, "content" | "tags">): string {
  const text = rumor.content.trim();
  if (text) return text;
  const media = rumor.tags.filter((t) => t[0] === "imeta");
  if (media.length === 0) return text;
  return media.some((t) => t.some((v) => v.startsWith("m video/"))) ? t("🎬 動画") : t("📷 写真");
}

/** 届いたひとことを、一覧の「最後のひとこと」に写す */
function attach(r: Pick<Running, "lib" | "owner">, group: Group, seen: WeakSet<object>) {
  if (seen.has(group)) return;
  seen.add(group);
  group.on("applicationMessage", (data: Uint8Array) => {
    try {
      const rumor = r.lib.deserializeApplicationData(data) as MarmotRumor;
      if (rumor.kind !== CHAT_KIND || isMuted(rumor.pubkey)) return;
      // 消えるメッセージの期限を過ぎたものは、一覧に出さない
      const keep = useMarmot.getState().groups[group.idStr]?.retention ?? 0;
      if (keep > 0 && Date.now() / 1000 - rumor.created_at > keep) return;
      // 先の時刻で、一覧のいちばん上に居座らせない
      const at = Math.min(rumor.created_at, Math.floor(Date.now() / 1000) + 900);
      const unread = noteLast(group.idStr, { text: lineText(rumor), at, sender: rumor.pubkey }, true);
      // いま届いたもの（開いたときにまとめて読んだ、前の分ではない）なら、DM と同じ音と手ごたえで知らせる
      if (unread && Date.now() / 1000 - rumor.created_at < FRESH_SEC) feedback.alert();
    } catch {
      // 読めない中身は、一覧に出さないだけ
    }
  });
}

/** グループが落ち着く（届いた commit を処理し終える）のを、上限まで待つ */
async function settled(r: Running, groupId: string, ms = 10_000) {
  const group = await r.client.groups.get(groupId);
  const end = Date.now() + ms;
  while (group.convergenceStatus !== "Settled" && Date.now() < end) await new Promise((ok) => setTimeout(ok, 150));
}

/**
 * そのグループへ送る・グループを変える仕事を、関所を通して行う（届いたものの処理と重ねない・同じグループでは 1 つずつ）。
 * グループの仕事は、必ずここを通す（client.groups.send・commit・invite・leave、group.selfUpdate を直に呼ばない）。
 * 中から、同じグループの outbound をもう一度呼ばない（自分の番を待ち続けて止まる）
 */
async function outbound<T>(r: Running, groupId: string, fn: (group: Group) => Promise<T>): Promise<T> {
  const group = await r.client.groups.get(groupId);
  const tag = group.snapshot.groupData?.nostrGroupId;
  return tag ? r.gate.outbound(bytesToHex(tag), () => fn(group)) : fn(group);
}

/** このアカウントで Marmot を使うことにしていれば、読み込んで動かす（何度呼んでもよい） */
export function startMarmot(owner: string): Promise<void> {
  if (!isMarmotOn(owner)) return Promise.resolve();
  if (running?.owner === owner) return Promise.resolve();
  if (starting?.owner === owner) return starting.done;
  stopMarmot();
  const gen = ++generation;
  useMarmot.setState({ owner, phase: "starting", error: null, groups: {}, invites: [], keyPackage: "unknown", keyPackageError: null, viewing: null, ...loadMarmotMeta(owner) });
  const done = (async () => {
    try {
      // 準備（iPhone・Android では足りないものを足す）も、使う人だけが使うときに読み込む
      const runtime = await (await import("./runtime")).prepareMarmotRuntime();
      // 読み込み口は lib.ts の 1 つだけ（分けると、Web 版で MLS の実装が、みんなが起動のときに読むファイルに入る）
      const { lib, KeyValueRumorHistoryBackend } = await import("./lib");
      if (gen !== generation) return;
      const stores = openMarmotStores(owner);
      // 送る・変える仕事と、届いたものの処理を、グループごとに重ねないための関所（gate.ts）
      const gate = createGate();
      const client: Client = new lib.MarmotClient({
        signer: marmotSigner(owner),
        network: marmotNetwork(gate),
        groupStateStore: stores.store("groups"),
        keyPackageStore: stores.store("keyPackages"),
        inviteStore: stores.store("invites"),
        ingestStateStore: stores.store("ingest"),
        rewindStore: stores.store("rewind"),
        removedMarkerStore: stores.store("removed"),
        lifecycleStore: stores.store("lifecycle"),
        // 読めたひとことは、グループごとの置き場に残す（MLS は読んだあとの鍵を捨てるので、残さないと二度と読めない）
        historyFactory: lib.GroupRumorHistory.makeFactory((groupId) => new KeyValueRumorHistoryBackend(stores.store(`history:${bytesToHex(groupId)}`))),
        clientId: marmotSlot(owner),
        ...runtime,
      });
      const seen = new WeakSet<object>();
      const me = { lib, owner };
      const onGroup = (group: Group) => attach(me, group, seen);
      const onChanged = (snapshots: readonly MarmotGroupSnapshot[]) => publishGroups(snapshots, owner);
      const onGone = (groupId: Uint8Array) => forgetGroupMeta(bytesToHex(groupId));
      client.groups.on("loaded", onGroup);
      client.groups.on("created", onGroup);
      client.groups.on("joined", onGroup);
      client.groups.on("imported", onGroup);
      client.groups.on("changed", onChanged);
      client.groups.on("destroyed", onGone);
      // ライブラリが、届いたイベントの処理を終えた（関所の「処理中」を外す）
      const onResult = (_groupId: Uint8Array, result: { event?: { id?: string }; envelope?: { id?: string } }) => gate.settled((result.event ?? result.envelope)?.id ?? "");
      const onDropped = (_groupId: Uint8Array, event: { id: string }) => gate.settled(event.id);
      client.groups.on("ingestResult", onResult as never);
      client.groups.on("unreadable", onDropped);
      client.groups.on("rejected", onDropped);
      const off = [
        () => client.groups.off("ingestResult", onResult as never),
        () => client.groups.off("unreadable", onDropped),
        () => client.groups.off("rejected", onDropped),
        () => gate.clear(),
        () => client.groups.off("loaded", onGroup),
        () => client.groups.off("created", onGroup),
        () => client.groups.off("joined", onGroup),
        () => client.groups.off("imported", onGroup),
        () => client.groups.off("changed", onChanged),
        () => client.groups.off("destroyed", onGone),
      ];
      for (const group of await client.groups.loadAll()) onGroup(group);
      if (gen !== generation) {
        for (const fn of off) fn();
        return;
      }
      // グループのリレーにつないで、たまっていた分を読み、続きを聞く
      const sync = client.groups.connectAll();
      running = { owner, lib, client, gate, sync, off };
      publishGroups(client.groups.snapshot, owner);
      useMarmot.setState({ phase: "ready" });
      onWelcomeStored((o) => {
        if (o === owner) void refreshInvites();
      });
      void refreshInvites();
      void ensureKeyPackage();
      // 消えるメッセージ：期限を過ぎたものを、開いたとき・1 分ごとに消す
      void sweepAllMarmotRetention();
      const sweeper = setInterval(() => void sweepAllMarmotRetention(), 60_000);
      off.push(() => clearInterval(sweeper));
    } catch (e) {
      if (gen === generation) useMarmot.setState({ phase: "error", error: errorText(e) });
    } finally {
      if (starting?.owner === owner && gen === generation) starting = null;
    }
  })();
  starting = { owner, done };
  return done;
}

/** 止める（アカウントを替えた・ログアウトした）。端末のデータは消さない */
export function stopMarmot() {
  generation += 1;
  starting = null;
  onWelcomeStored(null);
  keyPackageCache.clear();
  if (keyPackageRetry) clearTimeout(keyPackageRetry);
  keyPackageRetry = null;
  keyPackageTries = 0;
  const r = running;
  running = null;
  if (r) {
    try {
      r.sync.unsubscribe();
      for (const fn of r.off) fn();
      // タイマー・送る途中の仕事を片づける（保存してあるものは残る）
      for (const group of r.client.groups.loaded) void r.client.groups.unload(group.id).catch(() => {});
    } catch {
      // 片づけの失敗で、アカウントの切り替えを止めない
    }
  }
  resetMarmotState();
}

/** Marmot を使いはじめる：鍵パッケージを作ってリレーに出す（これで、ほかの人が自分を招待できるようになる） */
export async function enableMarmot(owner: string): Promise<void> {
  setMarmotOn(owner, true);
  await startMarmot(owner);
  const { phase, error } = useMarmot.getState();
  if (phase === "error") {
    setMarmotOn(owner, false);
    throw new Error(error ?? t("グループチャットを始められませんでした"));
  }
}

/**
 * Marmot をやめる：リレーに出した鍵パッケージを取り消し、この端末のグループ・履歴を全部消す。
 * グループからは抜けない（ほかの人には、返事をしない参加者として残る）ので、抜けたいグループは先に抜けておく
 */
export async function disableMarmot(owner: string): Promise<void> {
  const r = running;
  if (r?.owner === owner) {
    try {
      const packages = await r.client.keyPackages.list();
      if (packages.length > 0) await r.client.keyPackages.purge(packages.map((p) => p.keyPackageRef));
    } catch {
      // 取り消せなくても（読み取り専用・通信できない）、端末からは消す
    }
  }
  await forgetMarmot(owner);
}

/** そのアカウントの Marmot のデータを、この端末から全部消す（ログアウト・アカウントを消すとき） */
export async function forgetMarmot(owner: string): Promise<void> {
  if (running?.owner === owner || starting?.owner === owner || useMarmot.getState().owner === owner) stopMarmot();
  forgetMarmotFlags(owner);
  forgetMarmotMeta(owner);
  await forgetMarmotStores(owner);
}

/** 自分の鍵パッケージを出すリレー：自分の書き込みリレー（NIP-65）。ほかの人はそこへ探しにくる */
function myKeyPackageRelays(owner: string): string[] {
  const write = knownWriteRelays(owner);
  return (write.length > 0 ? write : relaysFor("general")).slice(0, MAX_KEY_PACKAGE_RELAYS);
}

/** 出せなかったとき、自動でもう一度試すまでの間（3 回まで。それより先は、画面の「もう一度出す」かアプリに戻ったとき） */
const KEY_PACKAGE_RETRY_MS = [20_000, 90_000, 300_000];
let keyPackageRetry: ReturnType<typeof setTimeout> | null = null;
let keyPackageTries = 0;
let keyPackageBusy: Promise<boolean> | null = null;

/** 自分の鍵パッケージ（その d の）がリレーに出ているか。どのリレーにも聞けなければ null */
async function keyPackageOnRelays(r: Running, identifier: string | undefined, relays: string[]): Promise<boolean | null> {
  if (!identifier) return null;
  try {
    const found = await requestSome(r, relays, { kinds: [30443], authors: [r.owner], "#d": [identifier], limit: 1 });
    return found.length > 0;
  } catch {
    return null;
  }
}

/**
 * まだ使われていない鍵パッケージが 1 つ、リレーに出ているようにする。出せたら true。
 * 出せなかったわけは state の keyPackageError に入れて、画面に出す（前は黙って「失敗」だけを出していた）
 */
export function ensureKeyPackage(): Promise<boolean> {
  keyPackageBusy ??= publishKeyPackage().finally(() => {
    keyPackageBusy = null;
  });
  return keyPackageBusy;
}

async function publishKeyPackage(): Promise<boolean> {
  const r = running;
  if (!r) return false;
  if (keyPackageRetry) clearTimeout(keyPackageRetry);
  keyPackageRetry = null;
  useMarmot.setState({ keyPackage: "publishing" });
  try {
    const relays = myKeyPackageRelays(r.owner);
    if (relays.length === 0) throw new Error(t("鍵パッケージを出すリレーがありません"));
    resetKeyPackageSend();
    const pkg = await r.client.keyPackages.ensurePublished({ relays });
    const sent = takeKeyPackageSend();
    if (sent && !sent.ok) throw new RelayRefused(sent.reason);
    if (!sent && (await keyPackageOnRelays(r, pkg.identifier, relays)) === false) {
      // 前に作ったものを使い回したが、リレーに残っていない（前に出せなかった・リレーが消した）：同じ d で出し直す
      resetKeyPackageSend();
      await r.client.keyPackages.rotate(pkg.keyPackageRef, { relays });
      const again = takeKeyPackageSend();
      if (again && !again.ok) throw new RelayRefused(again.reason);
    }
    if (running === r) useMarmot.setState({ keyPackage: "published", keyPackageError: null });
    keyPackageTries = 0;
    return true;
  } catch (e) {
    if (running !== r) return false;
    useMarmot.setState({ keyPackage: "failed", keyPackageError: keyPackageReason(e) });
    const wait = KEY_PACKAGE_RETRY_MS[keyPackageTries++];
    if (wait) keyPackageRetry = setTimeout(() => void ensureKeyPackage(), wait);
    return false;
  }
}

/** どのリレーにも受け取ってもらえなかった（署名はできている） */
class RelayRefused extends Error {
  constructor(reason?: string) {
    super(t("リレーに受け取ってもらえませんでした（{reason}）", { reason: reason ?? "" }));
  }
}

/** 出せなかったわけを、読める文にする */
function keyPackageReason(e: unknown): string {
  if (e instanceof RelayRefused) return e.message;
  if (e instanceof AccountChangedError) return t("使っているアカウントが切り替わりました");
  const text = errorText(e);
  if (/timeout|timed out|時間/i.test(text)) return t("署名の返事がありませんでした。署名アプリ（Clave など）が開いているか確かめてください（{reason}）", { reason: text });
  if (/reject|denied|declin|refus|断/i.test(text)) return t("署名を断られました。署名アプリで、この種類（kind 450・30443）の署名を許してください（{reason}）", { reason: text });
  return text;
}

/** アプリに戻ったときなど：出せていなければ、もう一度試す */
export function retryKeyPackageIfFailed() {
  if (running && useMarmot.getState().keyPackage === "failed") void ensureKeyPackage();
}

/** 見つかってから、ほかのリレーの新しい版を待つ間 */
const FOUND_GRACE_MS = 700;
/** 調べた鍵パッケージを使い回す間（選ぶ画面で調べたものを、作る・招待するときにそのまま使う） */
const KEY_PACKAGE_CACHE_MS = 60_000;

/**
 * いくつかのリレーに同時に聞く。どこかで見つかったら、少しだけほかのリレーを待って返す（返事の遅いリレーを最後まで待たない）。
 * どこにもなければ、全部の返事を待って空を返す。全部のリレーに聞けなかったら失敗
 */
function requestSome(r: Running, relays: string[], filter: Record<string, unknown>): Promise<NostrEvent[]> {
  return new Promise((resolve, reject) => {
    const found = new Map<string, NostrEvent>();
    let answered = 0;
    let settled = 0;
    let grace: ReturnType<typeof setTimeout> | null = null;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      if (grace) clearTimeout(grace);
      if (answered === 0) reject(new Error(t("リレーに聞けませんでした。通信を確かめて、もう一度お試しください")));
      else resolve([...found.values()]);
    };
    if (relays.length === 0) return finish();
    for (const url of relays) {
      r.client.network
        .request([url], filter as never)
        .then((events) => {
          answered += 1;
          for (const e of events) found.set(`${e.id}:${e.sig}`, e);
          if (found.size > 0 && !grace) grace = setTimeout(finish, FOUND_GRACE_MS);
        })
        .catch(() => undefined)
        .finally(() => {
          settled += 1;
          if (settled === relays.length) finish();
        });
    }
  });
}

/** その人の鍵パッケージが出ているはずのリレー（その人の書き込みリレーと、ふだんのリレー） */
async function keyPackageRelaysOf(pubkey: string): Promise<string[]> {
  const theirs = await writeRelayUrls(pubkey).catch(() => [] as string[]);
  return [...new Set([...theirs, ...relaysFor("general")])].slice(0, MAX_LOOKUP_RELAYS);
}

const keyPackageCache = new Map<string, { at: number; events: NostrEvent[] }>();

/**
 * その人の鍵パッケージ（新しいものから）。なければ空（＝その人は、Marmot に対応したアプリを使っていない）。
 * 署名・中身の確かめは、招待するときに marmot-ts が行う
 */
async function keyPackagesOf(r: Running, pubkey: string): Promise<NostrEvent[]> {
  const cached = keyPackageCache.get(pubkey);
  if (cached && Date.now() - cached.at < KEY_PACKAGE_CACHE_MS && cached.events.length > 0) return cached.events;
  const relays = await keyPackageRelaysOf(pubkey);
  const found = await requestSome(r, relays, { kinds: [KEY_PACKAGE_KIND], authors: [pubkey], limit: 10 });
  const events = found.filter((e) => e.kind === KEY_PACKAGE_KIND && e.pubkey === pubkey).sort((a, b) => b.created_at - a.created_at);
  if (keyPackageCache.size > 200) keyPackageCache.clear();
  keyPackageCache.set(pubkey, { at: Date.now(), events });
  return events;
}

/** その人を Marmot のグループに招待できるか（鍵パッケージを出しているか） */
export async function canInvite(pubkey: string): Promise<boolean> {
  return (await keyPackagesOf(need(), pubkey)).length > 0;
}

export class NoKeyPackageError extends Error {
  constructor(public pubkeys: string[]) {
    super(t("Marmot に対応したアプリを使っていない人がいます（鍵パッケージが見つかりません）"));
  }
}

/** グループを作るときのリレー：ふだん使っているリレーから */
function newGroupRelays(): string[] {
  return relaysFor("general").slice(0, MAX_GROUP_RELAYS);
}

/**
 * フォローしている人のうち、Marmot を使っている人（鍵パッケージを出している人）。新しく出した人から。
 * 見つけた鍵パッケージは覚えておく（そのあと選んだときに、聞き直さずに「招待できます」と出せる）。
 * 署名・中身の確かめは、招待するときに marmot-ts が行う（ここで見つけただけの人は、招待できないこともある）
 */
export async function marmotUsersAmong(pubkeys: string[]): Promise<string[]> {
  const r = need();
  const authors = [...new Set(pubkeys)].filter((p) => p !== r.owner && /^[0-9a-f]{64}$/.test(p)).slice(0, MAX_SUGGEST_AUTHORS);
  if (authors.length === 0) return [];
  const wanted = new Set(authors);
  const relays = relaysFor("general").slice(0, MAX_LOOKUP_RELAYS);
  // いくつもの人を一度に聞くので、見つかってすぐ返さず、全部のリレーの返事（か時間切れ）を待つ
  const settled = await Promise.allSettled(relays.map((url) => r.client.network.request([url], { kinds: [KEY_PACKAGE_KIND], authors, limit: 500 } as never)));
  if (!settled.some((x) => x.status === "fulfilled")) throw new Error(t("リレーに聞けませんでした。通信を確かめて、もう一度お試しください"));
  const byAuthor = new Map<string, Map<string, NostrEvent>>();
  for (const x of settled) {
    if (x.status !== "fulfilled") continue;
    for (const e of x.value) {
      if (e.kind !== KEY_PACKAGE_KIND || !wanted.has(e.pubkey)) continue;
      const list = byAuthor.get(e.pubkey) ?? new Map<string, NostrEvent>();
      list.set(`${e.id}:${e.sig}`, e);
      byAuthor.set(e.pubkey, list);
    }
  }
  const newest: [string, number][] = [];
  for (const [pubkey, list] of byAuthor) {
    const events = [...list.values()].sort((a, b) => b.created_at - a.created_at).slice(0, 10);
    if (keyPackageCache.size > 200) keyPackageCache.clear();
    keyPackageCache.set(pubkey, { at: Date.now(), events });
    newest.push([pubkey, events[0].created_at]);
  }
  return newest.sort((a, b) => b[1] - a[1]).map(([p]) => p);
}

/** グループを作るときの段階（画面に出す） */
export type CreateStep = { kind: "checking" } | { kind: "creating" } | { kind: "inviting"; done: number; total: number };

/** 作ったグループと、招待できなかった人（とわけ） */
export type CreatedGroup = { id: string; notInvited: { pubkey: string; reason: string }[] };

/**
 * グループを作り、選んだ人を招待する。招待（Welcome）が届かなかった人は、グループの undelivered に残る。
 * まず全員を 1 度に入れて作る（marmot-ts の founding。commit を出さずに済む）。だれかの鍵パッケージがこのグループに
 * 合わない（古い・暗号の方式が違う・期限切れなど）と全体が失敗するので、そのときは自分だけで作ってから、
 * 1 人ずつグループに合う鍵パッケージで招待する。招待できなかった人は notInvited で返す（グループは作れている）
 */
export async function createMarmotGroup(name: string, description: string, members: string[], onStep?: (step: CreateStep) => void): Promise<CreatedGroup> {
  const r = need();
  const relays = newGroupRelays();
  if (relays.length === 0) throw new Error(t("グループに使うリレーがありません。設定でリレーを確かめてください"));
  const invitees = [...new Set(members)].filter((p) => p !== r.owner);
  if (invitees.length + 1 > MAX_MARMOT_MEMBERS) throw new Error(t("1 つのグループは {n} 人までです", { n: MAX_MARMOT_MEMBERS }));
  onStep?.({ kind: "checking" });
  const packages = await Promise.all(invitees.map(async (p) => (await keyPackagesOf(r, p))[0]));
  const missing = invitees.filter((_, i) => !packages[i]);
  if (missing.length > 0) throw new NoKeyPackageError(missing);
  onStep?.({ kind: "creating" });
  if (invitees.length > 0) {
    try {
      const group = await r.client.groups.create(name.trim(), { description: description.trim(), relays, invitees: packages as NostrEvent[] });
      for (const p of invitees) keyPackageCache.delete(p);
      return { id: group.idStr, notInvited: [] };
    } catch (e) {
      // 合わない鍵パッケージがあった。下で 1 人ずつ招待し直す
      console.warn("[marmot] 全員を入れて作れませんでした。1 人ずつ招待します", e instanceof Error ? e.message : e);
    }
  }
  const group = await r.client.groups.create(name.trim(), { description: description.trim(), relays });
  const id = group.idStr;
  const notInvited: CreatedGroup["notInvited"] = [];
  for (let i = 0; i < invitees.length; i++) {
    onStep?.({ kind: "inviting", done: i, total: invitees.length });
    try {
      await inviteToMarmotGroup(id, invitees[i]);
    } catch (e) {
      notInvited.push({ pubkey: invitees[i], reason: e instanceof Error ? e.message : String(e) });
    }
  }
  return { id, notInvited };
}

/** いまのグループに人を招待する */
export async function inviteToMarmotGroup(groupId: string, pubkey: string): Promise<void> {
  const r = need();
  const group = await r.client.groups.get(groupId);
  if (group.snapshot.members.includes(pubkey)) throw new Error(t("もう参加しています"));
  if (group.snapshot.members.length + 1 > MAX_MARMOT_MEMBERS) throw new Error(t("1 つのグループは {n} 人までです", { n: MAX_MARMOT_MEMBERS }));
  const packages = await keyPackagesOf(r, pubkey);
  if (packages.length === 0) throw new NoKeyPackageError([pubkey]);
  // このグループに足せるもの（暗号スイート・対応している機能が合うもの）のうち、いちばん新しいもの
  // 読めない形のもの（壊れた・ほかのアプリの古い形）は、確かめる途中で投げることがあるので、合わないものとして飛ばす
  const usable = packages.find((e) => {
    try {
      return group.evaluateKeyPackage(e).eligible;
    } catch {
      return false;
    }
  });
  if (!usable) throw new Error(t("この人のアプリは、このグループの決まりに対応していません"));
  // 招待に使った鍵パッケージは、次に使い回さない（相手が取り替える）
  keyPackageCache.delete(pubkey);
  await outbound(r, groupId, () => r.client.groups.invite(groupId, usable));
}

/** 届かなかった招待を、もう一度送る */
export async function retryMarmotWelcome(groupId: string, pubkey: string): Promise<boolean> {
  const group = await need().client.groups.get(groupId);
  return (await group.retryWelcome(pubkey)).kind === "succeeded";
}

/** ひとことを送る。replyTo は、返信する相手のひとことの id */
export async function sendMarmotMessage(groupId: string, text: string, replyTo?: string): Promise<void> {
  const r = need();
  const rumor = r.lib.createChatRumor({ pubkey: r.owner, content: text, ...(replyTo ? { tags: [["e", replyTo]] } : {}) });
  await outbound(r, groupId, () => r.client.groups.send(groupId, r.lib.createApplicationMessageIntent(rumor)));
  noteLast(groupId, { text, at: rumor.created_at, sender: r.owner }, false);
}

// ── リアクション・取り消し ──

/** グループの中で送る、署名しないイベント（rumor）を作る */
function makeRumor(owner: string, kind: number, content: string, tags: string[][]): MarmotRumor {
  const rumor: MarmotRumor = { id: "", pubkey: owner, created_at: Math.floor(Date.now() / 1000), kind, tags, content };
  rumor.id = getEventHash(rumor as never);
  return rumor;
}

async function sendRumor(r: Running, groupId: string, rumor: MarmotRumor) {
  await outbound(r, groupId, () => r.client.groups.send(groupId, r.lib.createApplicationMessageIntent(rumor as never)));
}

/** ひとことにリアクションを付ける（絵文字 1 つ） */
export async function reactMarmot(groupId: string, target: Pick<MarmotRumor, "id" | "pubkey" | "kind">, emoji: string): Promise<void> {
  const r = need();
  const content = emoji.trim().slice(0, 32) || "+";
  await sendRumor(r, groupId, makeRumor(r.owner, REACTION_KIND, content, [["e", target.id], ["p", target.pubkey], ["k", String(target.kind)]]));
}

/**
 * 自分のリアクション・ひとことを取り消す（kind 5）。消せるのは自分が書いたものだけ（読む側も、書いた本人の取り消しだけを効かせる）。
 * kind：取り消すものの kind
 */
export async function retractMarmot(groupId: string, targetId: string, kind: number): Promise<void> {
  const r = need();
  await sendRumor(r, groupId, makeRumor(r.owner, DELETE_KIND, "", [["e", targetId], ["k", String(kind)]]));
}

// ── 写真・動画（暗号化メディア v2）──

export class MediaNotEnabledError extends Error {
  constructor() {
    super(t("このグループでは、まだ写真・動画を送れません。管理者が「メンバーと設定」で使えるようにすると送れます"));
  }
}

/** このグループで写真・動画を使えるようにする（管理者だけ）。だれかのアプリが対応していなくても、ひとことは今までどおり読める */
export async function enableMarmotMedia(groupId: string): Promise<void> {
  const r = need();
  const endpoints = marmotMediaEndpoints();
  if (endpoints.length === 0) throw new Error(t("写真を置くサーバーがありません。設定で画像のサーバーを確かめてください"));
  await outbound(r, groupId, async (group) => {
    if (group.snapshot.groupData?.encryptedMedia) return;
    const policy = r.lib.encryptedMediaBlossomDefaultV2(endpoints);
    // required を false にする（対応していないアプリの人も、グループにいられる）
    const proposals = await r.lib.Proposals.proposeSetEncryptedMediaPolicy(policy, false)(group.session.proposalContext());
    await r.client.groups.commit(groupId, { extraProposals: proposals });
  });
}

export type MarmotOutgoingFile = { bytes: Uint8Array; mime: string; width?: number; height?: number };
export type MarmotSentMedia = { ciphertextSha256: string; mediaType: string };

/**
 * 写真・動画を送る（暗号化して置いてから、1 つのひとことにまとめて送る）。caption：ひとこと。
 * 写真を使えないグループで管理者なら、先に使えるようにする。返すのは、置いたものの暗号文のハッシュ（自分の画面に、選んだ写真をそのまま出すため）
 */
export async function sendMarmotMedia(groupId: string, files: MarmotOutgoingFile[], caption: string, replyTo?: string): Promise<MarmotSentMedia[]> {
  const r = need();
  if (files.length === 0) return [];
  for (const f of files) if (f.bytes.length > MAX_MARMOT_MEDIA_BYTES) throw new Error(t("大きすぎて送れません（{max} まで）", { max: "50MB" }));
  const first = await r.client.groups.get(groupId);
  if (!first.snapshot.groupData?.encryptedMedia) {
    if (!(first.snapshot.groupData?.adminPubkeys ?? []).includes(r.owner)) throw new MediaNotEnabledError();
    await enableMarmotMedia(groupId);
  }
  const stamp = Date.now().toString(36);
  const sent = await outbound(r, groupId, async (group) => {
    const prepared = await r.lib.prepareMediaMessage(
      group,
      files.map((f, i) => {
        const ext = f.mime.split("/")[1]?.replace("jpeg", "jpg").replace(/[^a-z0-9]/g, "").slice(0, 5) || "bin";
        return {
          blob: blobLike(f.bytes, f.mime),
          metadata: { filename: `noroshi-${stamp}-${i + 1}.${ext}`, type: f.mime, ...(f.width && f.height ? { dim: `${Math.round(f.width)}x${Math.round(f.height)}` } : {}) },
        };
      }),
      { transport: marmotBlobTransport(), caption: caption.trim(), tags: replyTo ? [["e", replyTo]] : [], maxBytes: MAX_MARMOT_MEDIA_BYTES + 64, timeoutMs: 180_000 },
    );
    await r.client.groups.send(groupId, prepared.intent);
    return { rumor: prepared.rumor as unknown as MarmotRumor, attachments: prepared.attachments };
  });
  noteLast(groupId, { text: lineText(sent.rumor), at: sent.rumor.created_at, sender: r.owner }, false);
  return sent.attachments.map((a) => ({ ciphertextSha256: a.ciphertextSha256, mediaType: a.mediaType }));
}

export type MarmotAttachment = { ciphertextSha256: string; mediaType: string; filename: string; dim?: string; raw: unknown };

/** ひとことのタグから、写真・動画の添付を読む（形の確かめは marmot-ts。読めないものは捨てる） */
export function marmotAttachments(tags: string[][]): MarmotAttachment[] {
  const r = running;
  if (!r || !tags.some((t) => t[0] === "imeta")) return [];
  try {
    return r.lib.getMediaAttachments(tags).slice(0, 10).map((a) => ({ ciphertextSha256: a.ciphertextSha256, mediaType: a.mediaType, filename: a.filename, dim: a.dim, raw: a }));
  } catch {
    return [];
  }
}

/** 添付を取ってきて復号する（そのひとことが届いたときのエポックの鍵で開く） */
export async function loadMarmotAttachment(groupId: string, rumorId: string, attachment: MarmotAttachment, maxBytes = MAX_MARMOT_MEDIA_BYTES): Promise<Uint8Array> {
  const r = need();
  const group = await r.client.groups.get(groupId);
  const source = await group.session.mediaSourceForRumor(rumorId).catch(() => undefined);
  const stored = await r.lib.downloadMediaAttachment(group, attachment.raw as never, source as string, { transport: marmotBlobTransport(), maxBytes: maxBytes + 64, timeoutMs: 120_000 });
  return stored.data;
}

// ── グループのアイコン ──

const imageProfile = () => ({ endpoints: marmotMediaEndpoints(), transport: marmotImageTransport, maxDownloadBytes: 4 * 1024 * 1024, maxUploadBytes: 4 * 1024 * 1024, deadlineMs: 60_000 });

/** グループのアイコン（暗号化して置いたもの）を読んで復号する。ないとき・読めないときは null */
export async function loadMarmotImage(groupId: string): Promise<{ bytes: Uint8Array; mime: string } | null> {
  const r = need();
  const group = await r.client.groups.get(groupId);
  const result = await group.image.read(imageProfile());
  return result.kind === "available" ? { bytes: result.bytes, mime: result.mediaType } : null;
}

/** グループのアイコンを替える（管理者だけ。暗号化して置く）。bytes が null なら外す */
export async function setMarmotImage(groupId: string, image: { bytes: Uint8Array; mime: string } | null): Promise<void> {
  const r = need();
  // アイコンの仕事は marmot-ts が自分の順番待ちで行う（outbound の中で呼ぶと、届いたものの処理と重ならない）
  const result = await outbound(r, groupId, () => (image ? r.client.groups.replaceGroupImage(groupId, image.bytes, image.mime, imageProfile()) : r.client.groups.clearGroupImage(groupId)));
  if (result.kind !== "published") throw new Error(t("アイコンを替えられませんでした（{reason}）", { reason: result.reason }));
}

// ── 消えるメッセージ・解散 ──

/** 消えるメッセージの時間を決める（管理者だけ。秒。0 で消さない） */
export async function setMarmotRetention(groupId: string, seconds: number): Promise<void> {
  const r = need();
  await outbound(r, groupId, async (group) => {
    const proposals = await r.lib.Proposals.proposeUpdateMetadata({ messageRetention: BigInt(Math.max(0, Math.floor(seconds))) })(group.session.proposalContext());
    await r.client.groups.commit(groupId, { extraProposals: proposals });
  });
}

/** 期限を過ぎたひとこと・リアクションを、この端末の履歴から消す（消えるメッセージ） */
export async function sweepMarmotRetention(groupId: string): Promise<number> {
  const r = running;
  const keep = useMarmot.getState().groups[groupId]?.retention ?? 0;
  if (!r || keep <= 0) return 0;
  const group = await r.client.groups.get(groupId);
  const until = Math.floor(Date.now() / 1000) - keep;
  const old = (await group.history.queryRumors({ kinds: HISTORY_KINDS, until, limit: 500 })) as MarmotRumor[];
  for (const rumor of old) await group.history.removeMessage(rumor.id).catch(() => {});
  return old.length;
}

/** 全部のグループの、期限を過ぎたひとことを消す（開いたとき・1 分ごと） */
export async function sweepAllMarmotRetention(): Promise<void> {
  for (const g of Object.values(useMarmot.getState().groups)) if (g.retention > 0) await sweepMarmotRetention(g.id).catch(() => 0);
}

/**
 * グループを解散する（管理者だけ。取り消せない）。古い形のグループは、先に解散できる形にしてから。
 * 解散したグループは、だれも書けなくなる（履歴は、それぞれの端末に残る）
 */
export async function disbandMarmotGroup(groupId: string): Promise<void> {
  const r = need();
  // ほかの仕事（名前・アイコン・届いたひとこと）の直後に送ると、相手の端末がまだ追いついていないことがある。落ち着くのを少し待つ
  await settled(r, groupId);
  const enabled = await outbound(r, groupId, (group) => group.enableDisbanding());
  if (enabled.kind === "rejected") throw new Error(enabled.reason === "notAdmin" ? t("解散できるのは管理者だけです") : t("このグループは解散できる形にできませんでした（{reason}）", { reason: enabled.error }));
  if (enabled.kind === "publishFailed") throw new Error(t("リレーに届きませんでした（{reason}）", { reason: enabled.error }));
  await settled(r, groupId);
  const result = await outbound(r, groupId, (group) => group.disband());
  if (result.kind === "failed") throw new Error(t("解散できませんでした（{reason}）", { reason: String(result.reason) }));
  if (result.kind === "rejected") throw new Error(t("解散できませんでした（{reason}）", { reason: result.error }));
  if (result.kind === "publishFailed") throw new Error(t("リレーに届きませんでした（{reason}）", { reason: result.error }));
}

/** グループの名前・説明を変える（管理者だけ） */
export async function renameMarmotGroup(groupId: string, name: string, description: string): Promise<void> {
  const r = need();
  await outbound(r, groupId, async (group) => {
    const proposals = await r.lib.Proposals.proposeUpdateMetadata({ name: name.trim(), description: description.trim() })(group.session.proposalContext());
    await r.client.groups.commit(groupId, { extraProposals: proposals });
  });
}

/** 管理者を決め直す（管理者だけ） */
export async function setMarmotAdmins(groupId: string, admins: string[]): Promise<void> {
  const r = need();
  if (admins.length === 0) throw new Error(t("管理者は 1 人以上必要です"));
  await outbound(r, groupId, async (group) => {
    const proposals = await r.lib.Proposals.proposeUpdateMetadata({ adminPubkeys: admins })(group.session.proposalContext());
    await r.client.groups.commit(groupId, { extraProposals: proposals });
  });
}

/** 人を外す（管理者だけ）。外された人は、そのあとのひとことを読めなくなる */
export async function removeFromMarmotGroup(groupId: string, pubkey: string): Promise<void> {
  const r = need();
  await outbound(r, groupId, async (group) => {
    const proposals = await r.lib.Proposals.proposeRemoveUser(pubkey)(group.session.proposalContext());
    await r.client.groups.commit(groupId, { extraProposals: proposals });
  });
}

/**
 * グループから抜ける。自分ひとりなら、この端末から消すだけ。
 * 管理者は、ほかに管理者がいるときだけ抜けられる（管理者を降りてから抜ける）。いなければ、先にだれかを管理者にする
 */
export async function leaveMarmotGroup(groupId: string): Promise<void> {
  const r = need();
  const group = await r.client.groups.get(groupId);
  const { members, groupData, status } = group.snapshot;
  if (status !== "active" || members.length <= 1) {
    await r.client.groups.destroy(groupId);
    return;
  }
  const admins = groupData?.adminPubkeys ?? [];
  if (admins.includes(r.owner)) {
    const others = admins.filter((p) => p !== r.owner && members.includes(p));
    if (others.length === 0) throw new Error(t("抜ける前に、ほかの人を管理者にしてください（管理者のいないグループにはできません）"));
    await setMarmotAdmins(groupId, others);
  }
  // 管理者を降りる仕事（上）とは別の番で行う（outbound の中から outbound を呼ばない）
  await outbound(r, groupId, () => r.client.groups.leave(groupId));
  // 抜けたあとは読めないので、この端末からも消す
  await r.client.groups.destroy(groupId).catch(() => {});
}

/** この端末からグループを消す（外された・解散した・読めない形のグループ）。ほかの人には何も伝えない */
export async function deleteMarmotGroupLocally(groupId: string): Promise<void> {
  await need().client.groups.destroy(groupId);
}

/** そのグループの履歴（読めたひとこと）。古いものから */
export async function loadMarmotHistory(groupId: string, limit = 400): Promise<MarmotRumor[]> {
  const group = await need().client.groups.get(groupId);
  const rumors = (await group.history.queryRumors({ kinds: HISTORY_KINDS, limit })) as MarmotRumor[];
  return rumors.reverse();
}

/** 履歴の変化（増えた・取り消された・消えた）を聞く。返す関数で止める */
export async function watchMarmotHistory(
  groupId: string,
  on: { added(rumor: MarmotRumor): void; removed(id: string): void; cleared(): void },
): Promise<() => void> {
  const group = await need().client.groups.get(groupId);
  const added = (rumor: unknown) => {
    const r = rumor as MarmotRumor;
    if (HISTORY_KINDS.includes(r.kind)) on.added(r);
  };
  group.history.on("rumor", added);
  group.history.on("removed", on.removed);
  group.history.on("cleared", on.cleared);
  return () => {
    group.history.off("rumor", added);
    group.history.off("removed", on.removed);
    group.history.off("cleared", on.cleared);
  };
}

// ── 招待 ──

type InvitePreview = Pick<MarmotInvite, "name" | "description" | "relays" | "joinable">;
/** 中を読んだ招待（id ごと）。動いている Marmot ごとに持つ（アカウントを替えたら読み直す） */
const invitePreviews = new WeakMap<Running, Map<string, InvitePreview>>();

/** 招待の中身（グループの名前など）を読む。知らない人から届いたものは、本人が開くまで読まない */
async function readInvitePreview(r: Running, rumor: WelcomeRumor): Promise<InvitePreview> {
  let cache = invitePreviews.get(r);
  if (!cache) invitePreviews.set(r, (cache = new Map()));
  const hit = cache.get(rumor.id);
  if (hit) return hit;
  const [joinable, preview] = await Promise.all([r.client.canJoinInvite(rumor as never), r.client.previewWelcome(rumor as never)]);
  const out: InvitePreview = {
    name: cleanName(preview.group?.name ?? "").slice(0, 80) || t("名前のないグループ"),
    description: cleanName(preview.group?.description ?? "").slice(0, 300),
    relays: [...(preview.group?.relays ?? preview.relays ?? [])],
    joinable,
  };
  cache.set(rumor.id, out);
  return out;
}

/** 端末に置いてある招待を読み直して、画面に出す形にする。
 * フォローしていない人の招待は、ここでは中を読まない（知らない人が送った大きなデータを、何もしないうちに解かせない）。
 * 画面で開いたときに previewMarmotInvite で読む */
export async function refreshInvites(): Promise<void> {
  const r = running;
  if (!r) return;
  try {
    const store = welcomeStore(r.owner);
    const stored = (await Promise.all((await store.keys()).map((k) => store.getItem(k)))).filter((w) => !!w);
    const invites: MarmotInvite[] = [];
    for (const w of stored) {
      if (isMuted(w.rumor.pubkey)) continue;
      const rumor = w.rumor as WelcomeRumor;
      const base = { id: rumor.id, from: rumor.pubkey, at: w.receivedAt };
      const cached = invitePreviews.get(r)?.get(rumor.id);
      if (!cached && !isFollowing(rumor.pubkey)) {
        invites.push({ ...base, name: t("まだ開いていない招待"), description: "", relays: [], joinable: false, previewed: false });
        continue;
      }
      try {
        invites.push({ ...base, ...(cached ?? (await readInvitePreview(r, rumor))), previewed: true });
      } catch {
        // 読めない招待は出さない（ほかの招待は出す）
      }
    }
    invites.sort((a, b) => b.at - a.at);
    if (running === r) useMarmot.setState({ invites });
  } catch {
    // 読めなければ、いまの一覧のまま
  }
}

/** 知らない人からの招待を、画面で開いたときに読む（読めたら一覧を描き直す） */
export async function previewMarmotInvite(inviteId: string): Promise<void> {
  const r = running;
  if (!r) return;
  const stored = await welcomeStore(r.owner).getItem(inviteId);
  if (!stored || isMuted(stored.rumor.pubkey)) return;
  await readInvitePreview(r, stored.rumor as WelcomeRumor);
  if (running === r) await refreshInvites();
}

/** 招待を受けて参加する。参加したグループの id を返す */
export async function acceptMarmotInvite(inviteId: string): Promise<string> {
  const r = need();
  const store = welcomeStore(r.owner);
  const stored = await store.getItem(inviteId);
  if (!stored) throw new Error(t("この招待は、もうありません"));
  const { group } = await r.client.joinGroupFromWelcome({ welcomeRumor: stored.rumor as never });
  await store.removeItem(inviteId);
  void refreshInvites();
  // 参加したら、できるだけ早く自分の鍵を新しくし、使った鍵パッケージを取り替える（Marmot の決まり。前の鍵は消す）。
  // グループの続きは connectAll が読む。どちらも裏で行い、失敗しても参加は済んでいる
  void (async () => {
    try {
      await outbound(r, group.idStr, (g) => g.selfUpdate());
    } catch {}
    try {
      for (const kp of await r.client.keyPackages.list()) if (kp.used) await r.client.keyPackages.rotate(kp.keyPackageRef);
    } catch {}
    void ensureKeyPackage();
  })();
  return group.idStr;
}

/** 招待を断る（この端末から消すだけ。招待した人には、参加しないままの人として残る） */
export async function declineMarmotInvite(inviteId: string): Promise<void> {
  const r = need();
  await welcomeStore(r.owner).removeItem(inviteId);
  await refreshInvites();
}
