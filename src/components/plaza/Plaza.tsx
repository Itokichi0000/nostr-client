// 広場：タイムラインの投稿を、人が集まって歩き回る 1 つの世界として見せる（ホームの「広場」）。
// ・投稿した人は、公開鍵ごとに 1 人のアバターになり、いちばん新しい投稿が頭の上の吹き出しになる
// ・人を押すと、自分のアバターがその人のところまで歩いていき、着いたら向かい合って会話のパネルが開く。
//   返信はそのまま Nostr に上がる（TalkPanel）
// ・同じ話題（同じ投稿への返信・同じハッシュタグ・あいさつ・同じことば）の人は、1 つの輪に集まって順に話す（plazaTopics）。
//   輪の手前の看板に話題を、上の札に「いまの話題」の一覧を出す。どの人たちが何を話しているかが、広場を見ればわかるように
// ・ほかの人の動きは、この画面だけの演出（その人がいま広場にいる・操作しているわけではない）。画面にもそう書く
// ・下の「いまの声」に広場の人の投稿を新しい順に並べ、まだ読んでいないものに印を付ける（タイムラインを追う代わり。plazaRead）
// ・吹き出しの投稿に本当に届いたリアクション・リポスト・Zap・返信を聞き、数と演出に出す（plazaLive。作り話はしない）
// ・人を押すと、すぐ付けられるリアクション（❤️・草・👏）と「話す」の札が出る
// 投稿をどこから持ってくるか（source）と、広場の描き方は分けてある。いまはホームの「広場」のタブ（フォロー・日本語）が渡す
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, BackHandler, Pressable, ScrollView, View, type GestureResponderEvent } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

import { Icon, type IconName } from "@/components/icons/Icon";
import { openSheet } from "@/components/overlay/ActionSheet";
import { toast } from "@/components/overlay/Toast";
import { Txt } from "@/components/Txt";
import { useAnyRelayConnected } from "@/hooks/useRelayCount";
import { useScreenWebKeys } from "@/hooks/useWebKeys";
import { useNow } from "@/lib/clock";
import { feedback } from "@/lib/feedback";
import { displayName } from "@/lib/format";
import { useOverlayOpen } from "@/lib/overlay";
import { onPlazaFx, type PlazaFx } from "@/lib/plazaFx";
import { usePrefs } from "@/lib/prefs";
import { explainReadonly, runAction } from "@/components/note/noteMenu";
import { useAccount, useCanSign } from "@/nostr/account";
import { reactTo, unreact } from "@/nostr/actions";
import { countRender } from "@/nostr/diagnostics";
import { useMuteFilter } from "@/nostr/mute";
import { reactionLabel, useStatsStore, watchStats } from "@/nostr/stats";
import { useVerifiedOnly } from "@/nostr/verifyShown";
import { withAlpha } from "@/theme/themes";
import { useTheme } from "@/theme/ThemeProvider";
import { useUserProfilesStore } from "@nostr-dev-kit/react";
import { Campfire, PlazaGround, timeOfDay } from "./PlazaGround";
import {
  arcPositions,
  assignSlots,
  bubbleText,
  chooseBubbles,
  clampToGround,
  dist,
  isSpoken,
  makeWorld,
  pickResidents,
  ringAround,
  SELF_SPEED,
  spokenCandidates,
  talkSpot,
  voicesOf,
  walkMs,
  WANDER_SPEED,
  wanderTarget,
  type Point,
} from "./plazaModel";
import { isFestival, isNewYear, outfitOf, PLAZA_OUTFITS, plazaDate, SEASON_NAME, seasonAt, type Season } from "./plazaSeason";
import { Fireworks, Snowfall } from "./PlazaSky";
import { usePlazaLive, type LiveHit } from "./plazaLive";
import { markAllPlazaRead, markPlazaRead, plazaReadKey, usePlazaRead } from "./plazaRead";
import { faceToward, moveBody, playFx, resetPlaza, usePlaza, type Body } from "./plazaStore";
import { assignSpots, GROUP_COLORS, groupTopics, onlyGrows, pruneGroups, sameGroups, topicCandidates, type PlazaGroup } from "./plazaTopics";
import { Resident, type SelfSay } from "./Resident";
import { TalkPanel } from "./TalkPanel";
import { PlazaOverview, TopicCards, type Circle } from "./PlazaDigest";
import { TopicRug, TopicSign } from "./TopicSign";
import { STRIP_HEIGHT, VoiceStrip, type StripItem } from "./VoiceStrip";
import { isEnglish, t } from "@/i18n";

export type PlazaSource = {
  /** フィードの id（変わったら顔ぶれを選び直す） */
  key: string;
  /** フォローの人の広場か、日本語のリレーの人の広場か（上の切り替え・既読の印に使う） */
  kind: "follow" | "japanese";
  /** 「フォロー」など。広場の名前に使う */
  label: string;
  events: NDKEvent[];
  /** 最初の読み込みが終わったか */
  ready: boolean;
  /**
   * 反応の数を、広場に出ている投稿の分だけ聞く（useNoteFeed の statsByView）。渡すと、フィードの全部（150〜300 件）の数は聞かない
   */
  statsByView?: (getWindow: () => string[]) => () => void;
};

type EmptyAction = { label: string; icon: IconName; onPress: () => void };

type Props = {
  source: PlazaSource;
  emptyText: string;
  emptyAction?: EmptyAction;
  emptySecondary?: EmptyAction;
};

/** 広場に住む人の数（スマホ・広い画面） */
const PEOPLE = 16;
const PEOPLE_WIDE = 20;
/** 吹き出しにするかもしれない人（いまいる人のほか、新しく話した順にこれだけ。署名を確かめるのはこの人たちの投稿だけ） */
const CANDIDATE_AUTHORS = 36;
/** 話の輪に入っていない人の吹き出しを、一度に出す数（輪で話している人の分は別） */
const BUBBLES = 4;
const BUBBLES_WIDE = 7;
/** 話の輪の数・1 つの輪の人数（スマホ・広い画面） */
const GROUPS = 4;
const GROUPS_WIDE = 6;
const GROUP_SIZE = 5;
const GROUP_SIZE_WIDE = 6;
/** 話の輪を組み替えるのは、この間をあけて（新着のたびに人が歩き回らないように） */
const REGROUP_MS = 20_000;
/** 話の輪で、1 人が話す長さ（次の人に順番が回る） */
const SPEAK_MS = 4200;
/** 会話のパネルを右の列にする広さと、右の列の幅・下からのシートの高さ（広場の高さに対して） */
const SIDE_PANEL_WIDTH = 760;
const SIDE_PANEL = 360;
const PANEL_SHARE = 0.62;
const TICK_MS = 700;
/** 話の輪に集まる人の数 */
const RING = 4;
/** 新しく来た・新しく話した人に「NEW」を付けておく時間 */
const FRESH_MS = 25_000;
/** 広場を開いた時刻より、これだけ前に書かれた投稿までは「新しく話した」とみなす（時計のずれ） */
const FRESH_SKEW_SEC = 60;
/** 「いまの声」から選んだ投稿を、吹き出しに出しておく時間 */
const FOCUS_MS = 9000;
/** 返信しに歩いてきた人が、そこにいる時間 */
const VISIT_MS = 9000;
/** リアクションの札を、何もしなければ閉じるまで */
const PEEK_MS = 10_000;
/** いまの声に並べる数 */
const STRIP_MAX = 30;

type PlazaSnapshot = ReturnType<typeof usePlaza.getState>;

/** 札・返信の訪問で止めていた人を、元の動き（話の輪・ぶらぶら）に戻す。止めていなければ null */
function restoredBody(s: PlazaSnapshot, pk: string, t: number): Body | null {
  const b = s.bodies[pk];
  if (!b || (b.mode !== "held" && b.mode !== "gather")) return null;
  return s.circle[pk] ? { ...b, mode: "group" } : { ...b, mode: "wander", nextMoveAt: t + 1200 + Math.random() * 2500 };
}

const SEASON_EMOJI: Record<Season, string> = { spring: "🌸", summer: "🎐", autumn: "🍁", winter: "⛄" };
/** 季節の説明（出すところで t() を通す） */
const SEASON_HINT: Record<Season, string> = {
  spring: "春の広場です。桜が咲いて、花びらが舞っています", // i18n-ignore
  summer: "夏の広場です。風鈴とひまわり。7/15 からの夕方は夏祭りになります", // i18n-ignore
  autumn: "秋の広場です。紅葉とすすき、お月見だんご", // i18n-ignore
  winter: "冬の広場です。雪が降って、こたつでねこが丸くなっています", // i18n-ignore
};

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

