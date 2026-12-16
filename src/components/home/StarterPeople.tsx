// はじめての人（まだ誰もフォローしていない）のホームに出す「まずはこの人たちから」。
// 日本語のリレー（英語の画面では世界のリレー）で最近よく書いている人を、端末の中だけで数えて並べる。
// どこかの「おすすめの一覧」を取りに行かず、決め打ちの npub も持たない（だれかを特別に勧めない）。
// 選んだ人は 1 つのフォロー一覧（kind 3）にまとめて足す（署名は 1 回）。
import { NDKKind, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useNDKSessionEvent, useProfileValue } from "@nostr-dev-kit/react";
import { memo, useEffect, useMemo, useState } from "react";
import { Pressable, View } from "react-native";

import { DEV_RELAY_URL, GLOBAL_RELAYS, JAPANESE_RELAYS } from "@/config/relays";
import { t, useLang } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { displayName } from "@/lib/format";
import { detectLang } from "@/lib/langDetect";
import { usePrefs } from "@/lib/prefs";
import { isBot } from "@/lib/profileExtras";
import { useAccount, useCanSign } from "@/nostr/account";
import { usePreloadProfiles } from "@/nostr/directory";
import { useNoteFeed } from "@/nostr/useNoteFeed";
import { useVerifiedOnly } from "@/nostr/verifyShown";
import { Avatar } from "../Avatar";
import { Button } from "../Button";
import { changeFollow } from "../followAction";
import { Icon } from "../icons/Icon";
import { toast } from "../overlay/Toast";
import { Txt } from "../Txt";

/** 並べる人数 */
const SHOW = 10;
/** 数える投稿の数（多すぎると重く、少なすぎると偏る） */
const SAMPLE = 200;

/** 投稿から「最近よく書いている人」を選ぶ（自分・ボット・プロフィールのない人は画面の側で除く） */
export function activeAuthors(events: NDKEvent[], lang: "ja" | "en", me: string | null): string[] {
  const count = new Map<string, number>();
  for (const e of events) {
    if (e.kind !== NDKKind.Text || e.pubkey === me) continue;
    // 返信ばかりの人より、自分で書いている人（e タグのない投稿）を数える
    if (e.tags.some((x) => x[0] === "e")) continue;
    if (lang === "ja" && detectLang(e.content, e.tags) !== "ja") continue;
    count.set(e.pubkey, (count.get(e.pubkey) ?? 0) + 1);
  }
  return [...count.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .map(([pk]) => pk);
}

export function StarterPeople() {
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const lang = useLang() === "en" ? "en" : "ja";
  const devMode = usePrefs((s) => s.relayMode === "dev");
  const contacts = useNDKSessionEvent(NDKKind.Contacts);
  const relays = devMode ? [DEV_RELAY_URL] : lang === "en" ? GLOBAL_RELAYS : JAPANESE_RELAYS;
  const feed = useNoteFeed({ kinds: [NDKKind.Text] }, `starter:${lang}`, relays, {
    paged: false,
    limit: SAMPLE,
    verifyOnShow: true,
  });
  // 名前と一緒に出すので、数えるのは署名を確かめた投稿だけ（偽の書き手を勧めない）
  const sample = useMemo(() => feed.events.slice(0, SAMPLE), [feed.events]);
  const checked = useVerifiedOnly(sample);
  const ranked = useMemo(() => activeAuthors(checked, lang, me), [checked, lang, me]);
  const candidates = useMemo(() => ranked.slice(0, SHOW * 2), [ranked]);
  usePreloadProfiles(candidates);

  // 外した人だけを覚える（はじめは全員選んだ形）
  const [off, setOff] = useState<Set<string>>(() => new Set());
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const shown = useMemo(() => candidates.filter((pk) => !hidden.has(pk)).slice(0, SHOW), [candidates, hidden]);
  const chosen = shown.filter((pk) => !off.has(pk));

  if (!canSign) return null;

  const follow = async () => {
    if (chosen.length === 0 || busy) return;
    setBusy(true);
    feedback.pop(true);
    try {
      if (await changeFollow(contacts, chosen, true)) toast(t("{n} 人をフォローしました", { n: chosen.length }));
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <View testID="starter-people" className="mx-[12px] mt-[12px] gap-[8px] rounded-[18px] border border-line bg-panel p-[14px]">
      <Txt round className="text-[16px]">
        {t("まずはこの人たちをフォローしてみませんか")}
      </Txt>
      <Txt tone="sub" className="text-[12px] leading-[18px]">
        {lang === "en"
          ? t("世界のリレーで最近よく投稿している人です。外したい人は押して外せます。")
          : t("日本語のリレーで最近よく投稿している人です。外したい人は押して外せます。")}
      </Txt>
      {shown.length === 0 ? (
        <Txt tone="sub" className="py-[8px] text-[13px]">
          {feed.eose ? t("いまは見つかりませんでした。「人を探す」から探せます") : t("探しています…")}
        </Txt>
      ) : (
        <View>
          {shown.map((pk) => (
            <StarterRow
              key={pk}
              pubkey={pk}
              on={!off.has(pk)}
              onToggle={() =>
                setOff((s) => {
                  const n = new Set(s);
                  if (n.has(pk)) n.delete(pk);
                  else n.add(pk);
                  return n;
                })
              }
              onUnfit={() => setHidden((s) => (s.has(pk) ? s : new Set(s).add(pk)))}
            />
          ))}
        </View>
      )}
      {shown.length > 0 ? (
        <Button
          variant="primary"
          icon="user-plus"
          label={chosen.length > 0 ? t("{n} 人をフォローする", { n: chosen.length }) : t("フォローする人を選んでください")}
          disabled={busy || chosen.length === 0}
          onPress={follow}
        />
      ) : null}
    </View>
  );
}

/** 1 人の行。プロフィールのない人・ボットは出さない（onUnfit で外す） */
const StarterRow = memo(function StarterRow({
  pubkey,
  on,
  onToggle,
  onUnfit,
}: {
  pubkey: string;
  on: boolean;
  onToggle: () => void;
  onUnfit: () => void;
}) {
  const profile = useProfileValue(pubkey);
  const name = displayName(profile, pubkey);
  const about = typeof profile?.about === "string" ? profile.about.replace(/\s+/g, " ").trim() : "";
  const bot = profile ? isBot((profile as Record<string, unknown>).bot) : false;
  // 読み込めた結果、ボットだったら外す
  useEffect(() => {
    if (bot) onUnfit();
  }, [bot, onUnfit]);
  if (bot) return null;
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on }}
      aria-checked={on}
      accessibilityLabel={name}
      onPress={() => {
        feedback.tap();
        onToggle();
      }}
      className="flex-row items-center gap-[10px] py-[8px]"
    >
      <Avatar pubkey={pubkey} size={40} />
      <View className="flex-1 gap-[2px]">
        <Txt className="text-[15px] font-bold" numberOfLines={1}>
          {name}
        </Txt>
        {about ? (
          <Txt tone="sub" className="text-[12px]" numberOfLines={1}>
            {about}
          </Txt>
        ) : null}
      </View>
      <View className={`h-[26px] w-[26px] items-center justify-center rounded-full border-2 ${on ? "border-accent bg-accent" : "border-line"}`}>
        {on ? <Icon name="check" size={15} tone="panel" weight={2.6} /> : null}
      </View>
    </Pressable>
  );
});
