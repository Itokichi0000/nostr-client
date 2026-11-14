// 画像・動画を置く Blossom サーバーの一覧（BUD-03、kind 10063 の server タグ。先頭がいちばん使いたいサーバー）。
// ほかのクライアント（Amethyst など）と、アップロード先をそろえるために読み書きする。一覧は lists.ts が購読している
// （署名を確かめたいちばん新しいもの）。アップロード（lib/upload.ts）は、設定のサーバーのあと、この一覧の順に試す
import { NDKKind, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useMemo } from "react";

import { isMediaUrl } from "@/lib/mediaUrl";
import { stripTrailingSlashes } from "@/lib/urlParts";

import { editList, useMyLists } from "./lists";
import { t } from "@/i18n";

/** 一覧から使うサーバーの数の上限 */
const MAX_SERVERS = 10;

/** サーバーの URL の形をそろえる（末尾の / を取る）。使えない形なら null（https だけ。開発のテスト用リレーのときだけ localhost の http も） */
export function cleanBlossomServer(url: string): string | null {
  if (url.length > 600) return null;
  const u = stripTrailingSlashes(url.trim());
  if (!u || u.length > 300 || !isMediaUrl(u)) return null;
  // クエリの付いた URL は使わない（アップロード先は「サーバーの場所」だけ。/upload などを後ろに足して使う）
  if (/[?#]/.test(u)) return null;
  return u;
}

/** 一覧のサーバー（server タグの順。使えない形は捨て、重ねない） */
export function blossomServersOf(list: NDKEvent | undefined): string[] {
  const out: string[] = [];
  for (const t of list?.tags ?? []) {
    if (t[0] !== "server" || typeof t[1] !== "string") continue;
    const url = cleanBlossomServer(t[1]);
    if (url && !out.includes(url)) out.push(url);
    if (out.length >= MAX_SERVERS) break;
  }
  return out;
}

/** いま使っているアカウントの一覧のサーバー（React の外から：アップロード） */
export function myBlossomServers(): string[] {
  return blossomServersOf(useMyLists.getState().lists[NDKKind.BlossomList]);
}

const serversCache = new WeakMap<NDKEvent, string[]>();
const NO_SERVERS: string[] = [];

/**
 * 自分の Blossom サーバーの一覧（URL だけ）。画像 1 枚ごとに呼ぶので、置き場は 1 つだけ見て、
 * 読み取った一覧は一覧のイベントごとに 1 回だけ作る（同じ配列を返す）
 */
export function useMyBlossomServers(): string[] {
  const event = useMyLists((s) => s.lists[NDKKind.BlossomList]);
  if (!event) return NO_SERVERS;
  let servers = serversCache.get(event);
  if (!servers) {
    servers = blossomServersOf(event);
    serversCache.set(event, servers);
  }
  return servers;
}

/** 一覧のサーバーと、一覧があるか（設定の画面） */
export function useBlossomList(): { servers: string[]; event: NDKEvent | undefined; ready: boolean } {
  const event = useMyLists((s) => s.lists[NDKKind.BlossomList]);
  const ready = useMyLists((s) => s.ready);
  return useMemo(() => ({ servers: blossomServersOf(event), event, ready }), [event, ready]);
}

/** Blossom サーバーの一覧（kind 10063）を公開する（ほかのタグは残し、server タグだけをこの順に入れ替える） */
export async function publishBlossomServers(servers: string[]): Promise<void> {
  const clean = [...new Set(servers.map(cleanBlossomServer).filter((u): u is string => !!u))];
  if (clean.length === 0) throw new Error(t("サーバーを 1 つ以上入れてください"));
  await editList(NDKKind.BlossomList, (tags) => [...tags.filter((t) => t[0] !== "server"), ...clean.map((u) => ["server", u])]);
}