function newBody(p: Point, patch: Partial<Body> = {}): Body {
  return { ...p, dur: 0, facing: 1, walking: false, arriveAt: 0, nextMoveAt: Date.now() + 800 + Math.random() * 4000, mode: "wander", ...patch };
}

/** 広場の上に重ねる小さな札。dot は話の輪の色 */
function Chip({
  icon,
  label,
  onPress,
  tone = "fg",
  hint,
  dot,
  a11yLabel,
}: {
  icon: IconName;
  label: string;
  onPress?: () => void;
  tone?: "fg" | "accent" | "hot";
  hint?: string;
  dot?: string;
  /** 読み上げの名前（見える文と違うとき） */
  a11yLabel?: string;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole={onPress ? "button" : "text"}
      accessibilityLabel={a11yLabel ?? label}
      accessibilityHint={hint}
      onPress={onPress}
      disabled={!onPress}
      className="min-h-[32px] flex-row items-center gap-[6px] rounded-full px-[11px]"
      style={{ backgroundColor: withAlpha(colors.panel, 0.92), borderWidth: dot ? 2 : 1, borderColor: dot ?? colors.line }}
    >
      {dot ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: dot }} /> : null}
      <Icon name={icon} size={14} tone={tone} weight={2.3} />
      <Txt tone={tone} className="text-[12px] font-bold" numberOfLines={1}>
        {label}
      </Txt>
    </Pressable>
  );
}

/** 広場に集まる人の切り替え（フォロー・日本語） */
function SourceSwitch({ kind }: { kind: PlazaSource["kind"] }) {
  const { colors } = useTheme();
  const item = (k: PlazaSource["kind"], label: string) => {
    const on = kind === k;
    return (
      <Pressable
        key={k}
        accessibilityRole="button"
        accessibilityLabel={t("広場：{name}", { name: label })}
        accessibilityState={{ selected: on }}
        hitSlop={4}
        onPress={() => {
          if (on) return;
          feedback.tap();
          usePrefs.getState().setPlazaSource(k);
        }}
        className={`h-[26px] items-center justify-center rounded-full px-[10px] ${on ? "bg-accent" : ""}`}
      >
        <Txt tone={on ? undefined : "sub"} className="text-[12px] font-bold" maxFontSizeMultiplier={1.15} style={on ? { color: colors.panel } : undefined}>
          {label}
        </Txt>
      </Pressable>
    );
  };
  return (
    <View
      className="h-[32px] flex-row items-center gap-[2px] rounded-full px-[3px]"
      style={{ backgroundColor: withAlpha(colors.panel, 0.92), borderWidth: 1, borderColor: colors.line }}
    >
      {/* フォローは英語では Following。言葉の名前（日本語）はそのまま */}
      {item("follow", isEnglish() ? t("フォロー中") : t("フォロー"))}
      {item("japanese", "日本語" /* i18n-ignore */)}
    </View>
  );
}

/** 上の丸いボタン（アイコンだけ） */
function RoundButton({
  icon,
  label,
  onPress,
  on = false,
  hot = false,
  badge,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  on?: boolean;
  /** 困っていること（つながっていない）を知らせる赤い縁 */
  hot?: boolean;
  badge?: number;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={4}
      className="h-[32px] w-[32px] items-center justify-center rounded-full"
      style={{ backgroundColor: on ? colors.accent : withAlpha(colors.panel, 0.92), borderWidth: hot ? 2 : 1, borderColor: on ? colors.accent : hot ? colors.hot : colors.line }}
    >
      <Icon name={icon} size={16} tone={on ? undefined : hot ? "hot" : "fg"} color={on ? colors.panel : undefined} weight={2.3} />
      {badge ? (
        <View
          pointerEvents="none"
          style={{ position: "absolute", right: -4, top: -4, minWidth: 16, height: 16, borderRadius: 8, paddingHorizontal: 3, alignItems: "center", justifyContent: "center", backgroundColor: on ? colors.panel : colors.accent }}
        >
          <Txt className="text-[9.5px] font-extrabold" maxFontSizeMultiplier={1} style={{ lineHeight: 12, color: on ? colors.accent : colors.panel }}>
            {badge}
          </Txt>
        </View>
      ) : null}
    </Pressable>
  );
}

