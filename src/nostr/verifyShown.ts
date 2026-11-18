// 画面に出す投稿だけを確かめる（iPhone で重い、2026-11-01）。
//
// 署名の確かめ（nostr-tools の verifyEvent）は、iPhone の Hermes では 1 件 10ms ほどかかる。タイムラインの購読は、
// 開いたときにリレーごとに 50 件（つなぎ直したときは 300 件）を受け取り、NDK はそれを全部確かめていた
// （フォロー 300 人・リレー 20 個で、開いて 10 秒に 800 件ほど。iPhone なら 8 秒以上 JS のスレッドが埋まる）。
// 画面に出るのはその一部（さかのぼって読むまで出ない・300 件を超えると古いものを落とす）なので、
// タイムラインの購読（useNoteFeed の verifyOnShow）は NDK に確かめさせず、出すときにここで確かめる。
//
// - 確かめは sigQueue.ts の先に回す列で行う（verified()）。暗号の処理は nostr-tools のまま
// - 本物なら印（signatureVerified）を付け、端末のキャッシュに入れる（確かめずに受け取った購読は dontSaveToCache なので、
//   キャッシュには確かめたものだけが入る。NDK はキャッシュから読んだものを確かめない）
// - 偽物なら、NDK が偽の署名を見つけたときと同じ扱い（ndk.ts の event:invalid-sig：覚えて使わず・一覧から隠し・
//   キャッシュから消し・3 つ送ってきたリレーは切る）
// - 確かめる前の行を出すかは使う側が決める。タイムライン（NoteList）は出してから確かめる（前も NDK が後回しで確かめていたので、
//   見え方は同じ。偽物は確かめたあとに隠れる）。広場・焚き火・右の列・写真・ハイライトのように、行（NoteRow）を通らずに
//   人の名前・アイコンと一緒に出すところは useVerifiedOnly で確かめたものだけを出す
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { useEffect, useMemo, useRef, useState } from "react";

import { ndk } from "./ndk";
import { verified } from "./sigQueue";
// 絵文字図鑑（遊び機能 emojiDex）：確かめた投稿のカスタム絵文字を集める
import { noticeEmojis } from "@/lib/play/emojiDexStore";

/** 一度確かめに回したもの（一覧が描き直されるたびに、同じ投稿を何度も回さない）。投稿が要らなくなれば一緒に消える */
const asked = new WeakSet<NDKEvent>();

/** 確かめ終わったときの聞き手（useVerifiedOnly）。続けて終わるので、まとめて知らせる */
const listeners = new Set<() => void>();
let notifyTimer: ReturnType<typeof setTimeout> | null = null;
const NOTIFY_MS = 80;

function notify() {
  if (notifyTimer || listeners.size === 0) return;
  notifyTimer = setTimeout(() => {
    notifyTimer = null;
    for (const fn of [...listeners]) {
      try {
        fn();
      } catch {
        // 聞き手の中で投げても、ほかの聞き手には知らせる
      }
    }
  }, NOTIFY_MS);
}

/** 確かめた投稿か（ここで確かめたもの・NDK が確かめ終えたもの） */
export const isVerifiedEvent = (e: NDKEvent) => e.signatureVerified === true;

/**
 * 画面に出す（出そうとしている）投稿を、ほかの確かめより先に確かめる。何度呼んでも 1 つにつき 1 回だけ。
 * 並べた順に回すので、上（新しい・見えている）ものから渡す
 */
export function verifyShown(events: Iterable<NDKEvent | null | undefined>): void {
  for (const e of events) {
    if (!e || isVerifiedEvent(e) || asked.has(e)) continue;
    asked.add(e);
    void verified(e).then(
      (ok) => {
        if (ok) {
          e.signatureVerified = true;
          noticeEmojis(e.tags);
          // 確かめずに受け取った購読（dontSaveToCache）の分も、確かめたので端末のキャッシュに入れる。
          // リレーから届いたものだけ（キャッシュから読んだもの・ほかの購読がもう入れたものは、キャッシュの側が重ねない）
          if (e.relay) {
            try {
              void ndk.cacheAdapter?.setEvent(e, [], e.relay)?.catch(() => {});
            } catch {
              // キャッシュに入らなくても、画面には出せる
            }
          }
        } else {
          // NDK が偽の署名を見つけたときと同じ（覚える・隠す・キャッシュから消す・送ってきたリレーを数える）
          ndk.reportInvalidSignature(e, e.relay);
        }
        notify();
      },
      () => notify(),
    );
  }
}

/**
 * events のうち、確かめたものだけを返す（並びはそのまま）。まだのものは先に回す列で確かめ、終わったら描き直す。
 * 行（NoteRow）を通らずに、人の名前・アイコンと一緒に投稿を出すところで使う（広場・焚き火・右の列など）。
 * 渡す events は、出すかもしれないものだけに絞ってから渡す（全部を渡すと、全部を確かめる）
 */
export function useVerifiedOnly(events: NDKEvent[]): NDKEvent[] {
  const [done, setDone] = useState(0);
  const eventsRef = useRef(events);
  useEffect(() => {
    eventsRef.current = events;
    verifyShown(events);
  }, [events]);
  useEffect(() => {
    // ほかの画面の投稿の確かめが終わっただけでは描き直さない（この events の中で確かめたものが増えたときだけ）
    let counted = -1;
    const fn = () => {
      let n = 0;
      for (const e of eventsRef.current) if (isVerifiedEvent(e)) n++;
      if (n === counted) return;
      counted = n;
      setDone((d) => d + 1);
    };
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  }, []);
  return useMemo(() => {
    // done は「確かめ終わった」の合図（数そのものは使わない）
    void done;
    const out = events.filter(isVerifiedEvent);
    return out.length === events.length ? events : out;
  }, [events, done]);
}
