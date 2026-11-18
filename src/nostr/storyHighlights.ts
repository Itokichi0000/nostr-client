// 遊び機能「ハイライト」（storyHighlights・初期オフ）：自分の Kemuri の記録から選んだものを、プロフィールに「ハイライト」として並べる。
// - Kemuri は期限つき（NIP-40）でリレーから消えるので、残すものは期限のない写真の投稿（NIP-68 kind 20 ＋ noroshi-highlight）として上げ直す
// - 並びは NIP-51 の写真のまとまり（kind 30006・d "noroshi-highlights"）。土台にするのは、署名を確かめた写しのうちいちばん新しいもの。
//   リレーが答えなかった（時間切れ）ときは書かない（前の並びを消してしまうため）
// - 人のプロフィールの並びは、開いたときに 1 回読んで 10 分おぼえる（署名を確かめたものだけ）
// 形は docs/custom-events.md、タグの読み書きは storyHighlightTags.ts
import { NDKEvent, NDKSubscriptionCacheUsage, type NDKRelay, type NostrEvent } from "@nostr-dev-kit/ndk";
import { useEffect } from "react";
import { create } from "zustand";

import { t } from "@/i18n";
import { useAccount } from "./account";
import { ndk } from "./ndk";
import { publishFast } from "./publishFast";
import { signAndPublishReplaceable, signEvent } from "./signers";
import { verified } from "./sigQueue";
import type { Story } from "./stories";
import { canHighlightStory, HIGHLIGHT_D, HIGHLIGHT_SET_KIND, highlightIds, highlightPictureTags, withHighlight, withoutHighlight } from "./storyHighlightTags";

const PICTURE_KIND = 20;
const FETCH_MS = 8000;
const REMEMBER_MS = 10 * 60_000;

type Entry = { ids: string[]; event: NDKEvent | null; at: number };
const useHighlightSets = create<{ byPubkey: Record<string, Entry> }>()(() => ({ byPubkey: {} }));

export const canHighlight = (s: Story) => canHighlightStory(s);

/** その人のハイライトの並び（署名を確かめた写しのうちいちばん新しいもの）。answered：リレーが答えたか */
async function fetchSet(pubkey: string): Promise<{ event: NDKEvent | null; answered: boolean }> {
  const copies = await new Promise<{ list: NDKEvent[]; answered: boolean }>((resolve) => {
    const got = new Map<string, NDKEvent>();
    let done = false;
    let sub: ReturnType<typeof ndk.subscribe> | undefined;
    const finish = (answered: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      sub?.stop();
      resolve({ list: [...got.values()], answered });
    };
    const take = (e: NDKEvent | NostrEvent, relay?: NDKRelay) => {
      if (!e.id || got.size >= 12) return;
      const key = `${e.id}:${e.sig ?? ""}`;
      if (got.has(key)) return;
      const ev = e instanceof NDKEvent ? e : new NDKEvent(ndk, e);
      if (relay && !ev.relay) ev.relay = relay;
      got.set(key, ev);
    };
    const timer = setTimeout(() => finish(false), FETCH_MS);
    sub = ndk.subscribe(
      { kinds: [HIGHLIGHT_SET_KIND], authors: [pubkey], "#d": [HIGHLIGHT_D], limit: 5 },
      {
        closeOnEose: true,
        groupable: false,
        cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
        // 署名だけ壊した写しが先に届いても本物を見落とさないよう、写しも受け取る（10-79 章）
        onEvent: (e, relay) => take(e, relay),
        onEventDup: (e, relay) => take(e as NDKEvent, relay),
        onEose: () => finish(true),
      },
    );
    if (done) sub.stop();
  });
  let best: NDKEvent | null = null;
  for (const e of copies.list.sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0))) {
    if (e.pubkey !== pubkey || e.kind !== HIGHLIGHT_SET_KIND || e.tagValue("d") !== HIGHLIGHT_D) continue;
    if (await verified(e)) {
      best = e;
      break;
    }
  }
  return { event: best, answered: copies.answered || best !== null };
}

