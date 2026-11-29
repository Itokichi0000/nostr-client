// 画面に出した投稿をメモリに覚えておく（返信・Zap の画面で、取り直さずに使うため）と、1 件の投稿の取り寄せ。
//
// 覚えるのは画面に出した行の投稿なので、まだ署名を確かめていないもの（確かめずに受け取った一覧の、画面の外に先に描いた行など）や、
// あとで偽物とわかったものも入る。前は覚えたものをそのまま返していたので、一度描かれて隠れた偽物（ほかの人の名前の投稿）が、
// 本物の人の引用の中・スレッド・Zap の画面に、その人の投稿として出た。useNote は確かめた本物だけを返し、
// 偽の署名とわかったものは忘れる
import { NDKSubscriptionCacheUsage, type NDKEvent, type NDKFilter } from "@nostr-dev-kit/ndk";
import { useEffect, useState } from "react";

import { onMemoryPressure } from "@/lib/memoryTrim";

import { idMatchesContent } from "./eventIdFix";
import { loadEvent, peekLoaded } from "./eventLoader";
import { ndk } from "./ndk";
import { hasGenuine, isForged, verified } from "./sigQueue";

const MAX = 2000;
const cache = new Map<string, NDKEvent>();
// メモリが足りないときは、覚えている投稿を減らす（なくなっても、要るときに取り直す）
onMemoryPressure((level) => {
  const keep = level === "hard" ? 300 : 1000;
  while (cache.size > keep) cache.delete(cache.keys().next().value as string);
});
/** これだけ待って見つからなければ「見つからない」にする（つながらないリレーがあると返事が来ないため） */
const FETCH_TIMEOUT_MS = 12_000;

/** 中身から計算した id と合うか（同じ投稿を何度も計算しない） */
const idChecked = new WeakMap<NDKEvent, boolean>();

/**
 * 署名を確かめた本物か（確かめていないもの・偽物とわかったもの・中身を差し替えたものは false）。
 * この id の本物の署名を確かめたことがあり（sigQueue.ts）、中身から計算した id も合うなら、中身は本物と同じ
 */
function trusted(event: NDKEvent): boolean {
  if (!event.id || isForged(event.id, event.sig) || (event.signatureVerified !== true && !hasGenuine(event.id))) return false;
  let ok = idChecked.get(event);
  if (ok === undefined) {
    ok = idMatchesContent(event);
    idChecked.set(event, ok);
  }
  return ok;
}

/** 覚えているのがこの写しなら忘れる */
function forgetCopy(event: NDKEvent) {
  if (cache.get(event.id) === event) cache.delete(event.id);
}

/** 確かめた写しに印を付ける（verified() が通したもの） */
function markGenuine(event: NDKEvent) {
  event.signatureVerified = true;
}

// 偽の署名とわかった写しは忘れる（同じ id の本物の写し＝違う署名は残す）。NDK の確かめ・verifyShown.ts の確かめの両方から届く
ndk.on("event:invalid-sig", (event: NDKEvent) => {
  const held = event?.id ? cache.get(event.id) : undefined;
  if (held && (held === event || held.sig === event.sig)) cache.delete(event.id);
});

/** 覚えている写し（確かめていないものも。使う側が中身と id が合うかを確かめる。stats.ts の Zap の受け取った人） */
export function peekNote(id: string): NDKEvent | undefined {
  return cache.get(id);
}

export function remember(event: NDKEvent) {
  const held = cache.get(event.id);
  if (held === event || !event.id || isForged(event.id, event.sig)) return;
  // 本物とわかっている写しは、ほかの写し（署名だけ壊したものかもしれない）で替えない
  if (held && trusted(held)) return;
  if (held) cache.delete(event.id);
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
  const hit = id ? cache.get(id) : undefined;
  const sure = hit && trusted(hit) ? hit : undefined;
  // 覚えていたが、まだ確かめていないもの。確かめてから使い、偽物なら忘れてリレーから取り直す
  const unsure = hit && !sure ? hit : undefined;
  const [checked, setChecked] = useState<{ event: NDKEvent; ok: boolean } | null>(null);
  useEffect(() => {
    if (!unsure) return;
    let live = true;
    void verified(unsure).then((ok) => {
      if (ok) markGenuine(unsure);
      else forgetCopy(unsure);
      if (live) setChecked({ event: unsure, ok });
    });
    return () => {
      live = false;
    };
  }, [unsure]);
  const confirmed = unsure && checked?.event === unsure && checked.ok ? unsure : undefined;
  const usable = sure ?? confirmed;
  // 確かめている途中は読み込み中のまま（取りに行かない）
  const checking = !!unsure && checked?.event !== unsure;
  const fetched = useFetchEvent(id && !usable && !checking ? (ref ?? id) : false, retry);
  return usable ?? (checking ? undefined : fetched);
}
