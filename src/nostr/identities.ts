// 本人の確かめ（NIP-39）：ほかのサービスのアカウント（GitHub・Mastodon・X など）とのつながりを kind 10011 の i タグに書く。
// i タグは ["i", "<platform>:<identity>", "<proof>"]。確かめられるのは、証明を外から読めるものだけ：
//   ・GitHub：proof は gist の id。gist の持ち主が identity で、本文に NIP-39 の文（proofText）が書いてあれば ✓
//   ・Mastodon：identity は "<host>/@<name>"、proof は投稿の id。その投稿の書き手が identity で、本文に NIP-39 の文があれば ✓
//     （npub が書いてあるだけでは通さない。「この人をフォローして npub1…」のような投稿で、他人の ✓ を取れた）
//     Mastodon のサーバーは他人が選ぶので、家の中のアドレスには行かず、リンクのプレビューがオンのときだけ自動で確かめる
//     （プロフィールを開いただけで、見た人の IP が相手の決めたサーバーにわかるため）
// X・Telegram などは外から確かめる方法がないので、本人の申告として出す（✓ を付けない）。
// 通信できずに確かめられなかったもの（GitHub の API の回数の上限など）も申告として出す。確かめて合わなかったものだけ出さない
import { NDKEvent, nip19, type NDKKind } from "@nostr-dev-kit/ndk";
import { useEffect, useMemo, useState } from "react";

import { cleanName } from "@/lib/format";
import { isPublicHttpsUrl } from "@/lib/ogp";
import { usePrefs } from "@/lib/prefs";
import { fetchNoRedirect, timeoutSignal } from "@/lib/safeFetch";
import { safeEncode } from "@/lib/urlParts";
import { fetchLatestOwn } from "./actions";
import { useFetchEvent } from "./eventCache";
import { ndk } from "./ndk";
import { signAndPublishReplaceable } from "./signers";
import { t } from "@/i18n";

export const IDENTITY_KIND = 10011;

export type Identity = { platform: string; identity: string; proof: string };
/** unverifiable：確かめようがない（X など）か、通信できずに確かめられなかった。failed：確かめて合わなかった */
export type IdentityCheck = "checking" | "ok" | "failed" | "unverifiable";

const PLATFORM = /^[a-z0-9._\-/]{1,32}$/;
const MAX_IDENTITIES = 8;

/** i タグを読む（形の壊れたもの・長すぎるものは捨てる） */
export function parseIdentities(tags: string[][]): Identity[] {
  const out: Identity[] = [];
  for (const t of tags) {
    if (t[0] !== "i" || typeof t[1] !== "string" || typeof t[2] !== "string") continue;
    const at = t[1].indexOf(":");
    if (at <= 0) continue;
    const platform = t[1].slice(0, at).toLowerCase();
    const identity = t[1].slice(at + 1).trim();
    if (!PLATFORM.test(platform) || !identity || identity.length > 100 || t[2].length > 200) continue;
    if (out.some((x) => x.platform === platform && x.identity.toLowerCase() === identity.toLowerCase())) continue;
    out.push({ platform, identity, proof: t[2].trim() });
    if (out.length >= MAX_IDENTITIES) break;
  }
  return out;
}

/** その人のつながり（kind 10011、署名を確かめたもの）。読み込み中は null */
export function useIdentities(pubkey: string): Identity[] | null {
  const event = useFetchEvent({ kinds: [IDENTITY_KIND as NDKKind], authors: [pubkey] });
  // 同じイベントなら同じ配列を返す（確かめの effect が描くたびに走らないように）
  return useMemo(() => (event === undefined ? null : event && event.pubkey === pubkey ? parseIdentities(event.tags) : []), [event, pubkey]);
}

/** 表示の名前と、開く URL（他人が書いた文字なので、見えない文字・向きを変える記号を取る） */
export function identityLabel(i: Identity): { name: string; service: string; url?: string } {
  const label = rawLabel(i);
  return { ...label, name: cleanName(label.name), service: cleanName(label.service) };
}

function rawLabel(i: Identity): { name: string; service: string; url?: string } {
  switch (i.platform) {
    case "github": {
      const id = safeEncode(i.identity);
      return { name: i.identity, service: "GitHub", url: id ? `https://github.com/${id}` : undefined };
    }
    case "twitter":
    case "x": {
      const id = safeEncode(i.identity.replace(/^@/, ""));
      return { name: `@${i.identity.replace(/^@/, "")}`, service: "X", url: id ? `https://x.com/${id}` : undefined };
    }
    case "mastodon": {
      const m = mastodonParts(i.identity);
      return m ? { name: `@${m[2]}@${m[1]}`, service: "Mastodon", url: `https://${m[1]}/@${m[2]}` } : { name: i.identity, service: "Mastodon" };
    }
    case "telegram":
      return { name: i.identity, service: "Telegram" };
    default:
      return { name: i.identity, service: i.platform };
  }
}

/** Mastodon の identity（"<host>/@<name>"）。家の中のアドレス・IP そのものは読まない */
function mastodonParts(identity: string): RegExpExecArray | null {
  const m = /^([a-z0-9.-]{1,253}\.[a-z]{2,63})\/@([A-Za-z0-9_]{1,64})$/i.exec(identity);
  return m && isPublicHttpsUrl(`https://${m[1]}/`) ? m : null;
}

