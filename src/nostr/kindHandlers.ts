// ほかのアプリで開く（NIP-89）。このアプリで表示できない種類のイベントは、その種類を扱えるアプリ（kind 31990 の k タグ）を
// 探して、そのアプリの Web の入り口（web タグの <bech32> を差し替えた URL）を出す。見つからなければ njump.me
import { nip19, NDKSubscriptionCacheUsage, type NDKEvent, type NDKKind } from "@nostr-dev-kit/ndk";
import { useEffect, useState } from "react";

import { cleanName } from "@/lib/format";
import { isHttpUrl } from "@/lib/openUrl";
import { isFollowing } from "./myFollows";
import { ndk } from "./ndk";
import { verified } from "./sigQueue";

const HANDLER_KIND = 31990 as NDKKind;

export type KindHandler = {
  /** アプリの名前（他人が書いたもの。見えない文字を取って短くしてある） */
  name: string;
  /** 入り口の形（nevent・naddr・note・nprofile・npub）→ URL のひな形（<bech32> を差し替える） */
  web: Record<string, string>;
  /** ひな形の形を書いていない入り口 */
  anyWeb?: string;
};

const MAX_HANDLERS = 4;
const WAIT_MS = 5000;
const cache = new Map<number, Promise<KindHandler[]>>();

function parseHandler(e: NDKEvent): KindHandler | null {
  let meta: Record<string, unknown> = {};
  try {
    const v = JSON.parse(e.content) as unknown;
    if (v && typeof v === "object") meta = v as Record<string, unknown>;
  } catch {
    // 中身が空のアプリもある（そのときは d タグを名前にする）
  }
  const raw = [meta.display_name, meta.name, e.tagValue("d")].find((v) => typeof v === "string" && v.trim()) as string | undefined;
  const name = raw ? cleanName(raw).slice(0, 40) : "";
  const web: Record<string, string> = {};
  let anyWeb: string | undefined;
  for (const t of e.tags) {
    if (t[0] !== "web" || !t[1] || !t[1].includes("<bech32>") || t[1].length > 500) continue;
    // ひな形も、差し替えたあとも http(s) のものだけ（javascript: などを開かない）
    if (!isHttpUrl(t[1].replace("<bech32>", "x"))) continue;
    if (t[2]) web[t[2]] ??= t[1];
    else anyWeb ??= t[1];
  }
  if (!name || (Object.keys(web).length === 0 && !anyWeb)) return null;
  return { name, web, anyWeb };
}

/**
 * その種類を扱えるアプリ（署名を確かめたもの。同じアプリはいちばん新しい版だけ）。
 * アプリの名前と入り口の URL はだれでも書けるので（有名なアプリの名前で別のサイトへ誘える）、
 * 自分がフォローしている人が出したものを先に並べ、画面では入り口のホスト名も出す（KindCards.tsx）
 */
export function findKindHandlers(kind: number): Promise<KindHandler[]> {
  const known = cache.get(kind);
  if (known) return known;
  const found = new Promise<KindHandler[]>((resolve) => {
    const got: NDKEvent[] = [];
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      sub.stop();
      void (async () => {
        const latest = new Map<string, NDKEvent>();
        for (const e of got) {
          const key = `${e.pubkey}:${e.tagValue("d") ?? ""}`;
          const prev = latest.get(key);
          if (!prev || (e.created_at ?? 0) > (prev.created_at ?? 0)) latest.set(key, e);
        }
        const out: KindHandler[] = [];
        const rank = (e: NDKEvent) => (isFollowing(e.pubkey) ? 1 : 0);
        for (const e of [...latest.values()].sort((a, b) => rank(b) - rank(a) || (b.created_at ?? 0) - (a.created_at ?? 0))) {
          if (out.length >= MAX_HANDLERS) break;
          if (!(await verified(e))) continue;
          const h = parseHandler(e);
          if (h && !out.some((x) => x.name === h.name)) out.push(h);
        }
        resolve(out);
      })();
    };
    const sub = ndk.subscribe(
      { kinds: [HANDLER_KIND], "#k": [String(kind)], limit: 30 },
      {
        closeOnEose: true,
        cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
        onEvent: (e: NDKEvent) => {
          if (got.length < 60) got.push(e);
        },
        onEose: finish,
      },
    );
    setTimeout(finish, WAIT_MS);
  });
  cache.set(kind, found);
  // 見つからなかったときは、あとで聞き直せるよう覚えない（リレーにつながっていなかっただけかもしれない）
  void found.then((list) => {
    if (list.length === 0) setTimeout(() => cache.delete(kind), 60_000);
  });
  return found;
}

/** その種類を扱えるアプリ（読み込み中は null） */
export function useKindHandlers(kind: number | undefined): KindHandler[] | null {
  const [state, setState] = useState<{ kind?: number; list: KindHandler[] | null }>({ list: null });
  useEffect(() => {
    if (kind === undefined) return;
    let alive = true;
    void findKindHandlers(kind).then((list) => {
      if (alive) setState({ kind, list });
    });
    return () => {
      alive = false;
    };
  }, [kind]);
  return state.kind === kind ? state.list : null;
}

/** イベントの入り口（置き換え型は naddr、ほかは nevent） */
function entities(event: NDKEvent): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    out[event.isParamReplaceable() ? "naddr" : "nevent"] = event.encode();
    if (!event.isParamReplaceable() && event.id) out.note = nip19.noteEncode(event.id);
  } catch {
    // 形の壊れたイベントは、入り口を作れない
  }
  return out;
}

/** そのアプリでこのイベントを開く URL（作れなければ null） */
export function handlerLink(h: KindHandler, event: NDKEvent): string | null {
  const ids = entities(event);
  for (const [type, bech32] of Object.entries(ids)) {
    const tpl = h.web[type];
    if (tpl) return tpl.replace("<bech32>", bech32);
  }
  const main = ids.naddr ?? ids.nevent;
  if (h.anyWeb && main) return h.anyWeb.replace("<bech32>", main);
  return null;
}

/** 見つからなかったときの入り口（njump.me） */
export function njumpLink(event: NDKEvent): string | null {
  const ids = entities(event);
  const main = ids.naddr ?? ids.nevent;
  return main ? `https://njump.me/${main}` : null;
}
