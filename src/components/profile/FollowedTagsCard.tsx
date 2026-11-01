// 名刺の下のカード：その人がフォローしているハッシュタグ（NIP-51 kind 10015 の t タグ）。押すとそのタグの投稿。
// 署名を確かめた、いちばん新しい一覧だけを使う。1 つもなければ出さない
import { NDKKind, NDKSubscriptionCacheUsage, type NDKEvent } from "@nostr-dev-kit/ndk";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";

import { useAccount } from "@/nostr/account";
import { useFollowedTags } from "@/nostr/lists";
import { ndk } from "@/nostr/ndk";
import { verified } from "@/nostr/sigQueue";
import { Txt } from "../Txt";
import { CardBox } from "./CardParts";

/** 出すタグの数（それより多いときは「ほか N」） */
const SHOWN = 12;
const MAX_TAG = 40;

/** その人がフォローしているタグ（小文字・# なし・重ねない） */
export function tagsOf(list: NDKEvent | null): string[] {
  const out: string[] = [];
  for (const t of list?.tags ?? []) {
    if (t[0] !== "t" || typeof t[1] !== "string") continue;
    const tag = t[1].replace(/^#/, "").trim().toLowerCase();
    if (!tag || tag.length > MAX_TAG || /\s/.test(tag) || out.includes(tag)) continue;
    out.push(tag);
  }
  return out;
}

/** 読んだ一覧を覚えておく時間（プロフィールを行き来するたびに読み直さない） */
const CACHE_MS = 10 * 60_000;
const cache = new Map<string, { at: number; tags: string[] }>();
const cached = (pubkey: string) => {
  const hit = cache.get(pubkey);
  return hit && Date.now() - hit.at < CACHE_MS ? hit.tags : null;
};

/** その人の kind 10015 を 1 回読む（偽の新しい版で本物を隠させないよう、確かめてから新しいものを選ぶ） */
function useFollowedTagsOf(pubkey: string): string[] | null {
  const [st, setSt] = useState<{ key: string; tags: string[] } | null>(null);
  useEffect(() => {
    if (cached(pubkey)) return;
    let alive = true;
    // 終わりの知らせ（EOSE）と 8 秒の時計の両方から呼ばれるので、2 回目は何もしない（同じ一覧を確かめ直さない）
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const got: NDKEvent[] = [];
    const finish = async () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      let best: NDKEvent | null = null;
      for (const e of got.sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0)))
        if (e.pubkey === pubkey && (await verified(e))) {
          best = e;
          break;
        }
      const tags = tagsOf(best);
      cache.set(pubkey, { at: Date.now(), tags });
      if (alive) setSt({ key: pubkey, tags });
    };
    const sub = ndk.subscribe(
      { kinds: [NDKKind.InterestList], authors: [pubkey], limit: 5 },
      {
        closeOnEose: true,
        groupable: false,
        cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
        onEvent: (e) => void got.push(e),
        onEose: () => void finish(),
      },
    );
    // 端末のキャッシュだけで終わりの知らせが subscribe の中で先に来たときは、時計を置かない
    if (!done)
      timer = setTimeout(() => {
        sub.stop();
        void finish();
      }, 8000);
    return () => {
      alive = false;
      clearTimeout(timer);
      sub.stop();
    };
  }, [pubkey]);
  return cached(pubkey) ?? (st?.key === pubkey ? st.tags : null);
}

export function FollowedTagsCard({ pubkey }: { pubkey: string }) {
  const me = useAccount((s) => s.pubkey);
  const others = useFollowedTagsOf(pubkey);
  // 自分のものは、いつも読んでいる自分の一覧（lists.ts）から（フォローしたらすぐ出る）
  const mine = useFollowedTags();
  const tags = pubkey === me ? mine : others;
  if (!tags || tags.length === 0) return null;
  const rest = tags.length - SHOWN;
  return (
    <CardBox title="フォローしているタグ" icon="hash" right={`${tags.length}`} label={`フォローしているタグ ${tags.length} 個`}>
      <View className="flex-row flex-wrap gap-[6px]">
        {tags.slice(0, SHOWN).map((t) => (
          <Pressable
            key={t}
            accessibilityRole="link"
            accessibilityLabel={`#${t} の投稿を見る`}
            hitSlop={4}
            onPress={() => router.push({ pathname: "/tag/[tag]", params: { tag: t } })}
            className="rounded-full bg-soft px-[11px] py-[5px]"
            style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
          >
            <Txt tone="accent" className="text-[12.5px] font-bold" numberOfLines={1}>
              #{t}
            </Txt>
          </Pressable>
        ))}
        {rest > 0 ? (
          <Txt tone="sub" className="self-center text-[12px]">
            ほか {rest}
          </Txt>
        ) : null}
      </View>
    </CardBox>
  );
}
