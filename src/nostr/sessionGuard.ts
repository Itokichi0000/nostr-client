// NDK のセッション（@nostr-dev-kit/react）が自分の一覧を読む購読に、署名を確かめたものだけを渡す。
// Services.tsx のいちばん上で読み込む（セッションが始まる前に）。
//
// セッションは、自分のプロフィール（kind 0）・フォロー一覧（3）・ミュート一覧（10000）・リレー一覧（10002）・DM 用リレー（10050）を
// 1 つの購読で読み、届いたもののうち、いちばん新しいものを署名を見ずに使う（NDK は確かめを後回しにして、先に渡してくる）。
// リレーに偽の署名の新しいフォロー一覧を置かれると、知らない人が「フォローしている人」になり（ホーム・知らない人の見分け・
// 通報を数える人・「フォロー中だけ」の通知・けむり）、偽のミュート一覧が先に届くと、本物のミュートがそのあいだ外れていた。
// useFollows・useNDKSessionEvent を読むところは 30 か所あまりあるので、元（セッションの購読）で止める。
// 偽物を渡さないので、セッションには、確かめた本物のうちいちばん新しいものが残る
import { NDKKind, type NDKFilter, type NDKSubscriptionOptions } from "@nostr-dev-kit/ndk";

import { genuineGate } from "./genuineCopies";
import { ndk } from "./ndk";

/**
 * セッションの購読なら、その持ち主（自分の公開鍵）。@nostr-dev-kit/react の startSession の形：
 * { kinds: [...ミュート一覧を含む], authors: [自分] } 1 つだけ・閉じない・キャッシュから since を付ける・onEvent と onEvents
 */
function sessionOwner(filters: NDKFilter | NDKFilter[], opts: NDKSubscriptionOptions | undefined): string | null {
  if (!opts || opts.addSinceFromCache !== true || opts.closeOnEose !== false) return null;
  if (typeof opts.onEvent !== "function" || typeof opts.onEvents !== "function") return null;
  const list = Array.isArray(filters) ? filters : [filters];
  if (list.length !== 1) return null;
  const f = list[0];
  if (Object.keys(f).some((k) => k !== "kinds" && k !== "authors")) return null;
  if (f.authors?.length !== 1 || !f.kinds?.includes(NDKKind.MuteList)) return null;
  return f.authors[0];
}

const subscribe = ndk.subscribe.bind(ndk);
ndk.subscribe = ((...args: Parameters<typeof ndk.subscribe>) => {
  const [filters, opts, ...rest] = args;
  const owner = sessionOwner(filters, opts);
  const onEvent = opts?.onEvent;
  if (!owner || !opts || !onEvent) return subscribe(...args);
  const gate = genuineGate((e, relay) => onEvent(e, relay), 200);
  return subscribe(
    filters,
    {
      ...opts,
      // since はキャッシュにあるもの（署名を確かめていない）のいちばん新しい時刻から決まるので付けない。
      // 偽の新しい一覧がキャッシュに残っていると、それより前の本物の新しい版をリレーに聞かなくなる。
      // 自分 1 人の置き換え型だけなので、リレーはいちばん新しい版を返すだけで重くない
      addSinceFromCache: false,
      onEvent: (e, relay) => {
        if (e.pubkey === owner) gate.event(e, relay);
      },
      // キャッシュから読んだもの（NDK は確かめない）も、確かめてから 1 つずつ渡す
      onEvents: (events) => {
        for (const e of events) if (e.pubkey === owner) gate.event(e);
      },
      // 署名だけ壊した写しが先に届いたとき、あとから届く本物の写しを取りこぼさない
      onEventDup: (raw, relay, ...more) => {
        opts.onEventDup?.(raw, relay, ...more);
        if (raw.pubkey === owner) gate.dup(raw, relay);
      },
    },
    ...rest,
  );
}) as typeof ndk.subscribe;
