// 遊び機能「風の便り」（windMail・初期オフ）：フォローしていない人の投稿を、ホームの「フォロー」のタイムラインに、
// だいたい 20 件に 1 件まぜる（「🍃 風の便り」の札つき）。
//
// 作り：
// - 取り先は、日本語のタイムラインと同じ日本語のリレー（英語の画面なら世界のリレー）。開いたときと 15 分ごとに 1 回だけ読む
//   （続く購読は開かない）。オン・ホームの「フォロー」・アプリが前のあいだだけ
// - まぜてよいのは：フォローしていない人の、返信でない kind 1。日本語（英語の画面では英語）・閲覧注意でない・
//   ミュート（useMuteFilter）・安全の設定（useShield の「出さない」「たたむ」が付かないもの）・消した投稿・期限切れを通したもの。
//   出す前に署名を確かめる（verified）。1 人 1 件
// - 一覧の行の数は変えない（区切り線と同じく、行の「上」に付ける。scene/BlockLines.tsx の形）。どの行に付けるかは scene2Math の windSlots。
//   読んでいるあいだは、見えている行とその上を変えない（読んでいる位置をずらさない）
// - 一度出した投稿は、ほかの行にもう出さない（この起動のあいだ）
import { useFollows } from "@nostr-dev-kit/react";
import { NDKEvent, NDKKind, NDKSubscriptionCacheUsage } from "@nostr-dev-kit/ndk";
import { memo, useEffect, useMemo, useRef } from "react";
import { AppState, View } from "react-native";
import { create } from "zustand";

import { NoteRow } from "@/components/note/NoteRow";
import { expirationOf } from "@/components/note/NoteExtras";
import { PostFrame } from "@/components/note/PostFrame";
import { Txt } from "@/components/Txt";
import { JAPANESE_TEXT } from "@/config/feeds";
import { DEV_RELAY_URL, GLOBAL_RELAYS, JAPANESE_RELAYS } from "@/config/relays";
import { getLang, t, useLang } from "@/i18n";
import { useMinuteNow } from "@/lib/clock";
import { detectLang } from "@/lib/langDetect";
import { usePlay } from "@/lib/play/flags";
import { sameSlots, windSlots } from "@/lib/play/scene2Math";
import { usePrefs } from "@/lib/prefs";
import { useAccount } from "@/nostr/account";
import { useDeleted } from "@/nostr/actions";
import { useMuteFilter } from "@/nostr/mute";
import { ndk } from "@/nostr/ndk";
import { relaySetNow } from "@/nostr/relayHealth";
import { useShield } from "@/nostr/shield";
import { verified } from "@/nostr/sigQueue";
import { usePostLook } from "@/theme/usePostLook";

/** 読み直す間 */
const REFRESH_MS = 15 * 60_000;
const FETCH_MS = 10_000;
/** 1 回に読む数・候補にする数 */
const FETCH_LIMIT = 80;
const MAX_POOL = 16;
/** 候補にする投稿の古さ（12 時間まで） */
const MAX_AGE_SEC = 12 * 3600;

type Row = { event: { id: string } };

type WindState = { events: Record<string, NDKEvent>; order: string[]; slots: Record<string, string> };
const useWind = create<WindState>()(() => ({ events: {}, order: [], slots: {} }));

/** この起動のあいだに一度出した風の便り（同じ投稿を何度も出さない） */
const spent = new Set<string>();

const isReply = (e: NDKEvent) => e.tags.some((t) => t[0] === "e" || t[0] === "q" || t[0] === "a");
const hasWarning = (e: NDKEvent) => e.tags.some((t) => t[0] === "content-warning");

let fetching = false;

/** 候補を読み直す（同時に 1 回だけ） */
async function refresh(urls: string[], skip: ReadonlySet<string>, english: boolean) {
  if (fetching || AppState.currentState !== "active") return;
  fetching = true;
  try {
    const since = Math.floor(Date.now() / 1000) - MAX_AGE_SEC;
    const got = await new Promise<NDKEvent[]>((resolve) => {
      const list: NDKEvent[] = [];
      let done = false;
      let sub: ReturnType<typeof ndk.subscribe> | undefined;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        sub?.stop();
        resolve(list);
      };
      const timer = setTimeout(finish, FETCH_MS);
      sub = ndk.subscribe(
        { kinds: [NDKKind.Text], since, limit: FETCH_LIMIT },
        {
          relaySet: relaySetNow(urls),
          closeOnEose: true,
          groupable: false,
          cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
          // 届いたものを全部は確かめない（まぜる分だけ、下で確かめる）。確かめる前のものは端末のキャッシュに入れない
          skipVerification: true,
          dontSaveToCache: true,
          onEvent: (e) => {
            if (list.length < FETCH_LIMIT * 2) list.push(e);
          },
          onEose: () => finish(),
        },
      );
      if (done) sub.stop();
    });
    const authors = new Set<string>();
    const picked: NDKEvent[] = [];
    for (const e of got.sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0))) {
      if (picked.length >= MAX_POOL) break;
      if (!e.id || e.kind !== NDKKind.Text || skip.has(e.pubkey) || authors.has(e.pubkey) || isReply(e) || hasWarning(e)) continue;
      const len = e.content.trim().length;
      if (len < 4 || len > 800) continue;
      if (english ? detectLang(e.content, e.tags) !== "en" : !JAPANESE_TEXT.test(e.content)) continue;
      if (!(await verified(e, false))) continue;
      authors.add(e.pubkey);
      picked.push(e);
    }
    const events: Record<string, NDKEvent> = { ...useWind.getState().events };
    for (const e of picked) events[e.id] = e;
    // いま出しているもの・新しく読んだもの（新しい順）だけを持つ
    const showing = new Set(Object.values(useWind.getState().slots));
    const order = [...new Set([...picked.map((e) => e.id), ...useWind.getState().order])].filter((id) => showing.has(id) || !spent.has(id)).slice(0, MAX_POOL * 2);
    const keep = new Set([...order, ...showing]);
    for (const id of Object.keys(events)) if (!keep.has(id)) delete events[id];
    useWind.setState({ events, order });
  } finally {
    fetching = false;
  }
}

