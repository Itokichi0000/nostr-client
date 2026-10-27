// nsite（NIP-5A）：Nostr に置いた Web サイト。ファイルの中身は Blossom に置き、どのパスがどのファイル（sha256）かをイベントに書く。
//   - kind 15128：その人のいちばん上のサイト（1 人 1 つ）
//   - kind 35128：名前つきのサイト（d タグが名前。英小文字・数字・ハイフンで 1〜13 文字）
//   - kind 34128：以前の形。ファイル 1 つにつき 1 つのイベント（d がパス）。d="/index.html" があればサイトとして数える
// 見るときはゲートウェイ（NSITE_GATEWAY）を使う：いちばん上のサイトは <npub>.<gateway>、名前つきは <公開鍵の 36 進数 50 桁><名前>.<gateway>
import { nip19, NDKSubscriptionCacheUsage, type NDKEvent, type NDKFilter, type NDKKind } from "@nostr-dev-kit/ndk";
import { useEffect, useMemo, useState } from "react";
import { create } from "zustand";

import { usePrefs } from "@/lib/prefs";
import { ndk } from "./ndk";
import { holdRelay, releaseRelay } from "./relayUse";
import { verified } from "./sigQueue";

export const NSITE_ROOT = 15128 as NDKKind;
export const NSITE_NAMED = 35128 as NDKKind;
export const NSITE_LEGACY = 34128 as NDKKind;
/** サイトを開くゲートウェイ（NIP-5A の名前つきサイトと、以前の形の両方を開ける） */
export const NSITE_GATEWAY = "nsite.lol";
/** 「みんなのサイト」を探すときに足すリレー（サイトを置く人がよく使う大きなリレー） */
const NSITE_RELAYS = ["wss://relay.damus.io", "wss://nos.lol", "wss://relay.primal.net"];

export type Site = {
  /** root:<pubkey> か named:<pubkey>:<d> */
  key: string;
  pubkey: string;
  kind: number;
  d?: string;
  title?: string;
  description?: string;
  /** ファイルの数（以前の形ではわからないので 0） */
  files: number;
  paths: string[];
  updatedAt: number;
  url: string;
};

const NAMED_D = /^[a-z0-9-]{1,13}$/;

/** 32 バイトの公開鍵を、36 進数の小文字 50 桁にする（名前つきサイトのサブドメイン） */
export function pubkeyBase36(hex: string): string {
  return BigInt(`0x${hex}`).toString(36).padStart(50, "0");
}

export function siteUrl(pubkey: string, d?: string): string {
  const label = d ? `${pubkeyBase36(pubkey)}${d}` : nip19.npubEncode(pubkey);
  return `https://${label}.${NSITE_GATEWAY}/`;
}

const IMG = /\.(png|jpe?g|webp|gif|svg|avif|ico)$/i;
/** サイトのファイルの URL（パスの区切りごとに符号化する） */
function fileUrl(site: Pick<Site, "url">, path: string): string {
  return site.url + path.slice(1).split("/").map(encodeURIComponent).join("/");
}

/**
 * ファイルの一覧から、サイトのアイコンと表紙になりそうな画像を選ぶ（一覧で、どんなサイトか一目でわかるように）。
 * アイコン：favicon・apple-touch-icon・icon・logo。表紙：og・preview・screenshot・banner・hero・cover など
 */
export function siteArt(site: Pick<Site, "url" | "paths">): { icon?: string; cover?: string } {
  const imgs = site.paths.filter((p) => IMG.test(p) && p.length < 200);
  const depth = (p: string) => p.split("/").length;
  const pick = (re: RegExp) =>
    imgs
      .filter((p) => re.test(p.slice(p.lastIndexOf("/") + 1)))
      .sort((a, b) => depth(a) - depth(b) || a.length - b.length)[0];
  const icon =
    pick(/^apple-touch-icon/i) ??
    pick(/^(favicon|icon|logo)[^/]*\.(png|svg|webp)$/i) ??
    pick(/^(android-chrome|icon|logo)[-_]/i) ??
    pick(/^favicon/i);
  const cover = pick(/^(og|ogp|og-image|social|preview|screenshot|share|card|banner|hero|cover|thumbnail|header)[^/]*$/i) ?? anyPhoto(imgs);
  return { icon: icon ? fileUrl(site, icon) : undefined, cover: cover ? fileUrl(site, cover) : undefined };
}