export function Plaza({ source, emptyText, emptyAction, emptySecondary }: Props) {
  countRender("Plaza");
  const { colors } = useTheme();
  const me = useAccount((s) => s.pubkey);
  const visible = useMuteFilter();
  const reduced = useReducedMotion();
  const online = useAnyRelayConnected();
  const now = useNow();
  // 季節（日本時間）・時刻の帯・縁日（7/15〜8/31 の夕方から）。広場の時計は確かめのときだけ変えられる（plazaDate）
  const date = plazaDate(now);
  const tod = timeOfDay(date);
  const season = seasonAt(date);
  const festival = isFestival(date);
  const newYear = isNewYear(date);
  const myOutfit = usePrefs((s) => s.plazaOutfit);
  const canSign = useCanSign();
  const [view, setView] = useState({ w: 0, h: 0 });
  const wideView = view.w >= 700;
  const sidePanel = view.w >= SIDE_PANEL_WIDTH;
  const max = wideView ? PEOPLE_WIDE : PEOPLE;

  // ほかの画面を開いているあいだ・アプリが裏にあるあいだは、歩くのも足踏みも止める
  const [focused, setFocused] = useState(true);
  const [appActive, setAppActive] = useState(AppState.currentState !== "background");
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  useEffect(() => {
    const sub = AppState.addEventListener("change", (st) => setAppActive(st === "active"));
    return () => sub.remove();
  }, []);
  const active = focused && appActive;

  // 人の名前・アイコンと一緒に吹き出しにするので、署名を確かめた投稿だけを出す。ホームの投稿は出すときに確かめる
  // （verifyShown.ts）ので、吹き出しにするかもしれないもの（人ごとに新しい 5 つ）だけを確かめに回す
  const residentsNow = usePlaza((s) => s.residents);
  const candidates = useMemo(
    () => spokenCandidates(source.events.filter(visible), new Set([...residentsNow, ...(me ? [me] : [])]), CANDIDATE_AUTHORS),
    [source.events, visible, residentsNow, me],
  );
  const events = useVerifiedOnly(candidates);
  const voices = useMemo(() => voicesOf(events, me), [events, me]);
  const myLatest = useMemo(() => events.find((e) => e.pubkey === me && isSpoken(e)), [events, me]);

  const [talk, setTalk] = useState<{ pubkey: string | null } | null>(null);
  const [approach, setApproach] = useState<string | null>(null);
  const [say, setSay] = useState<SelfSay | null>(null);
  // 広場のようす（話題ごとに、だれが何を書いたかの一覧）と、上の話題のカードをたたむか
  const [overview, setOverview] = useState(false);
  // 話題のカードは、広い画面では初めから出し、スマホでは広場を広く見せるためにたたんでおく（上の 💬 で出す）
  const [cardsPref, setCardsOpen] = useState<boolean | null>(null);
  const cardsOpen = cardsPref ?? wideView;
  // 下の「いまの声」から選んだ投稿（その人の吹き出しにしばらく出す）
  const [focus, setFocus] = useState<{ pubkey: string; post: NDKEvent } | null>(null);
  const peek = usePlaza((s) => s.peek);
  // 広場を開いた時刻（秒）。これより後に書いた人だけを「新しく来た」とする（開いた直後に読み込みが続いて届く人には付けない）
  const [openedAt] = useState(() => Math.floor(Date.now() / 1000));
  const talkWith = talk?.pubkey ?? approach;

  const world = useMemo(() => makeWorld(view.w, view.h, max), [view.w, view.h, max]);
  const residents = usePlaza((s) => s.residents);
  const groups = usePlaza((s) => s.groups);
  const spotOf = usePlaza((s) => s.spotOf);

  // 顔ぶれ・話の輪・持ち場・体（いる場所）を決めて、広場の置き場（usePlaza）に入れる。
  // 前の顔ぶれを土台に少しずつ変える（新着のたびに全員が入れ替わらない）。初めての顔ぶれはその場に、あとから来た人は広場の端から歩いてくる。
  // 同じ話題の人は話の輪（plazaTopics）の弧に立つ。輪の組み替えは REGROUP_MS ごと（それより早い変化は、時間が来てから）
  const residentsRef = useRef<string[]>([]);
  const lastSwapRef = useRef(0);
  const sourceRef = useRef(source.key);
  const slotsRef = useRef(new Map<string, number>());
  const placedWorld = useRef<typeof world | null>(null);
  const latestRef = useRef(new Map<string, number>());
  const groupsRef = useRef<PlazaGroup[]>([]);
  const groupAtRef = useRef(0);
  const spotsRef = useRef(new Map<string, number>());
  const [regroupAt, setRegroupAt] = useState(0);
  useEffect(() => {
    if (view.w === 0) return;
    if (sourceRef.current !== source.key) {
      sourceRef.current = source.key;
      residentsRef.current = [];
      slotsRef.current = new Map();
      groupsRef.current = [];
      spotsRef.current = new Map();
    }
    const latest = new Map([...voices.values()].map((v) => [v.pubkey, v.latestAt]));
    latestRef.current = latest;
    const t = Date.now();
    const picked = pickResidents(residentsRef.current, latest, max, t, lastSwapRef.current, talkWith);
    if (picked.swapped) lastSwapRef.current = t;
    const list = same(picked.list, residentsRef.current) ? residentsRef.current : picked.list;
    residentsRef.current = list;

    // 話の輪
    const maxGroups = Math.min(world.spots.length, wideView ? GROUPS_WIDE : GROUPS);
    const next = groupTopics(topicCandidates(voices, list), groupsRef.current, maxGroups, wideView ? GROUP_SIZE_WIDE : GROUP_SIZE);
    let groupList = pruneGroups(groupsRef.current, list);
    let timer: ReturnType<typeof setTimeout> | null = null;
    if (!sameGroups(next, groupList)) {
      const wait = REGROUP_MS - (t - groupAtRef.current);
      // 人が加わるだけ・新しい輪ができるだけなら、すぐ。輪をほどく・人が移るときは、間をあけてから
      if (groupList.length === 0 || wait <= 0 || onlyGrows(next, groupList)) {
        groupList = next;
        groupAtRef.current = t;
      } else {
        // 組み替えは時間が来てから（新着が来なくても、そのときにもう一度ここを通す）
        timer = setTimeout(() => setRegroupAt(Date.now()), wait + 50);
      }
    } else {
      // 同じ輪のまま、吹き出しにする投稿だけ新しいものに
      const fresh = new Map(next.map((g) => [g.key, g]));
      groupList = groupList.map((g) => ({ ...g, posts: fresh.get(g.key)?.posts ?? g.posts }));
    }
    groupsRef.current = groupList;
    const spots = assignSpots(groupList, spotsRef.current, maxGroups);
    spotsRef.current = spots;
    const circle: Record<string, { key: string; color: string }> = {};
    const homes: Record<string, Point> = {};
    for (const g of groupList) {
      const s = spots.get(g.key);
      if (s === undefined) continue;
      arcPositions(world.spots[s], g.members.length, world).forEach((pos, i) => {
        homes[g.members[i]] = pos;
        circle[g.members[i]] = { key: g.key, color: GROUP_COLORS[s % GROUP_COLORS.length] };
      });
    }
    const loners = list.filter((pk) => !circle[pk]);
    const slots = assignSlots(slotsRef.current, loners, world.slots);
    slotsRef.current = slots;
    for (const [pk, k] of slots) homes[pk] = world.slots[k];

    const resized = placedWorld.current !== null && placedWorld.current !== world;
    const first = placedWorld.current === null;
    placedWorld.current = world;
    const arrivals: string[] = [];
    usePlaza.setState((s) => {
      const bodies: Record<string, Body> = {};
      for (const [pk, home] of Object.entries(homes)) {
        const prev = s.bodies[pk];
        const inCircle = !!circle[pk];
        const center = inCircle ? world.spots[spots.get(circle[pk].key) ?? 0] : null;
        const facing: 1 | -1 = center ? (home.x <= center.x ? 1 : -1) : home.x < world.width / 2 ? 1 : -1;
        if (prev && !resized) {
          // 自分と話している人はそのまま（会話を閉じたら輪に戻る）。輪に入った人・抜けた人は、歩いて移る（ぶらぶら歩くタイマーが動かす）
          if (prev.mode === "held" || prev.mode === "gather") bodies[pk] = prev;
          else if (inCircle) bodies[pk] = prev.mode === "group" ? prev : { ...prev, mode: "group" };
          else bodies[pk] = prev.mode === "group" ? { ...prev, mode: "wander", nextMoveAt: t + 300 } : prev;
        } else if (prev || first) bodies[pk] = newBody(home, { facing, mode: inCircle ? "group" : "wander" });
        else {
          // あとから来た人は、広場の端（近いほう）から入ってくる。名札に「NEW」
          bodies[pk] = newBody({ x: home.x < world.width / 2 ? 30 : world.width - 30, y: home.y }, { nextMoveAt: t + 2500, mode: inCircle ? "group" : "wander" });
          arrivals.push(pk);
        }
      }
      if (me) bodies[me] = s.bodies[me] && !resized ? s.bodies[me] : newBody(world.start, { nextMoveAt: Infinity });
      const newcomers = arrivals.filter((pk) => (latest.get(pk) ?? 0) >= openedAt - FRESH_SKEW_SEC);
      const fresh = newcomers.length > 0 ? { ...s.fresh, ...Object.fromEntries(newcomers.map((pk) => [pk, t + FRESH_MS])) } : s.fresh;
      return { residents: list, homes, world, bodies, groups: groupList, spotOf: Object.fromEntries(spots), circle, fresh };
    });
    // 入ってきた人は、端に描かれてから持ち場まで歩く（話の輪の人は、ぶらぶら歩くタイマーが輪へ歩かせる）。
    // 作り直しで取り消さない（そのときの体を見て動かすので、遅れて動いても困らない）
    if (arrivals.length > 0)
      setTimeout(() => {
          const st = usePlaza.getState();
          for (const pk of arrivals) {
            const b = st.bodies[pk];
            const home = st.homes[pk];
            if (!b || !home || b.mode !== "wander") continue;
            const dur = reduced ? 0 : walkMs(b, home, WANDER_SPEED * 1.8);
            moveBody(pk, home, dur, { nextMoveAt: Date.now() + dur + 3000 + Math.random() * 5000 });
          }
        }, 80);
    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [voices, max, talkWith, source.key, world, wideView, me, view.w, regroupAt, reduced, openedAt]);

  // 広場を離れたら、体と演出を片づける
  useEffect(() => resetPlaza, []);

  // 新しく話した人は、小さくジャンプする
  const lastPost = useRef(new Map<string, string>());
  useEffect(() => {
    const seen = lastPost.current;
    const firstRound = seen.size === 0;
    const spoke: string[] = [];
    for (const pk of residents) {
      const post = voices.get(pk)?.posts[0];
      if (!post?.id) continue;
      // 読み込みが続いて前の投稿が届いただけのときは跳ねない（開いたあとに書かれたものだけ）
      if (!firstRound && seen.has(pk) && seen.get(pk) !== post.id && active && (post.created_at ?? 0) >= openedAt - FRESH_SKEW_SEC) {
        playFx(pk, "hop");
        spoke.push(pk);
      }
      seen.set(pk, post.id);
    }
    if (spoke.length > 0) {
      const until = Date.now() + FRESH_MS;
      usePlaza.setState((s) => ({ fresh: { ...s.fresh, ...Object.fromEntries(spoke.map((pk) => [pk, until])) } }));
    }
  }, [residents, voices, active, openedAt]);

  // ぶらぶら歩く・着いたら止まる・吹き出しの重なりを直す（1 つのタイマーで、全員の分をまとめて）
  const talkRef = useRef<string | null>(null);
  const focusRef = useRef<string | null>(null);
  // 話の輪ごとの、いま話している人と、次の人に替わる時刻
  const speakerRef = useRef(new Map<string, { pk: string; until: number }>());
  useEffect(() => {
    talkRef.current = talkWith;
  }, [talkWith]);
  useEffect(() => {
    focusRef.current = focus?.pubkey ?? null;
  }, [focus]);
  useEffect(() => {
    if (!active || view.w === 0) return;
    const tick = () => {
      const st = usePlaza.getState();
      const w = st.world;
      if (!w) return;
      const t = Date.now();
      let bodies = st.bodies;
      let changed = false;
      const put = (pk: string, b: Body) => {
        if (!changed) bodies = { ...bodies };
        changed = true;
        bodies[pk] = b;
      };
      const centerOf = (pk: string) => {
        const c = st.circle[pk];
        const k = c ? st.spotOf[c.key] : undefined;
        return k === undefined ? null : w.spots[k];
      };
      // 着いたら止まる（話の輪の人は、輪のまんなかを向く）
      for (const [pk, b] of Object.entries(st.bodies)) {
        if (!b.walking || b.arriveAt > t) continue;
        const c = b.mode === "group" ? centerOf(pk) : null;
        put(pk, { ...b, walking: false, ...(c && Math.abs(c.x - b.x) > 4 ? { facing: c.x > b.x ? 1 : -1 } : {}) });
      }
      // 話の輪に入った人は、輪の立つところへ歩く（自分と話していた人も、会話を閉じたらここで戻る）
      for (const pk of Object.keys(st.circle)) {
        const b = bodies[pk];
        const home = st.homes[pk];
        if (!b || !home || b.mode !== "group" || b.walking || dist(b, home) < 3) continue;
        const dur = reduced ? 0 : walkMs(b, home, WANDER_SPEED * 1.8);
        put(pk, { ...b, ...home, dur, walking: dur > 0, arriveAt: t + dur, facing: Math.abs(home.x - b.x) < 2 ? b.facing : home.x > b.x ? 1 : -1 });
      }
      const people = Object.entries(st.homes);
      if (!reduced) {
        const start = Math.floor(Math.random() * Math.max(1, people.length));
        let moved = 0;
        for (let k = 0; k < people.length && moved < 2; k++) {
          const [pk, home] = people[(start + k) % people.length];
          const b = bodies[pk];
          if (!b || b.mode !== "wander" || b.walking || b.nextMoveAt > t || Math.random() < 0.4) continue;
          const to = wanderTarget(home, w, Math.random);
          const dur = walkMs(b, to, WANDER_SPEED);
          put(pk, { ...b, ...to, dur, facing: to.x >= b.x ? 1 : -1, walking: true, arriveAt: t + dur, nextMoveAt: t + dur + 2500 + Math.random() * 6500 });
          moved++;
        }
      }
      // 話の輪：1 人ずつ順に話す。話す人は輪のまんなかを、聞いている人は話す人を向き、ときどきうなずく
      const speaking: Point[] = [];
      const speakers = new Set<string>();
      const speakingNow: Record<string, string> = {};
      for (const g of st.groups) {
        const k = st.spotOf[g.key];
        if (k === undefined) continue;
        const center = w.spots[k];
        const here = g.members.filter((pk) => bodies[pk]?.mode === "group" && !bodies[pk].walking);
        if (here.length === 0) continue;
        let cur = speakerRef.current.get(g.key);
        if (!cur || !here.includes(cur.pk) || t >= cur.until) {
          const from = cur ? g.members.indexOf(cur.pk) : Math.floor(Math.random() * g.members.length);
          const nextPk = g.members.map((_, i) => g.members[(from + 1 + i) % g.members.length]).find((pk) => here.includes(pk)) ?? here[0];
          cur = { pk: nextPk, until: t + SPEAK_MS + Math.random() * 1600 };
          speakerRef.current.set(g.key, cur);
          const speaker = bodies[nextPk];
          for (const pk of here) {
            const b = bodies[pk];
            const target = pk === nextPk ? center : speaker;
            if (Math.abs(target.x - b.x) < 4) continue;
            const facing: 1 | -1 = target.x > b.x ? 1 : -1;
            if (facing !== b.facing) put(pk, { ...b, facing });
          }
          if (!reduced) {
            playFx(nextPk, "hop");
            const listeners = here.filter((pk) => pk !== nextPk);
            if (listeners.length > 0) playFx(listeners[Math.floor(Math.random() * listeners.length)], "nod");
          }
        }
        speakers.add(cur.pk);
        speaking.push(bodies[cur.pk]);
        speakingNow[g.key] = cur.pk;
      }
      for (const key of speakerRef.current.keys()) if (!st.groups.some((g) => g.key === key)) speakerRef.current.delete(key);
      const speakingChanged =
        Object.keys(speakingNow).length !== Object.keys(st.speaking).length || Object.entries(speakingNow).some(([k, pk]) => st.speaking[k] !== pk);
      // 吹き出し：話の輪で話している人はいつも（頭の上の小さな印。言葉は輪の看板に出す）。ほかの人は、新しく話した人から重ならないものだけ
      const items = people
        .filter(([pk]) => bodies[pk] && !(st.circle[pk] && bodies[pk].mode === "group"))
        .map(([pk]) => ({
          key: pk,
          x: bodies[pk].x,
          y: bodies[pk].y,
          at: latestRef.current.get(pk) ?? 0,
          // 話しかけている人・いまの声から選んだ人・新しく来た（話した）人は、重なっても先に出す
          pinned: pk === talkRef.current || pk === focusRef.current || (st.fresh[pk] ?? 0) > t,
        }));
      const picked = chooseBubbles(items, w.width >= 700 ? BUBBLES_WIDE : BUBBLES, speaking);
      for (const pk of speakers) picked.add(pk);
      if (focusRef.current && bodies[focusRef.current]) picked.add(focusRef.current);
      const shownChanged = picked.size !== Object.keys(st.shown).length || [...picked].some((k) => !st.shown[k]);
      // 「NEW」の印は、時間が来たら外す
      const stale = Object.keys(st.fresh).filter((k) => st.fresh[k] <= t);
      if (changed || shownChanged || speakingChanged || stale.length > 0)
        usePlaza.setState({
          bodies,
          ...(shownChanged ? { shown: Object.fromEntries([...picked].map((k) => [k, true as const])) } : {}),
          ...(speakingChanged ? { speaking: speakingNow } : {}),
          ...(stale.length > 0 ? { fresh: Object.fromEntries(Object.entries(st.fresh).filter(([, until]) => until > t)) } : {}),
        });
    };
    tick();
    const id = setInterval(tick, TICK_MS);
    return () => clearInterval(id);
  }, [active, reduced, view.w]);

  // カメラ：自分が歩くときは、行き先が見えるところへすべらせる
  const outer = useRef<ScrollView>(null);
  const inner = useRef<ScrollView>(null);
  // いま見ている広場の位置（札が画面の外・下の帯の裏に出ないように見る）
  const scrollAt = useRef({ x: 0, y: 0 });
  const viewRef = useRef(view);
  useEffect(() => {
    viewRef.current = view;
  }, [view]);
  // 会話のパネルを開いているあいだは、広場の下（右の列なら右）に、パネルの大きさだけ余白を足す。
  // 足さないと、広場の端のほうにいる人に話しかけたとき、2 人がパネルの下に隠れたまま、カメラをそれ以上すべらせられない
  const [cameraTick, setCameraTick] = useState(0);
  const cameraGoal = useRef<Point | null>(null);
  const padRef = useRef({ bottom: 0, right: 0 });
  const centerOn = useCallback(
    (p: Point, animated = true, panel = false) => {
      const v = viewRef.current;
      const w = usePlaza.getState().world;
      if (!w) return;
      const visH = panel && !sidePanel ? v.h * (1 - PANEL_SHARE) : v.h;
      const visW = panel && sidePanel ? v.w - SIDE_PANEL : v.w;
      const clamp = (n: number, hi: number) => Math.max(0, Math.min(Math.max(0, hi), n));
      outer.current?.scrollTo({ y: clamp(p.y - visH / 2 - 30, w.height + padRef.current.bottom - v.h), animated });
      inner.current?.scrollTo({ x: clamp(p.x - visW / 2, w.width + padRef.current.right - v.w), animated });
    },
    [sidePanel],
  );
  const centered = useRef(false);
  useEffect(() => {
    if (view.w === 0 || centered.current) return;
    // ScrollView の中身の大きさが決まってから。開いた直後は広さが何度か変わる（上のけむりの列をたたむなど）ので、
    // 動かし終えてから「済んだ」にする（先に済んだにすると、作り直しで取り消されたまま左上を見せていた）
    const id = setTimeout(() => {
      if (!usePlaza.getState().world) return;
      centerOn(world.view, false);
      centered.current = true;
    }, 60);
    return () => clearTimeout(id);
  }, [view.w, view.h, world, residents.length, centerOn]);

  // 話しかけていた相手・自分との会話に集まった人を、元に戻す（話題の輪にいた人は輪へ、ほかの人はぶらぶら歩くのに）
  const release = useCallback((except?: string | null) => {
    const t = Date.now();
    usePlaza.setState((s) => {
      let bodies = s.bodies;
      for (const [pk, b] of Object.entries(s.bodies)) {
        if (b.mode === "wander" || b.mode === "group" || pk === except) continue;
        if (bodies === s.bodies) bodies = { ...s.bodies };
        bodies[pk] = s.circle[pk] ? { ...b, mode: "group" } : { ...b, mode: "wander", nextMoveAt: t + 1200 + Math.random() * 2500 };
      }
      return bodies === s.bodies ? s : { bodies };
    });
  }, []);

  const approachTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const gatherTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const visitTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  useEffect(
    () => () => {
      if (approachTimer.current) clearTimeout(approachTimer.current);
      gatherTimers.current.forEach(clearTimeout);
      visitTimers.current.forEach(clearTimeout);
    },
    [],
  );

  // 既読の印（いまの声）。人の操作から読むものは ref で持つ（人の部品に渡す関数を、描くたびに作り直さない）
  const readKey = plazaReadKey(me, source.kind);
  const readMark = usePlazaRead(readKey);
  const readKeyRef = useRef(readKey);
  const voicesRef = useRef(voices);
  const canSignRef = useRef(canSign);
  useEffect(() => {
    readKeyRef.current = readKey;
    voicesRef.current = voices;
    canSignRef.current = canSign;
  }, [readKey, voices, canSign]);

  /** リアクションの札を閉じる（札のために止めていた人は、元の動きに戻す。話しかけている相手はそのまま） */
  const closePeek = useCallback(() => {
    usePlaza.setState((s) => {
      if (!s.peek) return s;
      const pk = s.peek;
      const back = pk !== talkRef.current ? restoredBody(s, pk, Date.now()) : null;
      return { peek: null, ...(back ? { bodies: { ...s.bodies, [pk]: back } } : {}) };
    });
  }, []);

  /** 人を押した：自分がそこまで歩いて、着いたら向かい合って会話を開く。自分を押したら、広場で話す */
  const goTalk = useCallback(
    (pk: string) => {
      if (approachTimer.current) clearTimeout(approachTimer.current);
      gatherTimers.current.forEach(clearTimeout);
      feedback.tap();
      usePlaza.setState({ peek: null });
      // 話しかけた人の投稿は、読んだことにする（いまの声の印を消す）
      const posts = pk === me ? undefined : voicesRef.current.get(pk)?.posts;
      if (posts?.length) markPlazaRead(readKeyRef.current, posts.map((e) => e.id));
      if (pk === me || !me) {
        release();
        setApproach(null);
        if (me) playFx(me, "hop");
        setTalk(pk === me ? { pubkey: null } : { pubkey: pk });
        return;
      }
      release(pk);
      const st = usePlaza.getState();
      const self = st.bodies[me];
      const other = st.bodies[pk];
      if (!self || !other) return;
      usePlaza.setState((s) => ({ bodies: { ...s.bodies, [pk]: { ...s.bodies[pk], mode: "held" } } }));
      const w = st.world;
      if (!w) return;
      const spot = talkSpot(self, other, w);
      const dur = reduced ? 0 : walkMs(self, spot, SELF_SPEED);
      moveBody(me, spot, dur, { mode: "held" });
      setTalk(null);
      setApproach(pk);
      // パネルの分の余白ができてから、2 人が見えるところへすべらせる（下の effect）
      cameraGoal.current = { x: (spot.x + other.x) / 2, y: spot.y };
      setCameraTick((n) => n + 1);
      approachTimer.current = setTimeout(() => {
        approachTimer.current = null;
        faceToward(me, other);
        faceToward(pk, spot);
        playFx(pk, "talk");
        setApproach(null);
        setTalk({ pubkey: pk });
      }, dur + 60);
    },
    [me, reduced, release],
  );

  /** 人の体を押した：ほかの人ならリアクションの札を開く（もう一度押すと閉じる）。自分なら広場で話す */
  const onPressResident = useCallback(
    (pk: string) => {
      if (pk === me || !me) return goTalk(pk);
      feedback.tap();
      usePlaza.setState((s) => {
        if (s.peek === pk) {
          const back = pk !== talkRef.current ? restoredBody(s, pk, Date.now()) : null;
          return { peek: null, ...(back ? { bodies: { ...s.bodies, [pk]: back } } : {}) };
        }
        let bodies = s.bodies;
        const t = Date.now();
        // 前に開いていた人は元に戻し、押した人はその場で止める（札のボタンが逃げないように）
        if (s.peek && s.peek !== talkRef.current) {
          const back = restoredBody(s, s.peek, t);
          if (back) bodies = { ...bodies, [s.peek]: back };
        }
        const b = bodies[pk];
        if (b && b.mode !== "held") bodies = { ...bodies, [pk]: { ...b, mode: "held" } };
        return { peek: pk, bodies };
      });
      // 札（足もとの下に出る）が画面の外・下の帯の裏になるときは、その人が見えるところへすべらせる
      const b = usePlaza.getState().bodies[pk];
      const v = viewRef.current;
      if (b && usePlaza.getState().peek === pk) {
        const sx = b.x - scrollAt.current.x;
        const sy = b.y - scrollAt.current.y;
        if (sy - 150 < 50 || sy + 90 > v.h - (STRIP_HEIGHT + 24) || sx < 110 || sx > v.w - 110) centerOn({ x: b.x, y: b.y - 20 }, !reduced, !!talkRef.current);
      }
    },
    [me, goTalk, centerOn, reduced],
  );

  /** 札のリアクション：その人の吹き出しの投稿に付ける（付けていたら取り消す） */
  const postOfRef = useRef(new Map<string, NDKEvent>());
  const onReact = useCallback(
    (pk: string, content: string) => {
      const post = postOfRef.current.get(pk);
      closePeek();
      if (!post) return;
      if (!canSignRef.current) return explainReadonly();
      const label = reactionLabel(content);
      const mine = useStatsStore.getState().byId[post.id]?.mine ?? {};
      markPlazaRead(readKeyRef.current, [post.id]);
      if (Object.hasOwn(mine, label)) {
        feedback.pop(false);
        runAction(() => unreact(post, label), null);
      } else {
        feedback.pop(true);
        // 届いたら、その人のまわりに出す（lib/plazaFx。押した瞬間には出さない）
        runAction(() => reactTo(post, content), null);
      }
    },
    [closePeek],
  );

  // 札は、何もしなければしばらくで閉じる
  useEffect(() => {
    if (!peek) return;
    const id = setTimeout(closePeek, PEEK_MS);
    return () => clearTimeout(id);
  }, [peek, closePeek]);

  const closeTalk = useCallback(() => {
    if (approachTimer.current) clearTimeout(approachTimer.current);
    approachTimer.current = null;
    gatherTimers.current.forEach(clearTimeout);
    setTalk(null);
    setApproach(null);
    release();
  }, [release]);

  // 会話を開いているあいだは、Android の戻るボタン・パソコンの Esc で会話だけを閉じる（下の画面には戻らない）
  const talking = !!talk || !!approach;
  const padBottom = talking && !sidePanel ? Math.round(view.h * PANEL_SHARE) : 0;
  const padRight = talking && sidePanel ? SIDE_PANEL : 0;
  useEffect(() => {
    padRef.current = { bottom: padBottom, right: padRight };
  }, [padBottom, padRight]);
  useEffect(() => {
    const goal = cameraGoal.current;
    if (!goal) return;
    cameraGoal.current = null;
    centerOn(goal, !reduced, true);
  }, [cameraTick, padBottom, padRight, centerOn, reduced]);
  useOverlayOpen(talking);
  useOverlayOpen(overview);
  useScreenWebKeys(
    (e) => {
      if (e.key !== "Escape") return;
      if (usePlaza.getState().peek) return closePeek(), true;
      if (overview) return setOverview(false), true;
      if (!talking) return;
      closeTalk();
      return true;
    },
    { whileTyping: true },
  );
  useEffect(() => {
    if (!overview || !focused) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      setOverview(false);
      return true;
    });
    return () => sub.remove();
  }, [overview, focused]);
  useEffect(() => {
    if (!peek || !focused) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      closePeek();
      return true;
    });
    return () => sub.remove();
  }, [peek, focused, closePeek]);
  useEffect(() => {
    if (!talking || !focused) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      closeTalk();
      return true;
    });
    return () => sub.remove();
  }, [talking, focused, closeTalk]);

  /** 広場の地面を押した：自分がそこへ歩く（話していたら終える） */
  const walkTo = useCallback(
    (e: GestureResponderEvent) => {
      if (!me) return;
      // Web 版はブラウザのクリックがそのまま届くので、locationX の代わりに offsetX（押したものの左上からの位置）を読む
      const ev = e.nativeEvent as GestureResponderEvent["nativeEvent"] & { offsetX?: number; offsetY?: number };
      const locationX = Number.isFinite(ev.locationX) ? ev.locationX : (ev.offsetX ?? NaN);
      const locationY = Number.isFinite(ev.locationY) ? ev.locationY : (ev.offsetY ?? NaN);
      if (!Number.isFinite(locationX) || !Number.isFinite(locationY)) return;
      // 札を開いていたら、閉じるだけ（歩かない）
      if (usePlaza.getState().peek) return closePeek();
      closeTalk();
      const { bodies, world: w } = usePlaza.getState();
      const self = bodies[me];
      if (!self || !w) return;
      const to = clampToGround({ x: locationX, y: locationY }, w);
      moveBody(me, to, reduced ? 0 : walkMs(self, to, SELF_SPEED), { mode: "wander" });
    },
    [me, reduced, closeTalk, closePeek],
  );

  // 会話に返信している人が広場にいれば、相手のまわりに集まって輪になる
  const onParticipants = useCallback(
    (pubkeys: string[]) => {
      const center = talk?.pubkey;
      if (!center || !me) return;
      gatherTimers.current.forEach(clearTimeout);
      gatherTimers.current = [];
      const st = usePlaza.getState();
      const c = st.bodies[center];
      const self = st.bodies[me];
      if (!c || !self || !st.world) return;
      const who = pubkeys.filter((pk) => pk !== center && st.homes[pk] && st.bodies[pk]).slice(0, RING);
      const spots = ringAround(c, who.length, self, st.world);
      who.forEach((pk, i) => {
        const b = usePlaza.getState().bodies[pk];
        if (!b) return;
        const dur = reduced ? 0 : walkMs(b, spots[i], WANDER_SPEED * 2);
        moveBody(pk, spots[i], dur, { mode: "gather" });
        gatherTimers.current.push(setTimeout(() => faceToward(pk, c), dur + 60));
      });
      // 話の中心の人は、自分と話の輪の人のほうを順に見る（いまは自分）
      faceToward(center, self);
    },
    [talk?.pubkey, me, reduced],
  );

  // リアクション・Zap が送れたら、その人のまわりに ♥ と ⚡（ほかの画面から戻ったときは、戻ってから出す）
  const activeRef = useRef(active);
  useEffect(() => {
    activeRef.current = active;
  }, [active]);
  const queued = useRef<PlazaFx[]>([]);
  useEffect(
    () =>
      onPlazaFx((fx) => {
        if (!activeRef.current) {
          queued.current.push(fx);
          return;
        }
        play(fx);
      }),
    [],
  );
  useEffect(() => {
    if (!active || queued.current.length === 0) return;
    const list = queued.current.filter((fx) => Date.now() - fx.at < 15_000);
    queued.current = [];
    // 画面が切り替わり終わってから
    const id = setTimeout(() => list.forEach(play), 350);
    return () => clearTimeout(id);
  }, [active]);

  /** 返信した人が広場にいれば、返信した相手のそばまで歩いていき、しばらく向き合う（本当に届いた返信のときだけ） */
  const visit = useCallback(
    (from: string, to: string) => {
      if (from === me || from === to) return;
      const st = usePlaza.getState();
      const a = st.bodies[from];
      const b = st.bodies[to];
      if (!a || !b || !st.world || st.peek === from || talkRef.current === from || talkRef.current === to) return;
      if (a.mode === "held" || a.mode === "gather") return;
      const spot = talkSpot(a, b, st.world);
      const dur = reduced ? 0 : walkMs(a, spot, WANDER_SPEED * 2.2);
      moveBody(from, spot, dur, { mode: "gather" });
      const prev = visitTimers.current.get(from);
      if (prev) clearTimeout(prev);
      visitTimers.current.set(
        from,
        setTimeout(() => {
          faceToward(from, b);
          faceToward(to, spot);
          playFx(from, "talk");
          visitTimers.current.set(
            from,
            setTimeout(() => {
              visitTimers.current.delete(from);
              usePlaza.setState((s) => {
                if (s.bodies[from]?.mode !== "gather" || talkRef.current) return s;
                const back = restoredBody(s, from, Date.now());
                return back ? { bodies: { ...s.bodies, [from]: back } } : s;
              });
            }, VISIT_MS),
          );
        }, dur + 60),
      );
    },
    [me, reduced],
  );

  // 吹き出し・いまの声に出ている投稿へ、いま届いた反応（本当に届いたものだけ）を、書いた人のまわりに出す。
  // 同じ人に続けて届いたら、少し間をあける（人気の投稿で演出が出っぱなしにならないように）
  const lastHit = useRef(new Map<string, number>());
  const onHit = useCallback(
    (hit: LiveHit) => {
      if (!activeRef.current || !usePlaza.getState().bodies[hit.author]) return;
      if (hit.kind === "reply") visit(hit.reply.pubkey, hit.author);
      const t = Date.now();
      if (t - (lastHit.current.get(hit.author) ?? 0) < 700) return;
      lastHit.current.set(hit.author, t);
      if (lastHit.current.size > 200) lastHit.current.clear();
      if (hit.kind === "react") playFx(hit.author, "heart", hit.label);
      else if (hit.kind === "zap") playFx(hit.author, "zap");
      else if (hit.kind === "repost") playFx(hit.author, "repost");
      else playFx(hit.author, "reply");
    },
    [visit],
  );

  // 吹き出しにする投稿（いまの声から選んだものは、その投稿）
  const groupPostMap = useMemo(() => {
    const out = new Map<string, NDKEvent>();
    for (const g of groups) for (const pk of g.members) if (g.posts[pk]) out.set(pk, g.posts[pk]);
    return out;
  }, [groups]);
  const postOf = useCallback(
    (pk: string): NDKEvent | undefined => (focus?.pubkey === pk ? focus.post : (groupPostMap.get(pk) ?? voices.get(pk)?.posts[0])),
    [focus, groupPostMap, voices],
  );

  // いまの声：広場にいる人（自分のほか）の投稿を新しい順に。開いたあとに書かれたものは、出てくるときに動かす
  const readIds = useMemo(() => new Set(readMark?.ids ?? []), [readMark]);
  const stripItems = useMemo(() => {
    const out: StripItem[] = [];
    for (const pk of residents) {
      if (pk === me) continue;
      for (const post of voices.get(pk)?.posts ?? [])
        out.push({
          pubkey: pk,
          post,
          unread: !!readMark && (post.created_at ?? 0) > readMark.at && !readIds.has(post.id),
          arrived: (post.created_at ?? 0) > openedAt,
        });
    }
    return out.sort((a, b) => (b.post.created_at ?? 0) - (a.post.created_at ?? 0)).slice(0, STRIP_MAX);
  }, [residents, voices, me, readMark, readIds, openedAt]);
  const unreadCount = useMemo(() => stripItems.filter((it) => it.unread).length, [stripItems]);

  // 反応を聞く投稿（吹き出しの投稿といまの声。id → 書いた人）
  const livePosts = useMemo(() => {
    const out = new Map<string, string>();
    for (const pk of residents) {
      const post = postOf(pk);
      if (post?.id) out.set(post.id, pk);
    }
    for (const it of stripItems) out.set(it.post.id, it.pubkey);
    return out;
  }, [residents, postOf, stripItems]);
  usePlazaLive(livePosts, active, me ?? null, onHit);
  // 反応の数は、広場に出ている投稿（吹き出し・いまの声）の分だけ聞く。いま届く分は usePlazaLive が足す
  const livePostsRef = useRef(livePosts);
  useEffect(() => {
    livePostsRef.current = livePosts;
    watchStats([...livePosts.keys()], me ?? null, livePosts);
  }, [livePosts, me]);
  const { statsByView } = source;
  const [liveWindow] = useState(() => () => [...livePostsRef.current.keys()]);
  useEffect(() => statsByView?.(liveWindow), [statsByView, liveWindow]);

  // 人の部品に渡す「その人の吹き出しの投稿」（札のリアクションが読む）
  useEffect(() => {
    postOfRef.current = new Map(residents.map((pk) => [pk, postOf(pk)]).filter((x): x is [string, NDKEvent] => !!x[1]));
  }, [residents, postOf]);

  /** いまの声から選んだ：その人のところへ広場をすべらせ、その投稿をしばらく吹き出しに出す */
  const pickVoice = useCallback(
    (item: StripItem) => {
      feedback.tap();
      markPlazaRead(readKeyRef.current, [item.post.id]);
      closePeek();
      setFocus({ pubkey: item.pubkey, post: item.post });
      usePlaza.setState((s) => (s.shown[item.pubkey] ? s : { shown: { ...s.shown, [item.pubkey]: true } }));
      const b = usePlaza.getState().bodies[item.pubkey];
      if (b) centerOn({ x: b.x, y: b.y - 40 }, !reduced, !!talk);
      if (!reduced) playFx(item.pubkey, "hop");
    },
    [closePeek, centerOn, reduced, talk],
  );
  useEffect(() => {
    if (!focus) return;
    const id = setTimeout(() => setFocus(null), FOCUS_MS);
    return () => clearTimeout(id);
  }, [focus]);
  const nextUnread = () => {
    const it = stripItems.find((x) => x.unread);
    if (it) pickVoice(it);
  };
  const readAll = () => {
    feedback.tap();
    const newest = stripItems.reduce((m, it) => Math.max(m, it.post.created_at ?? 0), 0);
    if (newest > 0) markAllPlazaRead(readKey, newest);
  };

  const selfSay = say && (say.status !== "sent" || !myLatest || (myLatest.created_at ?? 0) * 1000 < say.at - 5000) ? say : null;
  const peopleNames = useUserProfilesStore((s) => (approach ? displayName(s.profiles.get(approach), approach) : ""));
  const talkPubkey = talk?.pubkey ?? null;
  const talkPosts = useMemo(() => (talkPubkey ? (voices.get(talkPubkey)?.posts ?? []) : []), [talkPubkey, voices]);
  const paused = !active;

  const empty = residents.length === 0;
  // 話の輪の場所と色（看板・敷物・上の「いまの話題」）。人数の多い輪から
  const circles: Circle[] = useMemo(
    () =>
      groups
        .filter((g) => spotOf[g.key] !== undefined && world.spots[spotOf[g.key]])
        .map((g) => ({ group: g, spot: spotOf[g.key], center: world.spots[spotOf[g.key]], color: GROUP_COLORS[spotOf[g.key] % GROUP_COLORS.length] }))
        .sort((a, b) => b.group.members.length - a.group.members.length || a.spot - b.spot),
    [groups, spotOf, world],
  );
  /** 看板を押した：輪の人がそれぞれ何を話しているかの一覧（押すとその人に話しかける） */
  const openGroup = (g: PlazaGroup) => {
    const profiles = useUserProfilesStore.getState().profiles;
    const nameOf = (pk: string) => displayName(profiles.get(pk), pk);
    openSheet({
      title: t("{name}（{n}人）", { name: t(g.label), n: g.members.length }),
      items: [
        ...g.members.map((pk) => ({
          label: nameOf(pk),
          icon: "user" as const,
          hint: g.posts[pk] ? bubbleText(g.posts[pk], nameOf, 60).text : undefined,
          onPress: () => goTalk(pk),
        })),
        ...(g.kind === "tag"
          ? [{ label: t("{name} の投稿を見る", { name: g.label }), icon: "hash" as const, onPress: () => router.push(`/tag/${encodeURIComponent(g.label.replace(/^#/, ""))}`) }]
          : []),
      ],
    });
  };
  // 話の輪に入っていない人（新しく話した人から）
  const loners = useMemo(() => {
    const inCircle = new Set(groups.flatMap((g) => g.members));
    return residents.filter((pk) => !inCircle.has(pk) && voices.has(pk)).sort((a, b) => (voices.get(b)?.latestAt ?? 0) - (voices.get(a)?.latestAt ?? 0));
  }, [groups, residents, voices]);
  // 左下の季節の札（押すと説明）
  const seasonLabel = festival
    ? { emoji: "🏮", text: t("夏祭り"), hint: t("夏祭りの縁日です（7/15〜8/31 の夕方から）。屋台が並び、夜は花火が上がります。浴衣・甚平の人が多くなります") }
    : newYear
      ? { emoji: "🎍", text: t("お正月"), hint: t("年末年始（12/20〜1/15）は、鳥居の前に門松が立ちます") }
      : { emoji: SEASON_EMOJI[season], text: t("{season}の広場", { season: t(SEASON_NAME[season]) }), hint: t(SEASON_HINT[season]) };
  /** 自分の服を選ぶ（自分の画面の中だけ。ほかの人には伝わらない） */
  const chooseOutfit = () => {
    feedback.tap();
    openSheet({
      title: t("広場の服（自分の画面の中だけ）"),
      items: PLAZA_OUTFITS.map((o) => ({
        label: `${o.emoji} ${t(o.label)}${o.id === myOutfit ? t("（いま）") : ""}`,
        icon: o.id === myOutfit ? ("check" as const) : ("user" as const),
        onPress: () => {
          usePrefs.getState().setPlazaOutfit(o.id);
          if (me) playFx(me, "hop");
        },
      })),
    });
  };
  const explain = () => {
    feedback.tap();
    toast(t("投稿した人が、その投稿を吹き出しにして集まっています。ほかの人の姿と動きは演出ですが、吹き出しの数と ❤️・⚡ の演出は、本当に届いた反応です"));
  };
  /** 右上の「⋯」：広場のようす・服・季節・しくみ */
  const openMenu = () => {
    feedback.tap();
    const outfit = PLAZA_OUTFITS.find((o) => o.id === myOutfit);
    openSheet({
      title: t("{name}の広場", { name: source.label }),
      items: [
        ...(!empty ? [{ label: t("広場のようす（話題ごとに、だれが何を書いたか）"), icon: "list" as const, onPress: () => setOverview(true) }] : []),
        ...(me ? [{ label: t("広場の服を選ぶ（いま：{outfit}）", { outfit: `${outfit?.emoji ?? "👕"} ${t(outfit?.label ?? "ふだん")}` }), icon: "user" as const, onPress: () => setTimeout(chooseOutfit, 250) }] : []),
        { label: t("いまの広場：{season}", { season: `${seasonLabel.emoji} ${seasonLabel.text}` }), icon: "calendar" as const, hint: seasonLabel.hint, onPress: () => toast(seasonLabel.hint) },
        ...(unreadCount > 0 ? [{ label: t("いまの声をすべて読んだにする"), icon: "check" as const, onPress: readAll }] : []),
        { label: t("広場のしくみ"), icon: "flame" as const, onPress: explain },
      ],
    });
  };
  /** 「いまの話題」の札を押した：その輪が見えるところへすべらせ、輪の人が小さく跳ねる */
  const jumpTo = (center: Point, members: string[]) => {
    feedback.tap();
    centerOn({ x: center.x, y: center.y - 20 }, !reduced, !!talk);
    if (!reduced) members.forEach((pk) => playFx(pk, "hop"));
  };
  return (
    <View className="flex-1" style={{ backgroundColor: colors.page }} onLayout={(e) => setView({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
      {view.w > 0 ? (
        <ScrollView
          ref={outer}
          style={{ flex: 1 }}
          showsVerticalScrollIndicator={false}
          nestedScrollEnabled
          bounces={false}
          accessibilityLabel={t("{name}の広場", { name: source.label })}
          scrollEventThrottle={100}
          onScroll={(e) => {
            scrollAt.current.y = e.nativeEvent.contentOffset.y;
          }}
        >
          <ScrollView
            scrollsToTop={false}
            ref={inner}
            horizontal
            showsHorizontalScrollIndicator={false}
            nestedScrollEnabled
            bounces={false}
            style={{ height: world.height + padBottom }}
            scrollEventThrottle={100}
            onScroll={(e) => {
              scrollAt.current.x = e.nativeEvent.contentOffset.x;
            }}
          >
            <View style={{ width: world.width + padRight, height: world.height + padBottom }}>
              <View style={{ width: world.width, height: world.height }}>
                <PlazaGround world={world} tod={tod} season={season} festival={festival} newYear={newYear} />
                {/* 地面を押すと、自分がそこへ歩く */}
                <Pressable accessible={false} onPress={walkTo} style={{ position: "absolute", left: 0, top: 0, width: world.width, height: world.height }} />
                <Campfire p={world.fire} big paused={paused} />
                {/* 話の輪：足もとの敷物・小さな焚き火（3 人から）・話題の看板 */}
                {circles.map(({ group, center, color }) => (
                  <TopicRug key={`rug-${group.key}`} center={center} count={group.members.length} color={color} />
                ))}
                {circles.map(({ group, center, spot }) =>
                  spot > 0 && group.members.length >= 3 ? <Campfire key={`fire-${group.key}`} p={center} big={false} paused={paused} /> : null,
                )}
                {circles.map(({ group, center, color }) => (
                  <TopicSign key={`sign-${group.key}`} group={group} center={center} color={color} onPress={() => openGroup(group)} />
                ))}
                {residents.map((pk) => (
                  <Resident
                    key={pk}
                    pubkey={pk}
                    post={postOf(pk)}
                    paused={paused}
                    onPress={onPressResident}
                    onTalk={goTalk}
                    onReact={onReact}
                    focused={focus?.pubkey === pk}
                    outfit={outfitOf(pk, festival)}
                  />
                ))}
                {me ? <Resident key={`self-${me}`} pubkey={me} post={myLatest} self say={selfSay} paused={paused} onPress={goTalk} outfit={myOutfit} /> : null}
              </View>
            </View>
          </ScrollView>
        </ScrollView>
      ) : null}

      {/* 空の演出：縁日の夜の花火・冬の雪（画面に固定して重ねる） */}
      {view.w > 0 && festival && tod === "night" ? <Fireworks width={view.w} height={view.h} paused={paused} /> : null}
      {view.w > 0 && season === "winter" ? <Snowfall width={view.w} height={view.h} paused={paused} /> : null}

      {/* 上：だれの広場か（フォロー・日本語）・人数・話題のカード・メニュー・自分へ戻る。広場を広く見せるよう、少なく */}
      <View pointerEvents="box-none" style={{ position: "absolute", left: 10, right: 10, top: 10, flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap", zIndex: 99999 }}>
        <SourceSwitch kind={source.kind} />
        <Chip
          icon="users"
          label={t("{n}人", { n: residents.length })}
          a11yLabel={t("{name}の広場にいる人：{n}人", { name: source.label, n: residents.length })}
          hint={t("押すと、広場のしくみの説明")}
          onPress={explain}
        />
        {!online ? (
          <RoundButton icon="server" label={t("リレーにつながっていません")} hot onPress={() => toast(t("リレーにつながっていません。つながると、広場に人が集まってきます"), "error")} />
        ) : null}
        {approach ? <Chip icon="footprints" tone="accent" label={t("{names} のところへ…", { names: peopleNames })} /> : null}
        <View style={{ flex: 1 }} />
        {circles.length > 0 || loners.length > 0 ? (
          <RoundButton
            icon="megaphone"
            label={cardsOpen ? t("話題のカードをたたむ") : t("話題のカードを出す")}
            on={cardsOpen && !overview}
            badge={circles.length || undefined}
            onPress={() => {
              feedback.tap();
              setCardsOpen(!cardsOpen);
            }}
          />
        ) : null}
        <RoundButton icon="more" label={t("広場のメニュー")} onPress={openMenu} />
        {me ? (
          <RoundButton
            icon="target"
            label={t("自分のところへ戻る")}
            onPress={() => {
              const b = usePlaza.getState().bodies[me];
              if (b) centerOn(b, !reduced, !!talk);
            }}
          />
        ) : null}
      </View>

      {/* いまの話題：話題ごとのカード（顔ぶれ・それぞれのひとこと）。押すとその輪へ、長押しで輪の人の一覧 */}
      {cardsOpen && !overview && (circles.length > 0 || loners.length > 0) ? (
        <View pointerEvents="box-none" style={{ position: "absolute", left: 0, right: 0, top: 48, zIndex: 99999 }}>
          <TopicCards
            circles={circles}
            loners={loners}
            voices={voices}
            onJump={(c) => jumpTo(c.center, c.group.members)}
            onOpenGroup={openGroup}
            onOpenAll={() => setOverview(true)}
          />
        </View>
      ) : null}

      {empty && view.w > 0 ? (
        <View pointerEvents="box-none" style={{ position: "absolute", left: 0, right: 0, top: 70, alignItems: "center", zIndex: 99998 }}>
          <View className="mx-[20px] max-w-[340px] items-center gap-[10px] rounded-[20px] p-[16px]" style={{ backgroundColor: withAlpha(colors.panel, 0.95), borderWidth: 1, borderColor: colors.line }}>
            <Icon name="flame" size={26} tone="accent" />
            <Txt className="text-center text-[13.5px] leading-[20px]">
              {source.ready ? emptyText : t("広場に人が集まってきています…")}
            </Txt>
            {source.ready && emptyAction ? (
              <Pressable accessibilityRole="button" onPress={emptyAction.onPress} className="h-[36px] flex-row items-center gap-[6px] rounded-full bg-accent px-[14px]">
                <Icon name={emptyAction.icon} size={15} color={colors.panel} />
                <Txt className="text-[13px] font-bold" style={{ color: colors.panel }}>
                  {emptyAction.label}
                </Txt>
              </Pressable>
            ) : null}
            {source.ready && emptySecondary ? (
              <Pressable accessibilityRole="button" onPress={emptySecondary.onPress} className="h-[34px] flex-row items-center gap-[6px] rounded-full bg-chip px-[14px]">
                <Icon name={emptySecondary.icon} size={15} tone="fg" />
                <Txt className="text-[13px] font-bold">{emptySecondary.label}</Txt>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}

      {/* 広場で話す（自分の吹き出しになり、Nostr に投稿される） */}
      {overview ? (
        <PlazaOverview
          circles={circles}
          loners={loners}
          voices={voices}
          bottomInset={0}
          onPick={(pk) => {
            setOverview(false);
            goTalk(pk);
          }}
          onJump={(c) => {
            setOverview(false);
            jumpTo(c.center, c.group.members);
          }}
          onClose={() => setOverview(false)}
        />
      ) : null}

      {/* 下：いまの声（広場の人の投稿を新しい順に。新着の印）と、広場で話す */}
      {!talk && !overview && view.w > 0 ? (
        <View
          pointerEvents="box-none"
          style={{ position: "absolute", left: 10, right: 10, bottom: 12, flexDirection: "row", alignItems: "center", gap: 8, zIndex: 99999 }}
        >
          <View style={{ flex: 1, maxWidth: 640 }}>
            {stripItems.length > 0 ? (
              <VoiceStrip items={stripItems} unread={unreadCount} onPick={pickVoice} onNext={nextUnread} onReadAll={readAll} />
            ) : null}
          </View>
          {me ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("広場で話す")}
              onPress={() => goTalk(me)}
              className="items-center justify-center rounded-full bg-accent"
              style={{ width: 54, height: STRIP_HEIGHT - 4 }}
            >
              <Icon name="edit" size={19} color={colors.panel} weight={2.3} />
              <Txt className="text-[10.5px] font-bold" maxFontSizeMultiplier={1} style={{ color: colors.panel, lineHeight: 13 }}>
                {t("話す")}
              </Txt>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {talk ? (
        <TalkPanel key={talk.pubkey ?? "self"} pubkey={talk.pubkey} posts={talkPosts} wide={sidePanel} onClose={closeTalk} onSay={setSay} onParticipants={onParticipants} />
      ) : null}
    </View>
  );
}

/** 合図に合わせて、その人のまわりに演出を出す（広場にいない人の分は出さない） */
function play(fx: PlazaFx) {
  if (!usePlaza.getState().bodies[fx.pubkey]) return;
  if (fx.kind === "react") playFx(fx.pubkey, "heart", fx.label);
  else playFx(fx.pubkey, "zap");
}