/** NoteList から呼ぶ：この一覧（ホームの「フォロー」）で風の便りを出すか */
export function useWindOn(active: boolean): boolean {
  return usePlay("windMail") && active;
}

/**
 * 風の便りを読んで、どの行の上に出すかを決める（何も描かない）。NoteList が、オンのときだけ置く
 * （オフの人の一覧には、フォロー・ミュート・安全の設定の見張りを足さない）。
 * locked：読んでいるあいだ、変えない行の番号（ここまで）。先頭にいるときは -1
 */
export function WindDriver({ rows, locked }: { rows: readonly Row[]; locked: () => number }) {
  const me = useAccount((s) => s.pubkey);
  const follows = useFollows();
  const devMode = usePrefs((s) => s.relayMode === "dev");
  const lang = useLang();
  const visible = useMuteFilter();
  const shield = useShield("feed");
  const deleted = useDeleted((s) => s.ids);
  const minute = useMinuteNow();
  const events = useWind((s) => s.events);
  const order = useWind((s) => s.order);

  const skip = useMemo(() => new Set([...follows, ...(me ? [me] : [])]), [follows, me]);
  const skipRef = useRef(skip);
  useEffect(() => {
    skipRef.current = skip;
  }, [skip]);
  // 読む（開いたとき・15 分ごと）。フォローが変わるたびには読み直さない（まぜるときにも外す）
  useEffect(() => {
    const urls = devMode ? [DEV_RELAY_URL] : lang === "en" ? GLOBAL_RELAYS : JAPANESE_RELAYS;
    const go = () => void refresh(urls, skipRef.current, getLang() === "en");
    go();
    const timer = setInterval(go, REFRESH_MS);
    return () => clearInterval(timer);
  }, [devMode, lang]);

  // 出してよいもの（新しい順）
  const pool = useMemo(
    () =>
      order.filter((id) => {
        const e = events[id];
        if (!e || skip.has(e.pubkey) || deleted[id]) return false;
        const exp = expirationOf(e);
        if (exp !== undefined && exp <= minute) return false;
        return visible(e) && shield(e) === null;
      }),
    [events, order, skip, deleted, minute, visible, shield],
  );

  useEffect(() => {
    const prev = useWind.getState().slots;
    const showing = new Set(Object.values(prev));
    const next = windSlots(
      rows.map((r) => ({ id: r.event.id })),
      prev,
      pool.filter((id) => showing.has(id) || !spent.has(id)),
      locked(),
    );
    for (const id of Object.values(next)) spent.add(id);
    if (!sameSlots(prev, next)) useWind.setState({ slots: next });
  }, [rows, pool, locked]);

  // オフにした・一覧を閉じたら、差し込みを忘れる
  useEffect(() => () => useWind.setState({ slots: {} }), []);
  return null;
}

/** この行の上の風の便り（なければ何も描かない） */
export const WindMailAbove = memo(function WindMailAbove({ id }: { id: string }) {
  const event = useWind((s) => {
    const w = Object.hasOwn(s.slots, id) ? s.slots[id] : undefined;
    return w && Object.hasOwn(s.events, w) ? s.events[w] : undefined;
  });
  return event ? <Wind event={event} /> : null;
});

function Wind({ event }: { event: NDKEvent }) {
  const frame = usePostLook().frame;
  // まぜたあとにミュートした人のものは、すぐ出さない
  const visible = useMuteFilter();
  if (!visible(event)) return null;
  return (
    <View testID="wind-mail" accessibilityLabel={t("風の便り：フォローしていない人の投稿")}>
      <View className="flex-row items-center gap-[6px] px-[16px] pt-[8px]">
        <Txt className="text-[13px]" maxFontSizeMultiplier={1.2}>
          🍃
        </Txt>
        <Txt tone="sub" className="text-[11.5px] font-bold" numberOfLines={1} maxFontSizeMultiplier={1.2}>
          {t("風の便り：フォローしていない人の投稿")}
        </Txt>
      </View>
      <PostFrame frame={frame} pubkey={event.pubkey}>
        <NoteRow event={event} />
      </PostFrame>
    </View>
  );
}