function remember(pubkey: string, event: NDKEvent | null) {
  useHighlightSets.setState((s) => ({ byPubkey: { ...s.byPubkey, [pubkey]: { ids: event ? highlightIds(event.tags) : [], event, at: Date.now() } } }));
}

const loading = new Set<string>();

/** その人のハイライト（写真の投稿の id の並び。読み込み中は null） */
export function useHighlightIds(pubkey: string, enabled: boolean): string[] | null {
  const entry = useHighlightSets((s) => (Object.hasOwn(s.byPubkey, pubkey) ? s.byPubkey[pubkey] : undefined));
  useEffect(() => {
    if (!enabled || loading.has(pubkey)) return;
    const prev = useHighlightSets.getState().byPubkey[pubkey];
    if (prev && Date.now() - prev.at < REMEMBER_MS) return;
    loading.add(pubkey);
    fetchSet(pubkey)
      .then(({ event, answered }) => {
        if (answered) remember(pubkey, event);
      })
      .catch(() => {})
      .finally(() => loading.delete(pubkey));
  }, [pubkey, enabled]);
  return entry ? entry.ids : null;
}

/** 書きはじめる前に、自分の並びを取り直す（リレーが答えなければ投げる） */
async function latestOwn(me: string): Promise<NDKEvent | null> {
  const { event, answered } = await fetchSet(me);
  if (!answered) throw new Error(t("ハイライトの並びを読み込めませんでした。少しあとでもう一度"));
  return event;
}

/** Kemuri をハイライトに入れる（期限のない写真の投稿として上げ直し、並びの先頭に足す） */
export async function addHighlight(story: Story): Promise<void> {
  const me = useAccount.getState().pubkey;
  if (!me || !ndk.signer) throw new Error(t("署名方式でログインすると使えます"));
  if (story.pubkey !== me || !canHighlight(story)) throw new Error(t("写真のある、みんなに上げた Kemuri だけをハイライトにできます"));
  if (useHighlightDone.getState().ids.includes(story.id)) throw new Error(t("この Kemuri はもうハイライトに入れました"));
  const base = await latestOwn(me);
  const picture = new NDKEvent(ndk, { kind: PICTURE_KIND, content: story.text.trim(), tags: highlightPictureTags(story), pubkey: me });
  await signEvent(picture);
  await publishFast(picture);
  const set = new NDKEvent(ndk, { kind: HIGHLIGHT_SET_KIND, content: "", tags: withHighlight(base?.tags, picture.id, "Kemuri のハイライト"), pubkey: me }); // i18n-ignore（並びの題。ほかのアプリ向け）
  await signAndPublishReplaceable(set, (base?.created_at ?? 0) + 1);
  remember(me, set);
  useHighlightDone.setState((s) => ({ ids: [...s.ids, story.id].slice(-100) }));
}

/** この起動のあいだに、ハイライトに入れた Kemuri（同じものを 2 回上げ直さない） */
export const useHighlightDone = create<{ ids: string[] }>()(() => ({ ids: [] }));

/** ハイライトから外す（並びから外すだけ。写真の投稿は残る） */
export async function removeHighlight(pictureId: string): Promise<void> {
  const me = useAccount.getState().pubkey;
  if (!me || !ndk.signer) throw new Error(t("署名方式でログインすると使えます"));
  const base = await latestOwn(me);
  if (!base) throw new Error(t("ハイライトの並びを読み込めませんでした。少しあとでもう一度"));
  const set = new NDKEvent(ndk, { kind: HIGHLIGHT_SET_KIND, content: "", tags: withoutHighlight(base.tags, pictureId), pubkey: me });
  await signAndPublishReplaceable(set, (base.created_at ?? 0) + 1);
  remember(me, set);
}
