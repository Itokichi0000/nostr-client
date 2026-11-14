// Marmot（MLS を Nostr の上で使う、端から端まで暗号化したグループチャット）の本体。
// プロトコルと暗号は marmot-ts（MIT。White Noise の実装 MDK と相互に確かめてあるもの）に任せ、ここではアプリとつなぐだけ：
//   ・ライブラリは、使う人だけが使うときに読み込む（await import。Web 版では別のファイルになる）
//   ・通信は network.ts（NDK）、署名は signer.ts（いまの署名方式）、保存は kvStore（Web は IndexedDB、iPhone・Android は SQLite）
//   ・招待（Welcome）は DM の受信（dm/store.ts）が封筒を開けて inbox.ts に置いたものを読む
// いまの NIP-17 のグループ DM とは別のしくみ（相手も Marmot に対応したアプリを使っている必要がある）
import type { GroupRumorHistory, MarmotClient, MarmotGroup as LibGroup, MarmotGroupSnapshot } from "@internet-privacy/marmot-ts";
import type { NostrEvent } from "applesauce-core/helpers/event";

import { feedback } from "@/lib/feedback";
import { cleanName } from "@/lib/format";
import { writeRelayUrls } from "../dm/store";
import { isMuted } from "../mute";
import { relaysFor } from "../relayUse";
import { knownWriteRelays } from "../userRelays";
import { forgetMarmotFlags, isMarmotOn, marmotSlot, setMarmotOn } from "./flags";
import { createGate, type Gate } from "./gate";
import { onWelcomeStored, welcomeStore, type WelcomeRumor } from "./inbox";
import { forgetMarmotStores, openMarmotStores } from "./kvStore";
import { marmotNetwork } from "./network";
import { marmotSigner } from "./signer";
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
/** グループを作るときのリレーの数・鍵パッケージを出すリレーの数 */
const MAX_GROUP_RELAYS = 4;
const MAX_KEY_PACKAGE_RELAYS = 5;
/** 相手の鍵パッケージを探しにいくリレーの数 */
const MAX_LOOKUP_RELAYS = 8;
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
  if (!running) throw new Error(t("Marmot のグループは、まだ読み込み中です。少し待ってからお試しください"));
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
  };
}

function publishGroups(snapshots: readonly MarmotGroupSnapshot[], owner: string) {
  if (useMarmot.getState().owner !== owner) return;
  const groups: Record<string, MarmotGroup> = {};
  for (const s of snapshots) groups[s.id] = toView(s);
  useMarmot.setState({ groups });
}

/** 届いたひとことを、一覧の「最後のひとこと」に写す */
function attach(r: Pick<Running, "lib" | "owner">, group: Group, seen: WeakSet<object>) {
  if (seen.has(group)) return;
  seen.add(group);
  group.on("applicationMessage", (data: Uint8Array) => {
    try {
      const rumor = r.lib.deserializeApplicationData(data) as MarmotRumor;
      if (rumor.kind !== CHAT_KIND || isMuted(rumor.pubkey)) return;
      // 先の時刻で、一覧のいちばん上に居座らせない
      const at = Math.min(rumor.created_at, Math.floor(Date.now() / 1000) + 900);
      const unread = noteLast(group.idStr, { text: rumor.content, at, sender: rumor.pubkey }, true);
      // いま届いたもの（開いたときにまとめて読んだ、前の分ではない）なら、DM と同じ音と手ごたえで知らせる
      if (unread && Date.now() / 1000 - rumor.created_at < FRESH_SEC) feedback.alert();
    } catch {
      // 読めない中身は、一覧に出さないだけ
    }
  });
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
  useMarmot.setState({ owner, phase: "starting", error: null, groups: {}, invites: [], keyPackage: "unknown", viewing: null, ...loadMarmotMeta(owner) });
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
    throw new Error(error ?? t("Marmot を始められませんでした"));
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

/** まだ使われていない鍵パッケージが 1 つ、リレーに出ているようにする */
export async function ensureKeyPackage(): Promise<void> {
  const r = running;
  if (!r) return;
  try {
    const relays = myKeyPackageRelays(r.owner);
    if (relays.length === 0) throw new Error(t("鍵パッケージを出すリレーがありません"));
    await r.client.keyPackages.ensurePublished({ relays });
    if (running === r) useMarmot.setState({ keyPackage: "published" });
  } catch {
    if (running === r) useMarmot.setState({ keyPackage: "failed" });
  }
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

/** グループを作り、選んだ人を招待する。招待（Welcome）が届かなかった人は、グループの undelivered に残る */
export async function createMarmotGroup(name: string, description: string, members: string[]): Promise<string> {
  const r = need();
  const relays = newGroupRelays();
  if (relays.length === 0) throw new Error(t("グループに使うリレーがありません。設定でリレーを確かめてください"));
  const invitees = [...new Set(members)].filter((p) => p !== r.owner);
  if (invitees.length + 1 > MAX_MARMOT_MEMBERS) throw new Error(t("1 つのグループは {n} 人までです", { n: MAX_MARMOT_MEMBERS }));
  const packages = await Promise.all(invitees.map(async (p) => (await keyPackagesOf(r, p))[0]));
  const missing = invitees.filter((_, i) => !packages[i]);
  if (missing.length > 0) throw new NoKeyPackageError(missing);
  for (const p of invitees) keyPackageCache.delete(p);
  const group = await r.client.groups.create(name.trim(), {
    description: description.trim(),
    relays,
    ...(packages.length > 0 ? { invitees: packages as NostrEvent[] } : {}),
  });
  return group.idStr;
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
  const usable = packages.find((e) => group.evaluateKeyPackage(e).eligible);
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
  const rumors = (await group.history.queryRumors({ kinds: [CHAT_KIND], limit })) as MarmotRumor[];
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
    if (r.kind === CHAT_KIND) on.added(r);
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

/** 端末に置いてある招待を読み直して、画面に出す形にする */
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
      const [joinable, preview] = await Promise.all([r.client.canJoinInvite(rumor as never), r.client.previewWelcome(rumor as never)]);
      invites.push({
        id: rumor.id,
        from: rumor.pubkey,
        at: w.receivedAt,
        name: cleanName(preview.group?.name ?? "").slice(0, 80) || t("名前のないグループ"),
        description: cleanName(preview.group?.description ?? "").slice(0, 300),
        relays: [...(preview.group?.relays ?? preview.relays ?? [])],
        joinable,
      });
    }
    invites.sort((a, b) => b.at - a.at);
    if (running === r) useMarmot.setState({ invites });
  } catch {
    // 読めなければ、いまの一覧のまま
  }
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
