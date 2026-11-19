// 投稿画面の「@」「#」の候補。@ はスレッドの人 → 最近やりとりした人 → フォローしている人の順、
// # は使ったタグ・フォローしているタグ・ホームで見かけるタグ。どちらも打ちはじめてから読む（開いただけで重い読み込みをしない）
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { useFollows, useUserProfilesStore } from "@nostr-dev-kit/react";
import { useEffect, useMemo, useState } from "react";

import { mentionQuery } from "@/components/compose/composeHelpers";
import { rankedMentions, recentPeople } from "@/components/compose/mentionRank";
import { useHomeDigest } from "@/components/home/homeDigest";
import { hashtagCandidates, hashtagQuery, tagsInEvents, useUsedHashtags } from "@/lib/hashtagHistory";
import { usePreloadProfiles } from "@/nostr/directory";
import { useFollowedTags } from "@/nostr/lists";

/** 名簿（NDK のプロフィールの置き場）が変わった回数。on のあいだだけ数え、ms に 1 回までしか描き直さない */
function useProfileTick(on: boolean, ms = 300): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!on) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = useUserProfilesStore.subscribe((state, prev) => {
      if (state.profiles === prev.profiles || timer) return;
      timer = setTimeout(() => {
        timer = null;
        setTick((t) => t + 1);
      }, ms);
    });
    return () => {
      unsubscribe();
      if (timer) clearTimeout(timer);
    };
  }, [on, ms]);
  return tick;
}

/** 「@」「#」を打っていないときに渡す、いつも同じ空のもの（描き直しを呼ばない） */
const NO_FOLLOWS: string[] = [];
const NO_EVENTS: never[] = [];

/** 入力の文とカーソルから、いま出す候補（@ の人・# のタグ）を求める */
export function useComposeSuggestions({
  text,
  cursor,
  replyTo,
  quoted,
  me,
}: {
  text: string;
  cursor: number;
  replyTo: NDKEvent | null | undefined;
  quoted: NDKEvent | null | undefined;
  me: string | null | undefined;
}) {
  const follows = useFollows();
  const query = mentionQuery(text, cursor);
  // フォローの人のプロフィールは「@」を打ちはじめてから読む（候補に名前を出すため）。前は開いただけで全員（数百人）を読み、
  // 1 人ずつ署名を確かめていたので、iPhone では投稿画面を開いてから数秒、押しても反応が遅れていた
  usePreloadProfiles(query !== null ? follows : NO_FOLLOWS);
  // 名簿に名前が届いたら @ の候補を出し直す。@ を打っているあいだだけ、0.3 秒に 1 回まで
  // （前は名前が届くたび（0.15 秒ごと）に、@ を打っていなくても投稿画面ごと描き直していた）
  const profileTick = useProfileTick(query !== null);
  // 「#」に続けて打つと、使ったタグ・フォローしているタグ・ホームで見かけるタグを候補に出す
  const tagQuery = query === null ? hashtagQuery(text, cursor) : null;
  const usedTags = useUsedHashtags((s) => s.tags);
  const followedTags = useFollowedTags();
  const tagging = tagQuery !== null;
  // ホームで見かけるタグは「#」を打っているあいだだけ見る（前はホームに新着が届くたびに、投稿画面ごと描き直していた）
  const digest = useHomeDigest((s) => (tagging ? s.events : NO_EVENTS));
  const seenTags = useMemo(() => (tagging ? tagsInEvents(digest) : []), [tagging, digest]);
  const tagSuggestions = useMemo(
    () => (tagQuery === null ? [] : hashtagCandidates(tagQuery, [usedTags, followedTags, seenTags])),
    [tagQuery, usedTags, followedTags, seenTags],
  );
  // @ の候補は、返信しているスレッドの人 → 最近やりとりした人 → フォローしている人 の順（components/compose/mentionRank.ts）
  const threadPeople = useMemo(() => {
    const parent = replyTo ?? quoted;
    if (!parent) return [];
    const people = [parent.pubkey, ...parent.tags.filter((t) => t[0] === "p" && /^[0-9a-f]{64}$/.test(t[1] ?? "")).map((t) => t[1])];
    return [...new Set(people)].filter((p) => p !== me).slice(0, 50);
  }, [replyTo, quoted, me]);
  usePreloadProfiles(threadPeople);
  const [recent] = useState(() => recentPeople(me));
  usePreloadProfiles(recent);
  const suggestions = useMemo(
    () => (query === null ? [] : rankedMentions(query, [threadPeople, recent], follows, 6)),
    // 名簿が増えたら候補を出し直す
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [query, follows, profileTick, threadPeople, recent],
  );
  return { tagSuggestions, suggestions };
}
