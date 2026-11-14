// NIP-51 の一覧（ミュート kind 10000・ブックマーク kind 10003 など）の「非公開の項目」。
// 非公開の項目は、タグの並びを JSON にして、自分あてに暗号化して content に入れる（だれにも見えない）。
// 暗号は NDK の署名者に任せる（書くのは NIP-44。古い NIP-04 の形「?iv=」も読む）。自前で暗号を作らない。
// リモート署名・ブラウザ拡張では開くたびに確認が出るので、同じ版（イベントの id）は 1 回だけ開き、開いた中身はこの端末に覚える
// （DM と同じく、復号した中身は端末の中にだけ置く。ログアウトで forgetPrivateTags）
import type { NDKEvent } from "@nostr-dev-kit/ndk";

import { kv } from "@/lib/kv";

import { ndk } from "./ndk";
import { withSignerTimeout } from "./signers";
import { t } from "@/i18n";

export type Tags = string[][];

/** 覚えておく版の数（アカウントごと。一覧の種類が 2〜3 あるので、少し多めに） */
const MAX_REMEMBERED = 12;
/** 他人の書いた JSON かもしれないので、大きさに上限を付けて読む */
const MAX_TAGS = 5000;
const MAX_FIELDS = 12;
const MAX_FIELD_LEN = 2000;

const storeKey = (owner: string) => `noroshi.privateTags.${owner}`;
const memory = new Map<string, Map<string, Tags>>();

/** 復号した文（JSON）をタグの並びとして読む。形の違うものは捨てる */
export function parseTags(json: string): Tags {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new Error(t("非公開の項目を読めませんでした（形が違います）"));
  }
  if (!Array.isArray(raw)) throw new Error(t("非公開の項目を読めませんでした（形が違います）"));
  const out: Tags = [];
  for (const t of raw.slice(0, MAX_TAGS)) {
    if (!Array.isArray(t) || t.length === 0 || t.length > MAX_FIELDS) continue;
    if (!t.every((x) => typeof x === "string" && x.length <= MAX_FIELD_LEN)) continue;
    out.push(t as string[]);
  }
  return out;
}

function load(owner: string): Map<string, Tags> {
  const hit = memory.get(owner);
  if (hit) return hit;
  const map = new Map<string, Tags>();
  try {
    const saved = JSON.parse(kv.getItem(storeKey(owner)) ?? "{}") as unknown;
    if (saved && typeof saved === "object")
      for (const [id, tags] of Object.entries(saved as Record<string, unknown>))
        if (/^[0-9a-f]{64}$/.test(id) && Array.isArray(tags)) map.set(id, parseTags(JSON.stringify(tags)));
  } catch {
    // 壊れた記録は捨てて、開き直す
  }
  memory.set(owner, map);
  return map;
}

function save(owner: string, map: Map<string, Tags>) {
  while (map.size > MAX_REMEMBERED) map.delete(map.keys().next().value!);
  kv.setItem(storeKey(owner), JSON.stringify(Object.fromEntries(map)));
}

/** 開いたことのある版なら、その中身。content が空なら []。まだ開いていなければ null */
export function knownPrivateTags(owner: string, event: NDKEvent): Tags | null {
  if (!event.content) return [];
  return load(owner).get(event.id) ?? null;
}

/** 自分で書いた版の中身を覚える（書いた直後に、自分の一覧をもう一度開かないように） */
export function rememberPrivateTags(owner: string, id: string, tags: Tags) {
  if (!id) return;
  const map = load(owner);
  map.delete(id);
  map.set(id, tags.map((t) => [...t]));
  save(owner, map);
}

/** ログアウト・アカウントを外すときに、覚えた中身を消す */
export function forgetPrivateTags(owner: string) {
  memory.delete(owner);
  kv.removeItem(storeKey(owner));
}

/** いまの署名者の公開鍵（まだ用意ができていない署名者は、NDK が投げるので null） */
export function signerPubkey(): string | null {
  try {
    return ndk.signer?.pubkey ?? null;
  } catch {
    return null;
  }
}

/** 開くには、その人の署名者が要る（読み取り専用・署名者がまだないとき） */
export class PrivateTagsLockedError extends Error {
  constructor() {
    super(t("非公開の項目は、署名方式でログインすると読めます"));
  }
}

/** 署名アプリに同時にいくつも頼まない（確認が重なって出ないように）。1 つずつ順に開く */
let queue: Promise<unknown> = Promise.resolve();
/** 同じ版を同時に 2 回開かない */
const opening = new Map<string, Promise<Tags>>();

/**
 * 一覧の非公開の項目を開く（覚えていればそれを使う）。署名者が owner でないときは PrivateTagsLockedError。
 * NIP-04 の形（「?iv=」を含む）なら NIP-04、ほかは NIP-44 で開く
 */
export function openPrivateTags(owner: string, event: NDKEvent): Promise<Tags> {
  const known = knownPrivateTags(owner, event);
  if (known) return Promise.resolve(known);
  const signer = ndk.signer;
  if (!signer || signerPubkey() !== owner || event.pubkey !== owner) return Promise.reject(new PrivateTagsLockedError());
  const running = opening.get(event.id);
  if (running) return running;
  const job = queue
    .catch(() => {})
    .then(async () => {
      const again = knownPrivateTags(owner, event);
      if (again) return again;
      const scheme = /\?iv=/.test(event.content) ? "nip04" : "nip44";
      const plain = await withSignerTimeout(signer.decrypt(ndk.getUser({ pubkey: owner }), event.content, scheme));
      const tags = plain.trim() ? parseTags(plain) : [];
      rememberPrivateTags(owner, event.id, tags);
      return tags;
    })
    .finally(() => opening.delete(event.id));
  opening.set(event.id, job);
  queue = job;
  return job;
}

/** 非公開の項目を、自分あてに暗号化する（NIP-44）。項目がなければ空の文字 */
export async function sealPrivateTags(owner: string, tags: Tags): Promise<string> {
  if (tags.length === 0) return "";
  const signer = ndk.signer;
  if (!signer || signerPubkey() !== owner) throw new PrivateTagsLockedError();
  const job = queue.catch(() => {}).then(() => withSignerTimeout(signer.encrypt(ndk.getUser({ pubkey: owner }), JSON.stringify(tags), "nip44")));
  queue = job;
  return job;
}

/** 署名者ができた・変わったときに読み直すもの（muteSync・lists が登録する。Services が呼ぶ） */
const retries = new Set<() => void>();
export function onPrivateTagsSigner(fn: () => void): () => void {
  retries.add(fn);
  return () => retries.delete(fn);
}

export function signerReadyForPrivateTags() {
  for (const fn of [...retries]) fn();
}
