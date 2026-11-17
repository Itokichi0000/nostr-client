// 相性チェック（遊び機能 compat）のもとの数を読む。結果は自分の画面に出すだけで、どこにも送らない。
// - フォロー一覧（kind 3）：自分と相手の、署名を確かめたいちばん新しいもの
// - タグ：それぞれの最近の投稿（kind 1、200 件まで）の t タグ。数えるだけなので確かめない（skipVerification・dontSaveToCache）
// - やりとり：おたがいへの返信・メンション（その投稿の p タグ）と、おたがいへのリアクション（kind 7、200 件まで）。数えるだけ
// 同じ組は 10 分おぼえる（プロフィールから何度開いても、問い合わせを重ねない）。計算は lib/play/collectMath.ts の compatScore
import { NDKKind, type NDKEvent, type NDKFilter } from "@nostr-dev-kit/ndk";
import { useEffect, useState } from "react";

import { compatScore, hashtagsOf, type CompatResult } from "@/lib/play/collectMath";
import { ndk } from "./ndk";
import { verified } from "./sigQueue";

const WAIT_MS = 8000;
const KEEP_MS = 10 * 60_000;
const HEX64 = /^[0-9a-f]{64}$/;

const memo = new Map<string, { at: number; result: CompatResult }>();

function collect(filters: NDKFilter[], check: boolean): Promise<NDKEvent[]> {
  return new Promise((resolve) => {
    const got: NDKEvent[] = [];
    let done = false;
    let sub: ReturnType<typeof ndk.subscribe> | undefined;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      sub?.stop();
      resolve(got);
    };
    const timer = setTimeout(finish, WAIT_MS);
    sub = ndk.subscribe(filters, {
      closeOnEose: true,
      groupable: false,
      ...(check ? {} : { skipVerification: true, dontSaveToCache: true }),
      onEvent: (e) => void got.push(e),
      onEose: finish,
    });
  });
}

const pTags = (e: NDKEvent) => e.tags.filter((t) => t[0] === "p").map((t) => t[1]);

async function newestFollows(events: NDKEvent[], pubkey: string): Promise<string[]> {
  const mine = events.filter((e) => e.pubkey === pubkey && e.kind === NDKKind.Contacts).sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0));
  for (const e of mine) if (await verified(e)) return [...new Set(pTags(e).filter((p) => typeof p === "string" && HEX64.test(p)))];
  return [];
}

async function load(me: string, them: string): Promise<CompatResult> {
  const [contacts, notes, reactions] = await Promise.all([
    collect([{ kinds: [NDKKind.Contacts], authors: [me, them] }], true),
    collect(
      [
        { kinds: [NDKKind.Text], authors: [me], limit: 200 },
        { kinds: [NDKKind.Text], authors: [them], limit: 200 },
      ],
      false,
    ),
    collect(
      [
        { kinds: [NDKKind.Reaction], authors: [me], "#p": [them], limit: 200 },
        { kinds: [NDKKind.Reaction], authors: [them], "#p": [me], limit: 200 },
      ],
      false,
    ),
  ]);
  const [myFollows, theirFollows] = await Promise.all([newestFollows(contacts, me), newestFollows(contacts, them)]);
  const myNotes = notes.filter((e) => e.pubkey === me);
  const theirNotes = notes.filter((e) => e.pubkey === them);
  const seen = new Set<string>();
  let interactions = 0;
  for (const e of [...notes, ...reactions]) {
    if (seen.has(e.id)) continue;
    seen.add(e.id);
    const other = e.pubkey === me ? them : e.pubkey === them ? me : null;
    if (other && pTags(e).includes(other)) interactions++;
  }
  return compatScore({
    myFollows,
    theirFollows,
    myTags: hashtagsOf(myNotes.map((e) => e.tags)),
    theirTags: hashtagsOf(theirNotes.map((e) => e.tags)),
    interactions,
  });
}

/** 相性（読み込み中は null） */
export function useCompat(me: string | null | undefined, them: string | undefined, enabled: boolean): CompatResult | null {
  const key = me && them ? `${me}:${them}` : "";
  const [state, setState] = useState<{ key: string; result: CompatResult } | null>(null);
  useEffect(() => {
    if (!enabled || !me || !them || !HEX64.test(them) || me === them) return;
    const have = memo.get(key);
    let alive = true;
    if (have && Date.now() - have.at < KEEP_MS) {
      // 描いている途中に state を変えないよう、次の一瞬に入れる
      void Promise.resolve().then(() => alive && setState({ key, result: have.result }));
    } else {
      void load(me, them).then((result) => {
        memo.set(key, { at: Date.now(), result });
        if (memo.size > 50) memo.delete(memo.keys().next().value as string);
        if (alive) setState({ key, result });
      });
    }
    return () => {
      alive = false;
    };
  }, [enabled, me, them, key]);
  return state && state.key === key ? state.result : null;
}
