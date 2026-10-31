// 画面に出した投稿をメモリに覚えておく（返信・Zap の画面で、取り直さずに使うため）と、1 件の投稿の取り寄せ
import { NDKSubscriptionCacheUsage, type NDKEvent, type NDKFilter } from "@nostr-dev-kit/ndk";
import { useEffect, useState } from "react";

import { onMemoryPressure } from "@/lib/memoryTrim";

import { loadEvent, peekLoaded } from "./eventLoader";
import { ndk } from "./ndk";
import { verified } from "./sigQueue";

const MAX = 2000;
const cache = new Map<string, NDKEvent>();
// メモリが足りないときは、覚えている投稿を減らす（なくなっても、要るときに取り直す）
onMemoryPressure((level) => {
  const keep = level === "hard" ? 300 : 1000;
  while (cache.size > keep) cache.delete(cache.keys().next().value as string);
});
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
  // 前に取り寄せたもの（一覧の行が使い回されたときなど）は、読み込み中を出さずにすぐ返す（「もう一度」のときは取り直す）
  const ready = retry === 0 && target_ && !target_.startsWith("{") ? peekLoaded(target_) : undefined;

  useEffect(() => {
    if (!key || ready) return;
    let alive = true;
    const timer = setTimeout(() => {
      if (alive) setState((s) => (s.key === key && s.event !== undefined ? s : { key, event: null }));
    }, FETCH_TIMEOUT_MS);
    // 文字列（id・nevent・naddr）は、ほかの行の分とまとめて 1 つの問い合わせで取る（eventLoader.ts。署名も確かめてから返す）。
    // 条件（フィルター）は今までどおり 1 つずつ
    const request: Promise<NDKEvent | null> = target_.startsWith("{")
      ? ndk
          // NDK にまとめさせない（groupable: true にすると、まとめた REQ で取り寄せた返信先が返ってこず、返信できなかった。2026-10-29 の自動の確認）
          .fetchEvent(JSON.parse(target_) as NDKFilter, { cacheUsage: NDKSubscriptionCacheUsage.PARALLEL, groupable: false })
          // 署名を確かめてから出す（偽の記事・プロフィールを本人のものとして出さない）
          .then(async (found) => (found && (await verified(found)) ? found : null))
      : loadEvent(target_, retry > 0);
    request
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
  }, [key, target_, retry, ready]);

  if (ready) return ready;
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
