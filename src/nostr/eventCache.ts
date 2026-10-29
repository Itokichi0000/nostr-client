// 画面に出した投稿をメモリに覚えておく（返信・Zap の画面で、取り直さずに使うため）と、1 件の投稿の取り寄せ
import { NDKSubscriptionCacheUsage, type NDKEvent, type NDKFilter } from "@nostr-dev-kit/ndk";
import { useEffect, useState } from "react";

import { ndk } from "./ndk";
import { verified } from "./sigQueue";

const MAX = 2000;
const cache = new Map<string, NDKEvent>();
/** これだけ待って見つからなければ「見つからない」にする（つながらないリレーがあると返事が来ないため） */
const FETCH_TIMEOUT_MS = 12_000;

export function remember(event: NDKEvent) {
  if (cache.has(event.id)) return;
  cache.set(event.id, event);
  if (cache.size > MAX) cache.delete(cache.keys().next().value as string);
}

/**
 * 1 件のイベントを取り寄せる（未取得は undefined、見つからなければ null）。
 * target は 64 桁の id、nevent1… / note1… / naddr1…（リレーの手がかりも使われる）、またはフィルター。false なら何もしない。
 * @nostr-dev-kit/react の useEvent は対象が変わっても取り直さず前の結果を返し続ける（一覧の行が使い回されると、
 * 別の投稿の中身が出る）ので、こちらを使う
 */
export function useFetchEvent(
  target: string | NDKFilter | false | null | undefined,
  /** 数を変えると取り直す（「もう一度」ボタン） */
  retry = 0,
): NDKEvent | null | undefined {
  const target_ = !target ? "" : typeof target === "string" ? target : JSON.stringify(target);
  // 取り直すたびに key を変える（前の「見つからない」が消えて、読み込み中に戻る）
  const key = target_ ? `${target_}#${retry}` : "";
  const [state, setState] = useState<{ key: string; event: NDKEvent | null | undefined }>({ key: "", event: undefined });

  useEffect(() => {
    if (!key) return;
    let alive = true;
    const t: string | NDKFilter = target_.startsWith("{") ? (JSON.parse(target_) as NDKFilter) : target_;
    const timer = setTimeout(() => {
      if (alive) setState((s) => (s.key === key && s.event !== undefined ? s : { key, event: null }));
    }, FETCH_TIMEOUT_MS);
    ndk
      // id で取るもの（引用・返信先など）は、同じ時に出たものを NDK に 1 つの REQ へまとめさせる（一覧に並ぶと、1 件ずつの REQ が何十も出ていた）。
      // フィルターで取るものは形がまちまちなので、まとめない
      .fetchEvent(t, { cacheUsage: NDKSubscriptionCacheUsage.PARALLEL, ...(typeof t === "string" ? { groupable: true, groupableDelay: 120 } : { groupable: false }) })
      // 署名を確かめてから出す（偽の記事・プロフィールを本人のものとして出さない）
      .then(async (found) => (found && (await verified(found)) ? found : null))
      .then((event) => {
        // 時間切れのあとに届いたものも出す
        if (alive) setState((s) => (event || s.key !== key || s.event === undefined ? { key, event: event ?? null } : s));
      })
      .catch(() => {
        if (alive) setState({ key, event: null });
      });
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [key, target_]);

  return state.key === key ? state.event : undefined;
}

/**
 * id の投稿。メモリになければリレーとキャッシュから取る（未取得は undefined、見つからなければ null）。
 * ref（nevent1… など）を渡すと、そこに入っているリレーの手がかりも使う
 */
export function useNote(id: string | undefined | null, ref?: string, retry = 0): NDKEvent | null | undefined {
  const known = id ? cache.get(id) : undefined;
  const fetched = useFetchEvent(id && !known ? (ref ?? id) : false, retry);
  return known ?? fetched;
}