/** 証明の本文に、この人の NIP-39 の文（proofText）があるか。HTML のタグと空白の違いは無視する */
function hasProof(text: string, pubkey: string): boolean {
  const plain = text
    .slice(0, MAX_BYTES)
    .replace(/<[^<>]{0,1000}>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ");
  return plain.includes(proofText(pubkey));
}

const GIST_ID = /^[0-9a-f]{20,40}$/i;
const STATUS_ID = /^[0-9]{1,30}$/;
const MAX_BYTES = 256 * 1024;

async function readJson(url: string): Promise<unknown> {
  const res = await fetchNoRedirect(url, { signal: timeoutSignal(8000), headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`${res.status}`);
  // 大きな返事は読まない（Content-Length でわかるとき。わからないときも読み終えてから捨てる）
  if (Number(res.headers.get("content-length") ?? 0) > MAX_BYTES) throw new Error("too large");
  const text = await res.text();
  if (text.length > MAX_BYTES) throw new Error("too large");
  return JSON.parse(text) as unknown;
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

async function checkGithub(i: Identity, pubkey: string): Promise<boolean> {
  if (!GIST_ID.test(i.proof) || !/^[A-Za-z0-9-]{1,39}$/.test(i.identity)) return false;
  const gist = obj(await readJson(`https://api.github.com/gists/${i.proof}`));
  if (String(obj(gist.owner).login ?? "").toLowerCase() !== i.identity.toLowerCase()) return false;
  return Object.values(obj(gist.files)).some((f) => typeof obj(f).content === "string" && hasProof(obj(f).content as string, pubkey));
}

async function checkMastodon(i: Identity, pubkey: string): Promise<boolean> {
  const m = mastodonParts(i.identity);
  if (!m || !STATUS_ID.test(i.proof)) return false;
  const status = obj(await readJson(`https://${m[1]}/api/v1/statuses/${i.proof}`));
  const acct = String(obj(status.account).acct ?? "").toLowerCase();
  if (acct !== m[2].toLowerCase() && acct !== `${m[2]}@${m[1]}`.toLowerCase()) return false;
  return typeof status.content === "string" && hasProof(status.content, pubkey);
}

/** つながりを確かめる（GitHub・Mastodon だけ）。true：本人、false：合わない、null：確かめられない（通信できない・ほかのサービス） */
export function verifyIdentity(i: Identity, pubkey: string): Promise<boolean | null> {
  if (i.platform === "github") return checkGithub(i, pubkey).catch(() => null);
  if (i.platform === "mastodon") return checkMastodon(i, pubkey).catch(() => null);
  return Promise.resolve(null);
}

const checks = new Map<string, Promise<boolean | null>>();

/** つながりを確かめる。同じものは 1 回だけ取りに行く（失敗は 10 分で忘れる） */
export function useIdentityCheck(i: Identity, pubkey: string): IdentityCheck {
  const linkPreviews = usePrefs((s) => s.linkPreviews);
  const verifiable = i.platform === "github" || (i.platform === "mastodon" && linkPreviews);
  const key = `${pubkey}|${i.platform}|${i.identity}|${i.proof}`;
  const [state, setState] = useState<{ key: string; result: IdentityCheck }>({ key: "", result: "checking" });
  useEffect(() => {
    if (!verifiable) return;
    let alive = true;
    let run = checks.get(key);
    if (!run) {
      run = verifyIdentity(i, pubkey);
      checks.set(key, run);
      void run.then((ok) => {
        if (!ok) setTimeout(() => checks.delete(key), 10 * 60_000);
      });
    }
    void run.then((ok) => {
      const result: IdentityCheck = ok === true ? "ok" : ok === false ? "failed" : "unverifiable";
      if (alive) setState((s) => (s.key === key && s.result === result ? s : { key, result }));
    });
    return () => {
      alive = false;
    };
  }, [key, verifiable, i, pubkey]);
  if (!verifiable) return "unverifiable";
  return state.key === key ? state.result : "checking";
}

/** 証明の文面（NIP-39 のとおり） */
export const proofText = (pubkey: string) => `Verifying that I control the following Nostr public key: ${nip19.npubEncode(pubkey)}`;

/** gist の URL か id から id を取り出す */
export function gistIdFrom(input: string): string | null {
  const s = input.trim();
  if (GIST_ID.test(s)) return s.toLowerCase();
  const m = /gist\.github\.com\/(?:[A-Za-z0-9-]+\/)?([0-9a-f]{20,40})/i.exec(s);
  return m ? m[1].toLowerCase() : null;
}

/**
 * 自分のつながりを書き換えて公開する。platform のものを置き換え（identity が空なら外す）、ほかのタグは残す。
 * 土台は、リレーから取り直して署名を確かめたいちばん新しいもの
 */
export async function saveIdentity(me: string, platform: string, identity: string, proof: string): Promise<void> {
  const { event: current, answered } = await fetchLatestOwn(IDENTITY_KIND, me);
  if (!current && !answered) throw new Error(t("いまのつながりの一覧を読めませんでした。少し待ってからもう一度お試しください"));
  const tags = (current?.tags ?? []).filter((t) => !(t[0] === "i" && typeof t[1] === "string" && t[1].toLowerCase().startsWith(`${platform}:`)));
  if (identity) tags.push(["i", `${platform}:${identity}`, proof]);
  const next = new NDKEvent(ndk, { kind: IDENTITY_KIND, content: current?.content ?? "", tags, pubkey: me });
  await signAndPublishReplaceable(next, (current?.created_at ?? 0) + 1);
}
