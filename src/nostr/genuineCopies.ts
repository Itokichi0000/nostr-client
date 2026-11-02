// 購読に届いたイベントを、署名を確かめてから 1 回だけ渡す（id ごと）。
//
// NDK は購読ごとに id で重なりを除く（eventFirstSeen）。同じ id の写しのうち、署名だけ壊したものが先に届くと、
// あとから届く本物の写しは onEventDup にしか来ず、そのまま捨てられていた（偽の写し 1 つで、本物が見えなくなる）。
// 署名の違う写しが届いたら、先の写しが本物とわかるまでは、その写しも別に確かめる。
// ふつうの写し（どのリレーからも同じ署名）は確かめ直さない
import { NDKEvent, type NDKRelay, type NostrEvent } from "@nostr-dev-kit/ndk";

import { ndk } from "./ndk";
import { verified } from "./sigQueue";

/** 1 つの id について、確かめに回す写しの数（署名の違う写しをいくつも送られても、確かめ続けない） */
const MAX_COPIES = 4;

/** onEventDup に届いた写し（NDK は生のイベントのまま渡すことがある）を NDKEvent にする */
export function copyOf(raw: NDKEvent | NostrEvent, relay?: NDKRelay): NDKEvent {
  const copy = raw instanceof NDKEvent ? raw : new NDKEvent(ndk, raw);
  if (relay && !copy.relay) copy.relay = relay;
  return copy;
}

/**
 * 先に受け取った写し（held）がまだ本物とわかっていないときに届いた、署名の違う写しを確かめる。
 * 本物ならその写し（確かめた印を付けて）、ちがえば null。確かめるまでもないとき（同じ署名・held が本物）は、すぐ null を返す
 */
export function checkOtherCopy(raw: NDKEvent | NostrEvent, held: NDKEvent | undefined, relay?: NDKRelay): Promise<NDKEvent | null> | null {
  if (!held || !raw.sig || raw.sig === held.sig || held.signatureVerified === true) return null;
  const copy = copyOf(raw, relay);
  return verified(copy).then((ok) => {
    if (!ok) return null;
    copy.signatureVerified = true;
    return copy;
  });
}

export type GenuineGate = {
  /** 1 つ目の写し（onEvent から） */
  event: (e: NDKEvent, relay?: NDKRelay) => void;
  /** 2 つ目からの写し（onEventDup から）。署名の違うものだけを確かめる */
  dup: (raw: NDKEvent | NostrEvent, relay?: NDKRelay) => void;
};

/**
 * 署名を確かめた本物だけを accept に渡す（id ごとに 1 回）。keep：覚えておく id の数（古いものから忘れる）
 */
export function genuineGate(accept: (e: NDKEvent, relay?: NDKRelay) => void, keep = 2000): GenuineGate {
  /** id → 確かめた・確かめている写しの署名と、本物を渡したか */
  const seen = new Map<string, { sigs: Set<string>; done: boolean }>();
  const consider = (e: NDKEvent, relay?: NDKRelay) => {
    if (!e.id || !e.sig) return;
    let entry = seen.get(e.id);
    if (entry && (entry.done || entry.sigs.has(e.sig) || entry.sigs.size >= MAX_COPIES)) return;
    if (!entry) {
      entry = { sigs: new Set(), done: false };
      seen.set(e.id, entry);
      if (seen.size > keep) seen.delete(seen.keys().next().value as string);
    }
    entry.sigs.add(e.sig);
    const mine = entry;
    void verified(e).then((ok) => {
      if (!ok || mine.done) return;
      mine.done = true;
      accept(e, relay ?? e.relay);
    });
  };
  return {
    event: consider,
    dup: (raw, relay) => {
      const entry = raw.id ? seen.get(raw.id) : undefined;
      // 本物を渡したあと・同じ署名の写し（ふつうの重なり）は、確かめに回さない
      if (!entry || entry.done || !raw.sig || entry.sigs.has(raw.sig)) return;
      consider(copyOf(raw, relay), relay);
    },
  };
}