/**
 * 表紙らしい名前の画像がないとき：写真らしい画像（jpg・png・webp・avif）のうち、浅いところにあるもの。
 * アイコン・ボタン・飾りのような名前のもの（icon・logo・favicon・sprite・arrow・btn など）は選ばない
 */
const NOT_COVER = /(icon|logo|favicon|sprite|arrow|btn|button|close|spinner|loading|avatar|emoji|badge|bullet|check|chevron|cursor|flag|pixel|spacer|1x1)/i;
function anyPhoto(imgs: string[]): string | undefined {
  const depth = (p: string) => p.split("/").length;
  return imgs
    .filter((p) => /\.(jpe?g|png|webp|avif)$/i.test(p) && !NOT_COVER.test(p.slice(p.lastIndexOf("/") + 1)))
    .sort((a, b) => depth(a) - depth(b) || Number(!/\.(jpe?g|webp|avif)$/i.test(a)) - Number(!/\.(jpe?g|webp|avif)$/i.test(b)) || a.length - b.length)[0];
}

/** サイトの中身の傾向（ページ・画像・スクリプトの数）。一覧の札に出す */
export function siteMix(site: Pick<Site, "paths">): { pages: number; images: number; app: boolean } {
  let pages = 0;
  let images = 0;
  let app = false;
  for (const p of site.paths) {
    if (/\.html?$/i.test(p)) pages++;
    else if (IMG.test(p)) images++;
    else if (/\.(js|mjs|wasm)$/i.test(p)) app = true;
  }
  return { pages, images, app };
}

/** 画面の URL に使う id（kind:pubkey:d） */
export const siteId = (s: Pick<Site, "kind" | "pubkey" | "d">) => `${s.kind}:${s.pubkey}:${s.d ?? ""}`;

export function parseSite(e: NDKEvent): Site | null {
  const created = e.created_at ?? 0;
  if (!/^[0-9a-f]{64}$/.test(e.pubkey)) return null;
  if (e.kind === NSITE_LEGACY) {
    if (e.tagValue("d") !== "/index.html") return null;
    return { key: `root:${e.pubkey}`, pubkey: e.pubkey, kind: NSITE_LEGACY, files: 0, paths: [], updatedAt: created, url: siteUrl(e.pubkey) };
  }
  if (e.kind !== NSITE_ROOT && e.kind !== NSITE_NAMED) return null;
  const paths = e.tags.filter((t) => t[0] === "path" && t[1]?.startsWith("/") && /^[0-9a-f]{64}$/.test(t[2] ?? "")).map((t) => t[1]);
  if (paths.length === 0) return null;
  let d: string | undefined;
  if (e.kind === NSITE_NAMED) {
    d = e.tagValue("d");
    // ゲートウェイで開けない名前は出さない
    if (!d || !NAMED_D.test(d) || d.endsWith("-")) return null;
  }
  const text = (name: string, max: number) => e.tagValue(name)?.replace(/\s+/g, " ").trim().slice(0, max) || undefined;
  return {
    key: d ? `named:${e.pubkey}:${d}` : `root:${e.pubkey}`,
    pubkey: e.pubkey,
    kind: e.kind,
    d,
    title: text("title", 80),
    description: text("description", 200),
    files: paths.length,
    paths: paths.slice(0, 200),
    updatedAt: created,
    url: siteUrl(e.pubkey, d),
  };
}

/** 新しい方を残す。同じ人のいちばん上のサイトは、以前の形（34128）より新しい形（15128）を優先する */
function better(a: Site | undefined, b: Site): boolean {
  if (!a) return true;
  if (a.kind !== b.kind && (a.kind === NSITE_LEGACY || b.kind === NSITE_LEGACY)) return b.kind !== NSITE_LEGACY;
  return b.updatedAt > a.updatedAt;
}

/** 読んだサイト（開いた画面が、もう一度読みに行かずに使う） */
export const useSiteStore = create<{ byKey: Record<string, Site> }>()(() => ({ byKey: {} }));

