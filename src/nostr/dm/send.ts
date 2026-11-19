// DM の送信：宛先ごとに封をして（NIP-17 / NIP-59）相手の DM 用リレーへ送る。写真・リアクション・予約送信もここ。
// 封をするのは、書き手（owner）といまの署名者が同じときだけ。署名アプリ・ブラウザ拡張には 1 つずつ頼む
import {
  NDKEvent,
  NDKKind,
  NDKNip07Signer,
  NDKNip46Signer,
  NDKRelaySet,
  giftWrap,
  type NDKSigner,
  type NostrEvent,
} from "@nostr-dev-kit/ndk";

import { seedDmMedia } from "@/lib/dmMedia";
import { usePrefs } from "@/lib/prefs";
import { uploadEncrypted } from "@/lib/upload";
import { ndk } from "../ndk";
import { publishFast, PublishError } from "../publishFast";
import { holdRelay, releaseRelay } from "../relayUse";
import { AccountChangedError, SignerTimeoutError, withSignerTimeout } from "../signers";
import { saveMessage } from "./db";
import type { DmFile, DmLocalMedia, DmMessage } from "./types";
import { isGroupKey, wrapForLater } from "./wrap";
import { readExtras } from "./extras";
import { dmFileTags } from "@/lib/nostrTags";
import { isEnglish, t } from "@/i18n";
import { addMessage, markRead, membersOf, noteGroup, patchMessage, removeMessage, useDmStore } from "./state";
import { InboxLookupError, inboxRelays, myInboxRelays, peerInbox } from "./inboxRelays";
import { addSendAuth, addWarmAuth, dropSendAuth, dropWarmAuth, reauthIfDeclined } from "./relayAuth";
import { forgetMark, markMine, readEmojis } from "./receive";

/** 会話を開いたとき：相手の DM 用リレーを先に調べておく（送るときに待たないように） */
/**
 * 会話を開いているあいだ、相手の DM 用リレーにつないでおく（送るときにつなぐ・認証するのを待たない）。
 * 鍵がこのアプリの中にあるとき（Mac に保存・アプリ内保存）は、認証（NIP-42）も先に済ませておく。
 * ブラウザ拡張・リモート署名は、開いただけで確認の画面が出ないよう、認証は送るときにする。返す関数で手放す
 */
export function prepareDm(conv: string): () => void {
  let done = false;
  const held: string[] = [];
  const preAuth = !!ndk.signer && !(ndk.signer instanceof NDKNip07Signer) && !(ndk.signer instanceof NDKNip46Signer);
  // 自分宛ての控えを送る先も、先に調べておく
  const owner = useDmStore.getState().owner;
  if (owner) void myInboxRelays(owner, false).catch(() => {});
  for (const peer of membersOf(conv)) {
    void inboxRelays(peer)
      .then((info) => {
        if (done) return;
        held.push(...info.urls);
        for (const url of info.urls) {
          if (preAuth) addWarmAuth(url);
          holdRelay(url, "dm-open");
        }
        if (preAuth) void reauthIfDeclined(info.urls);
      })
      .catch(() => {});
  }
  return () => {
    done = true;
    for (const url of held) {
      releaseRelay(url, "dm-open");
      if (!preAuth) continue;
      dropWarmAuth(url);
    }
  };
}

/** 1 つのリレーに届くまで待つ時間（認証が要るリレーは、署名を待つぶん長めに） */
const SEND_TIMEOUT_MS = 20_000;

/** NIP-17 は NIP-44 の暗号化が要る（古いブラウザ拡張には、NIP-44 のないものがある） */
async function assertNip44(signer: NDKSigner) {
  const schemes: string[] = await (signer.encryptionEnabled ? signer.encryptionEnabled("nip44" as never) : Promise.resolve([])).catch(() => []);
  if (!schemes.includes("nip44"))
    throw new Error(t("この署名方式は NIP-44 の暗号化に対応していないので、DM を送れません（ブラウザ拡張なら、新しい版や Alby・nos2x を使ってください）"));
}

/**
 * 封筒を、受け取る人の DM 用リレーへ送る。1 つ目が受け取ったら返り、残りは裏で送る。
 * 送り先のリレーは送り終わるまでつないでおき、認証を求められたら答える
 */
async function publishToInbox(wrap: NDKEvent, urls: string[], onDelivered?: (relays: string[]) => void): Promise<void> {
  const release = await holdSendRelays(urls);
  try {
    const { first, settled } = await publishFast(wrap, {
      // つなぐのは publishFast（リレーごとに connectNow）
      relaySet: NDKRelaySet.fromRelayUrls(urls, ndk, false),
      timeoutMs: SEND_TIMEOUT_MS,
      onDelivery: (d) => onDelivered?.(d.ok),
    });
    onDelivered?.([first]);
    // 残りのリレーに送り終わってから、つないでいたリレーを手放す
    void settled.finally(release);
  } catch (e) {
    release();
    if (e instanceof PublishError) throw new Error(explainFailure(urls, e.reasons));
    throw e;
  }
}

/** 自分宛ての控え（ほかの端末で読むため）を裏で送る。届かなくても相手には届いている */
function sendSelfCopy(wrap: NDKEvent, owner: string, myRelays: Promise<string[]>) {
  void myRelays
    .then(async (urls) => {
      const release = await holdSendRelays(urls);
      return publishFast(wrap, { relaySet: NDKRelaySet.fromRelayUrls(urls, ndk, false), timeoutMs: SEND_TIMEOUT_MS })
        .then((r) => r.settled)
        .finally(release);
    })
    .catch(() => undefined);
}

const reasonText = (e: unknown) =>
  e instanceof SignerTimeoutError
    ? t("署名アプリが返事をしませんでした")
    : e instanceof InboxLookupError
      ? t(LOOKUP_FAILED)
      : e instanceof Error
        ? e.message
        : String(e);

/**
 * 包んで送る（宛先それぞれと、ほかの端末で読むための自分宛て）。届かなかった宛先とわけを返す。
 * 宛先の DM 用リレーは先にまとめて調べ、調べられなかった人には送らない（別のリレーへ送って「送信済み」にしない）。
 * 署名アプリ・ブラウザ拡張に同時に 2 つ頼むと確認が重なって片方が止まることがあるので、包むのは 1 つずつ。
 * 包んだものからすぐ送り出し、自分宛ての控えは最後に包んで裏で送る
 */
async function deliver(
  rumor: NDKEvent,
  owner: string,
  recipients: string[],
  fresh: boolean,
  onDelivered?: (relays: string[]) => void,
  /** selfCopy：自分宛ての控えも送る（既定）。wrapTags：外の封筒に足すタグ */
  opts: { selfCopy?: boolean; wrapTags?: string[][] } = {},
): Promise<Map<string, string>> {
  const signer = ndk.signer;
  if (!signer) throw new Error(t("署名方式でログインすると使えます"));
  // 書き手（owner）といまの署名者が同じときだけ封をする（アカウントを切り替えたあとに、前のアカウントの DM を別の鍵で封をしない）
  if ((await withSignerTimeout(signer.user())).pubkey !== owner || (rumor.pubkey && rumor.pubkey !== owner)) throw new AccountChangedError();
  await assertNip44(signer);
  const failures = new Map<string, string>();
  const lookups = recipients.map((r) => peerInbox(r, fresh));
  // 自分宛ての控えを送る先は、相手宛てを送るのを待たせない（調べられなければ普段のリレーに送る）
  const myRelaysLater = myInboxRelays(owner, fresh);
  const sends: Promise<void>[] = [];
  const reached = new Set<string>();
  for (let i = 0; i < recipients.length; i++) {
    const to = recipients[i];
    let urls: string[];
    try {
      urls = (await lookups[i]).urls;
    } catch (e) {
      failures.set(to, reasonText(e));
      continue;
    }
    let wrap: NDKEvent;
    try {
      // NDK は渡したタグの配列にそのまま p を足すので、宛先ごとに写す
      const params = opts.wrapTags ? { wrapTags: opts.wrapTags.map((t) => [...t]) } : undefined;
      wrap = await withSignerTimeout(giftWrap(rumor, ndk.getUser({ pubkey: to }), signer, params));
    } catch (e) {
      // 署名アプリが返事をしないなら、残りの人も同じなので待たない
      for (const r of recipients.slice(i)) failures.set(r, reasonText(e));
      break;
    }
    markMine(owner, wrap.id);
    sends.push(
      publishToInbox(wrap, urls, (relays) => {
        for (const u of relays) reached.add(u);
        onDelivered?.([...reached]);
      }).catch((e) => {
        failures.set(to, reasonText(e));
      }),
    );
  }
  if (opts.selfCopy !== false && !recipients.includes(owner) && failures.size < recipients.length) {
    void withSignerTimeout(giftWrap(rumor, ndk.getUser({ pubkey: owner }), signer))
      .then((toSelf) => {
        markMine(owner, toSelf.id);
        sendSelfCopy(toSelf, owner, myRelaysLater);
      })
      .catch(() => undefined);
  }
  await Promise.all(sends);
  return failures;
}