function putSites(sites: Site[]) {
  const st = useSiteStore.getState().byKey;
  const add = sites.filter((s) => better(st[s.key], s));
  if (add.length === 0) return;
  useSiteStore.setState((cur) => {
    const byKey = { ...cur.byKey };
    for (const s of add) if (better(byKey[s.key], s)) byKey[s.key] = s;
    return { byKey };
  });
}

export type SiteScope = { kind: "follow"; authors: string[] } | { kind: "all" };

/** サイトを探す。follow はフォローの人のサイト、all はつながっているリレーにあるサイト（新しい順に 150 ずつ） */
export function useNsites(scope: SiteScope): { sites: Site[]; loading: boolean } {
  const authorsKey = scope.kind === "follow" ? [...scope.authors].sort().slice(0, 500).join(",") : "";
  const all = scope.kind === "all";
  const [found, setFound] = useState<{ key: string; keys: Set<string>; done: boolean }>({ key: "", keys: new Set(), done: false });
  const queryKey = all ? "all" : `f:${authorsKey}`;
  useEffect(() => {
    const authors = authorsKey ? authorsKey.split(",") : [];
    if (!all && authors.length === 0) return;
    const extra = all && usePrefs.getState().relayMode !== "dev" ? NSITE_RELAYS : [];
    for (const r of extra) holdRelay(r, "nsite");
    const keys = new Set<string>();
    let pending: Site[] = [];
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      timer = null;
      putSites(pending);
      for (const s of pending) keys.add(s.key);
      pending = [];
      setFound({ key: queryKey, keys: new Set(keys), done: false });
    };
    const by = all ? { limit: 150 } : { authors };
    const sub = ndk.subscribe(
      [
        { kinds: [NSITE_ROOT, NSITE_NAMED], ...by },
        { kinds: [NSITE_LEGACY], "#d": ["/index.html"], ...by },
      ],
      {
        closeOnEose: true,
        cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
        onEvent: (e) =>
          void verified(e).then((ok) => {
            const s = ok ? parseSite(e) : null;
            if (!s) return;
            pending.push(s);
            timer ??= setTimeout(flush, 200);
          }),
        onEose: () =>
          setTimeout(() => {
            if (timer) {
              clearTimeout(timer);
              flush();
            }
            setFound({ key: queryKey, keys: new Set(keys), done: true });
          }, 300),
      },
    );
    return () => {
      if (timer) clearTimeout(timer);
      sub.stop();
      for (const r of extra) releaseRelay(r, "nsite");
    };
  }, [all, authorsKey, queryKey]);
  const byKey = useSiteStore((s) => s.byKey);
  const current = found.key === queryKey ? found : { keys: new Set<string>(), done: false };
  const sites = useMemo(
    () =>
      [...current.keys]
        .map((k) => byKey[k])
        .filter((s): s is Site => !!s)
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [current.keys, byKey],
  );
  // フォローがだれもいなければ、探すものがない
  return { sites, loading: !current.done && (all || authorsKey !== "") };
}

/** 1 つのサイト（画面を直接開いたときは読みに行く） */
export function useSite(kind: number, pubkey: string, d: string): { site: Site | null; loading: boolean } {
  const key = kind === NSITE_NAMED ? `named:${pubkey}:${d}` : `root:${pubkey}`;
  const site = useSiteStore((s) => s.byKey[key]) ?? null;
  const [done, setDone] = useState(false);
  const valid = /^[0-9a-f]{64}$/.test(pubkey);
  useEffect(() => {
    if (!valid) return;
    const filters: NDKFilter[] =
      kind === NSITE_NAMED
        ? [{ kinds: [NSITE_NAMED], authors: [pubkey], "#d": [d] }]
        : [
            { kinds: [NSITE_ROOT], authors: [pubkey] },
            { kinds: [NSITE_LEGACY], authors: [pubkey], "#d": ["/index.html"] },
          ];
    const sub = ndk.subscribe(filters, {
      closeOnEose: true,
      cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
      onEvent: (e) =>
        void verified(e).then((ok) => {
          const s = ok ? parseSite(e) : null;
          if (s && s.key === key) putSites([s]);
        }),
      onEose: () => setDone(true),
    });
    return () => sub.stop();
  }, [kind, pubkey, d, key, valid]);
  return { site, loading: valid && !site && !done };
}