/**
 * 送り先のリレーを、送り終わるまでつないでおき、認証を求められたら答える（相手の DM 用リレーは、送るのにも認証が要ることが多い）。
 * ふだんつないでいないリレーは NDK がすぐ切るので、つないでおく。返す関数で手放す
 */
async function holdSendRelays(urls: string[]): Promise<() => void> {
  for (const url of urls) addSendAuth(url);
  for (const url of urls) holdRelay(url, "dm-send");
  await reauthIfDeclined(urls);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    for (const url of urls) {
      releaseRelay(url, "dm-send");
      dropSendAuth(url);
    }
  };
}

/** 相手の DM 用リレーを調べられなかったときの文（送り直せるように、吹き出しに残す） */
const LOOKUP_FAILED = "相手の DM 用リレーを調べられませんでした。通信を確かめて、もう一度送ってください"; // i18n-ignore（出すときに t() を通す）

const hostOf = (url: string) => url.replace(/^wss?:\/\//, "").replace(/\/$/, "");

/** 届かなかったわけを、わかる言葉にする */
function explainFailure(targets: string[], reasons: Map<string, string>): string {
  const all = [...reasons.values()].join(" ").toLowerCase();
  const where = targets.slice(0, 3).map(hostOf).join(isEnglish() ? ", " : "、") + (targets.length > 3 ? t(" ほか {n} 個", { n: targets.length - 3 }) : "");
  if (all.includes("auth")) return t("相手の DM 用リレー（{where}）が認証を求めましたが、通りませんでした", { where });
  if (all.includes("blocked") || all.includes("restricted") || all.includes("pay"))
    return t("相手の DM 用リレー（{where}）に受け取りを断られました", { where });
  return t("相手の DM 用リレー（{where}）に届きませんでした。通信を確かめて、もう一度送ってください", { where });
}

/**
 * できあがった封筒（Marmot の招待など。封をするのは呼ぶ側）を、受け取る人の DM 用リレーへ送る。
 * DM と同じく、送り終わるまでリレーをつないでおき、認証を求められたら答える。受け取ったリレーを返す
 */
export async function publishWrapToInbox(wrap: NDKEvent, urls: string[]): Promise<string[]> {
  const reached = new Set<string>();
  await publishToInbox(wrap, urls, (relays) => {
    for (const u of relays) reached.add(u);
  });
  return [...reached];
}

/** 親しい友達だけのけむり（stories.ts の buildPrivateStory で作った rumor）を、1 人ずつ封をして送る。届かなかった人とわけを返す */
export async function sendPrivateStory(rumor: NDKEvent, recipients: string[]): Promise<Map<string, string>> {
  const owner = useDmStore.getState().owner;
  if (!owner || !ndk.signer) throw new Error(t("署名方式でログインすると使えます"));
  return deliver(rumor, owner, recipients, false);
}

/** 足あと（footprints.ts の leaveFootprint）・けむりの「見ました」（stories.ts の sendStoryView）の rumor を、相手にだけ封をして送る。自分宛ての控えは送らない */
export async function sendFootprint(rumor: NDKEvent, to: string, wrapTags: string[][]): Promise<boolean> {
  const owner = useDmStore.getState().owner;
  if (!owner || !ndk.signer || rumor.pubkey !== owner) return false;
  const failures = await deliver(rumor, owner, [to], false, undefined, { selfCopy: false, wrapTags });
  return failures.size === 0;
}

/** DM に添えるもの：返信先・暗号化した画像・送り直すときの宛先 */
export type DmExtra = {
  /** 返信先のメッセージ（rumor の id） */
  replyTo?: string;
  /** 暗号化した画像・ファイル（kind 15 で送る） */
  file?: DmFile;
  /** グループで、届かなかった人にだけ送り直すとき */
  only?: string[];
};

/** 送る中身（rumor）を作る。宛先全員の p タグ、グループの名前（subject）、返信先（e）、ファイルの情報を入れる */
function buildRumor(owner: string, conv: string, text: string, extraTags: string[][], extra: DmExtra, at: number): NDKEvent {
  const members = membersOf(conv);
  const tags: string[][] = members.map((p) => ["p", p]);
  const subject = isGroupKey(conv) ? useDmStore.getState().groups[conv]?.subject : undefined;
  if (subject) tags.push(["subject", subject]);
  if (extra.replyTo) tags.push(["e", extra.replyTo, "", "reply"]);
  const f = extra.file;
  if (f) tags.push(...dmFileTags(f));
  const rumor = new NDKEvent(ndk, {
    kind: f ? 15 : NDKKind.PrivateDirectMessage,
    content: f ? f.url : text,
    // カスタム絵文字（のろしスタンプなど）は NIP-30 の emoji タグを中に入れる
    tags: [...tags, ...extraTags],
    created_at: at,
  });
  rumor.pubkey = owner;
  rumor.id = rumor.getEventHash();
  return rumor;
}

/** 吹き出しに出す、自分のメッセージ */
function localMessage(rumor: NDKEvent, conv: string, owner: string, text: string, extra: DmExtra): DmMessage {
  const m: DmMessage = { id: rumor.id, peer: conv, sender: owner, createdAt: rumor.created_at!, content: text, proto: "nip17" };
  if (isGroupKey(conv)) {
    const g = useDmStore.getState().groups[conv];
    m.members = membersOf(conv);
    if (g?.subject) m.subject = g.subject;
  }
  if (extra.replyTo) m.replyTo = extra.replyTo;
  if (extra.file) {
    m.file = extra.file;
    m.content = extra.file.url;
  }
  const emojis = readEmojis(rumor.tags);
  if (emojis) m.emojis = emojis;
  const x = extra.file ? undefined : readExtras(rumor.tags);
  if (x) m.x = x;
  return m;
}

/**
 * NIP-17 で送る（1 対 1 もグループも）。押したらすぐ「送信中」の吹き出しを出し、届いたら「送信済み」に、
 * 届かなかったら「送れませんでした」にして残す（押すと送り直せる）。グループで一部の人に届かなかったときは、その人たちを覚えておく
 */
export async function sendDm(conv: string, text: string, extraTags: string[][] = [], fresh = false, extra: DmExtra = {}): Promise<void> {
  const owner = useDmStore.getState().owner;
  if (!owner || !ndk.signer) throw new Error(t("署名方式でログインすると使えます"));
  const mark = forgetMark(owner);
  /** 端末に保存してよいか（送っているあいだにログアウトしていない） */
  const keep = () => forgetMark(owner) === mark;
  const members = membersOf(conv);
  if (members.length === 0) throw new Error(t("宛先がわかりません"));
  const rumor = buildRumor(owner, conv, text, extraTags, extra, Math.floor(Date.now() / 1000));
  const id = rumor.id;
  const local = localMessage(rumor, conv, owner, text, extra);
  addMessage({ ...local, status: "sending", tags: extraTags });
  markRead(conv);

  const recipients = extra.only?.length ? extra.only : members;
  let failures: Map<string, string>;
  try {
    failures = await deliver(rumor, owner, recipients, fresh, (relays) => {
      if (relays.length > 0 && useDmStore.getState().owner === owner) patchMessage(conv, id, { relays });
    });
  } catch (e) {
    failures = new Map(recipients.map((r) => [r, reasonText(e)]));
  }
  if (useDmStore.getState().owner !== owner) {
    // アカウントを切り替えただけなら、そのアカウントの DM として残す（ログアウトしたなら残さない）
    if (failures.size < recipients.length && keep()) saveMessage(owner, local);
    if (failures.size > 0) throw new Error([...failures.values()][0]);
    return;
  }
  if (failures.size === recipients.length) {
    const message = [...failures.values()][0];
    patchMessage(conv, id, { status: "failed", error: message, failedTo: recipients.length > 1 ? recipients : undefined });
    throw new Error(message);
  }
  // 1 人にでも届いたら端末に保存する（届かなかった人には、吹き出しから送り直せる）
  if (keep()) saveMessage(owner, local);
  if (failures.size > 0) {
    const names = failures.size;
    patchMessage(conv, id, {
      status: "failed",
      error: t("{n} 人に届きませんでした：{reason}", { n: names, reason: [...failures.values()][0] ?? "" }),
      failedTo: [...failures.keys()],
    });
    throw new Error(t("{n} 人に届きませんでした", { n: names }));
  }
  patchMessage(conv, id, { status: undefined, error: undefined, tags: undefined, failedTo: undefined });
}

/** 届かなかったメッセージを送り直す（相手の DM 用リレーも調べ直す）。グループは届かなかった人にだけ */
export async function resendDm(conv: string, id: string): Promise<void> {
  const m = useDmStore.getState().byPeer[conv]?.find((x) => x.id === id);
  if (!m || m.status !== "failed") return;
  removeMessage(conv, id);
  // アップロードの前で止まった写真・動画は、選んだファイルから置き直す
  if (m.local && !m.file) return sendDmMedia(conv, m.local, m.replyTo);
  await sendDm(conv, m.file ? "" : m.content, m.tags ?? [], true, { replyTo: m.replyTo, file: m.file, only: m.failedTo });
}

/** 届かなかったメッセージを消す（端末には保存していないので、一覧から外すだけ） */
export function discardDm(conv: string, id: string) {
  const m = useDmStore.getState().byPeer[conv]?.find((x) => x.id === id);
  if (m?.status === "failed") removeMessage(conv, id);
}

let localSeq = 0;

/**
 * 写真・動画を NIP-17 のファイル（kind 15）として送る。選んだらすぐ写真の吹き出しを出し（この端末の中のファイルで）、
 * 「暗号化しています → アップロードしています → 送信中」と出す。暗号化・アップロードで止まったら、吹き出しに残して送り直せるようにする
 */
export async function sendDmMedia(conv: string, media: DmLocalMedia, replyTo?: string): Promise<void> {
  const owner = useDmStore.getState().owner;
  if (!owner || !ndk.signer) throw new Error(t("署名方式でログインすると使えます"));
  const showId = `local:${Date.now()}:${++localSeq}`;
  addMessage({ id: showId, peer: conv, sender: owner, createdAt: Math.floor(Date.now() / 1000), content: "", proto: "nip17", replyTo, local: media, status: "sending", stage: "encrypt" });
  markRead(conv);
  let file: DmFile;
  try {
    // 吹き出しが出てから重い処理を始める（iPhone の暗号化のあいだは、画面が止まることがある）
    await new Promise((r) => setTimeout(r, 30));
    file = await uploadEncrypted(media, usePrefs.getState().mediaServer, () => {
      if (useDmStore.getState().owner === owner) patchMessage(conv, showId, { stage: "upload" });
    });
  } catch (e) {
    const message = e instanceof SignerTimeoutError ? t("署名アプリが返事をしませんでした（アップロードの許可）") : e instanceof Error ? e.message : String(e);
    if (useDmStore.getState().owner === owner) patchMessage(conv, showId, { status: "failed", stage: undefined, error: message });
    throw new Error(message);
  }
  if (useDmStore.getState().owner !== owner) return;
  // 送った写真は、選んだファイルのまま出す（送ったあとに取りに行って復号し直さない）
  seedDmMedia(file, media.uri);
  removeMessage(conv, showId);
  await sendDm(conv, "", [], false, { file, replyTo });
}

/**
 * メッセージにリアクションを付ける（NIP-17 の中で kind 7 を送る。会話の全員に届く）。
 * 吹き出しにはすぐ出し、届かなかったら外す
 */
export async function reactDm(conv: string, target: DmMessage, emoji: string, emojiTag?: { shortcode: string; url: string }): Promise<void> {
  const owner = useDmStore.getState().owner;
  if (!owner || !ndk.signer) throw new Error(t("署名方式でログインすると使えます"));
  const tags: string[][] = membersOf(conv).map((p) => ["p", p]);
  tags.push(["e", target.id], ["k", target.file ? "15" : "14"]);
  if (emojiTag) tags.push(["emoji", emojiTag.shortcode, emojiTag.url]);
  const rumor = new NDKEvent(ndk, { kind: NDKKind.Reaction, content: emoji, tags, created_at: Math.floor(Date.now() / 1000) });
  rumor.pubkey = owner;
  rumor.id = rumor.getEventHash();
  const local: DmMessage = {
    id: rumor.id,
    peer: conv,
    sender: owner,
    createdAt: rumor.created_at!,
    content: emoji,
    proto: "nip17",
    react: { target: target.id, emoji, url: emojiTag?.url },
  };
  if (isGroupKey(conv)) local.members = membersOf(conv);
  addMessage(local);
  const mark = forgetMark(owner);
  const failures = await deliver(rumor, owner, membersOf(conv), false).catch((e) => new Map([[conv, reasonText(e)]]));
  if (failures.size >= membersOf(conv).length) {
    removeMessage(conv, local.id);
    throw new Error([...failures.values()][0] ?? t("送れませんでした"));
  }
  if (useDmStore.getState().owner === owner && forgetMark(owner) === mark) saveMessage(owner, local);
}

// ─── あとで送る DM（予約送信・タイムカプセル） ─────────────────

/** 予約しておく DM。封筒は作って署名まで済ませてある（送るときに署名アプリ・Touch ID を待たない） */
export type PreparedDm = { message: DmMessage; wraps: { to: string; event: NostrEvent }[] };

/** at（unix 秒）に送る DM を、いま包んでおく。中身の時刻は at になる。owner は予約するアカウント */
export async function prepareScheduledDm(owner: string, conv: string, text: string, at: number, extraTags: string[][] = [], extra: DmExtra = {}): Promise<PreparedDm> {
  const signer = ndk.signer;
  if (!useDmStore.getState().owner || !signer) throw new Error(t("署名方式でログインすると使えます"));
  // 予約するアカウントと、いまの署名者・読み込んでいる DM のアカウントが同じときだけ封をする（deliver と同じ。
  // 切り替えの途中に、前のアカウントの会話を別の鍵で封をして、予約の一覧には前のアカウントのものとして置かないように）
  if (useDmStore.getState().owner !== owner || (await withSignerTimeout(signer.user())).pubkey !== owner) throw new AccountChangedError();
  await assertNip44(signer);
  const members = membersOf(conv);
  if (members.length === 0) throw new Error(t("宛先がわかりません"));
  const rumor = buildRumor(owner, conv, text, extraTags, extra, at);
  const wraps: PreparedDm["wraps"] = [];
  for (const to of [...members, ...(members.includes(owner) ? [] : [owner])]) {
    wraps.push({ to, event: await withSignerTimeout(wrapForLater(rumor, to, signer, at)) });
  }
  return { message: localMessage(rumor, conv, owner, text, extra), wraps };
}

/** 予約した DM を送る。宛先の誰かに届いたら、自分の会話に入れる。だれにも届かなければ投げる */
export async function sendPreparedDm(owner: string, prepared: PreparedDm): Promise<void> {
  const { message, wraps } = prepared;
  const mark = forgetMark(owner);
  const failures: string[] = [];
  let reached = 0;
  const myRelays = myInboxRelays(owner, false);
  await Promise.all(
    wraps.map(async ({ to, event }) => {
      const wrap = new NDKEvent(ndk, event);
      markMine(owner, wrap.id);
      if (to === owner) {
        sendSelfCopy(wrap, owner, myRelays);
        return;
      }
      try {
        const { urls } = await peerInbox(to, false);
        await publishToInbox(wrap, urls);
        reached += 1;
      } catch (e) {
        failures.push(reasonText(e));
      }
    }),
  );
  if (reached === 0) throw new Error(failures[0] ?? t("送れませんでした"));
  // 送っているあいだにログアウトしたら、端末に書き戻さない（ログアウトで消した本文が残ってしまう）
  if (forgetMark(owner) !== mark) return;
  saveMessage(owner, message);
  if (message.members) noteGroup(owner, message.peer, message.members, message.subject, message.createdAt);
  if (useDmStore.getState().owner === owner) addMessage(message);
}
