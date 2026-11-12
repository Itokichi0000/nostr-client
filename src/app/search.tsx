import { NDKKind, NDKRelaySet, nip19, profileFromEvent } from "@nostr-dev-kit/ndk";
import { useFollows, useProfileValue, useUserProfilesStore } from "@nostr-dev-kit/react";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { DashedLine } from "@/components/DashedLine";
import { Icon, type IconName } from "@/components/icons/Icon";
import { Enter, MOTION, RowPress, Squish } from "@/components/motion";
import { NoteList } from "@/components/NoteList";
import { ScreenFrame } from "@/components/ScreenFrame";
import { TextField } from "@/components/TextField";
import { toast } from "@/components/overlay/Toast";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { Handle } from "@/components/Handle";
import { DEV_RELAY_URL } from "@/config/relays";
import { addressKind } from "@/lib/content";
import { displayName, shortNpub } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { openUrl } from "@/lib/openUrl";
import { usePrefs } from "@/lib/prefs";
import { clearSearchHistory, forgetProfileView, forgetSearch, rememberSearch, useSearchHistory } from "@/lib/searchHistory";
import { findSecret, stopIfSecret } from "@/lib/secretGuard";
import { resolvePubkey } from "@/nostr/actions";
import { searchDirectory, usePreloadProfiles, type DirectoryEntry } from "@/nostr/directory";
import { verified } from "@/nostr/sigQueue";
import { ndk } from "@/nostr/ndk";
import { useNoteFeed } from "@/nostr/useNoteFeed";
import { useSearchRelayUrls } from "@/nostr/searchRelays";

type Direct =
  | { type: "user"; pubkey: string }
  | { type: "note"; id: string }
  | { type: "naddr"; naddr: string }
  | { type: "nip05"; address: string }
  | { type: "tag"; tag: string };

/** 入力が npub・投稿 ID・NIP-05・ハッシュタグなら、そのまま開ける候補にする */
function interpret(input: string): Direct[] {
  const s = input.trim().replace(/^nostr:/i, "");
  // 秘密鍵（nsec1…）は何の候補にもしない（ハッシュタグとしてリレーに聞きに行っていた）
  if (!s || findSecret(s)) return [];
  if (/^[0-9a-f]{64}$/i.test(s)) {
    return [
      { type: "note", id: s.toLowerCase() },
      { type: "user", pubkey: s.toLowerCase() },
    ];
  }
  try {
    const d = nip19.decode(s);
    if (d.type === "npub") return [{ type: "user", pubkey: d.data }];
    if (d.type === "nprofile") return [{ type: "user", pubkey: d.data.pubkey }];
    if (d.type === "note") return [{ type: "note", id: d.data }];
    if (d.type === "nevent") return [{ type: "note", id: d.data.id }];
    if (d.type === "naddr") return [{ type: "naddr", naddr: s }];
  } catch {
    // 識別子ではない
  }
  if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s)) return [{ type: "nip05", address: s }];
  if (/^#?[^\s#]+$/.test(s)) return [{ type: "tag", tag: s.replace(/^#/, "") }];
  return [];
}

const isIdentifier = (d: Direct[]) => d.some((x) => x.type !== "tag");

function ActionRow({
  icon,
  label,
  hint,
  onPress,
}: {
  icon: IconName;
  label: string;
  hint?: string;
  onPress: () => void;
}) {
  return (
    <RowPress accessibilityRole="button" onPress={onPress} className="flex-row items-center gap-[10px] px-[12px] py-[10px]">
      <Icon name={icon} size={16} tone="accent" />
      <View className="flex-1">
        <Txt tone="accent" className="text-[14px]" numberOfLines={1}>
          {label}
        </Txt>
        {hint ? (
          <Txt tone="sub" className="text-[11px]" numberOfLines={1}>
            {hint}
          </Txt>
        ) : null}
      </View>
      <Icon name="chevron-right" size={16} tone="sub" />
    </RowPress>
  );
}

function PersonRow({ entry }: { entry: DirectoryEntry }) {
  return (
    <RowPress
      accessibilityRole="button"
      accessibilityLabel={`${entry.name} のプロフィール`}
      onPress={() => router.push(`/user/${entry.pubkey}`)}
      className="flex-row items-center gap-[10px] px-[12px] py-[8px]"
    >
      <Avatar pubkey={entry.pubkey} size={32} />
      <View className="flex-1">
        <Txt tone="accent" className="text-[14px]" numberOfLines={1}>
          {entry.name}
        </Txt>
        <Handle pubkey={entry.pubkey} nip05={entry.nip05} className="text-[11px]" />
      </View>
    </RowPress>
  );
}

function SectionLabel({ children }: { children: string }) {
  return (
    <Txt tone="sub" accessibilityRole="header" className="px-[16px] pb-[4px] pt-[14px] text-[12px] font-bold">
      {children}
    </Txt>
  );
}

/** 検索：人（名前・NIP-05）、npub・投稿 ID を直接開く、ハッシュタグ、投稿の全文検索（NIP-50） */
/** 最近見た人の 1 人（押すとプロフィール、長押しで一覧から外す）。押すと沈み、離すとばねで戻る */
function RecentPerson({ pubkey }: { pubkey: string }) {
  const profile = useProfileValue(pubkey);
  const name = displayName(profile, pubkey);
  return (
    <Squish
      accessibilityRole="button"
      accessibilityLabel={`最近見た人：${name}`}
      accessibilityHint="長押しで一覧から外す"
      onPress={() => router.push(`/user/${pubkey}`)}
      onLongPress={() => forgetProfileView(pubkey)}
      delayLongPress={500}
      // 横にすべらせる列の中なので、すべらせはじめた指では沈ませない
      unstable_pressDelay={60}
      to={MOTION.press}
      style={{ width: 68 }}
      faceStyle={{ alignItems: "center", gap: 4, paddingVertical: 2 }}
    >
      <Avatar pubkey={pubkey} size={52} />
      <Txt className="w-full text-center text-[11.5px]" numberOfLines={1}>
        {name}
      </Txt>
    </Squish>
  );
}

export default function SearchScreen() {
  const params = useLocalSearchParams<{ q?: string; author?: string }>();
  // この人の投稿の中だけをさがす（X の from:）。プロフィールの「⋯」から開く
  const [author, setAuthor] = useState(() => (params.author && /^[0-9a-f]{64}$/.test(params.author) ? params.author : ""));
  const authorProfile = useProfileValue(author || undefined);
  const authorName = author ? displayName(authorProfile, author) : "";
  const initial = params.q && !findSecret(params.q) ? params.q : "";
  const [input, setInput] = useState(initial);
  const [submitted, setSubmitted] = useState(initial);
  // 秘密鍵を貼ったとき：検索の候補を出さず、わけだけを出す
  const secret = !!findSecret(input);
  const [nip05Busy, setNip05Busy] = useState(false);
  const devMode = usePrefs((s) => s.relayMode === "dev");
  // 検索のリレー：自分の一覧（kind 10007）があればそれ、なければ初期値
  const searchRelays = useSearchRelayUrls();
  const follows = useFollows();
  usePreloadProfiles(follows);
  const profileCount = useUserProfilesStore((s) => s.profiles.size);

  const direct = useMemo(() => interpret(input), [input]);
  const people = useMemo(
    () => (input.trim() && !secret && !isIdentifier(direct) ? searchDirectory(input, follows, 6) : []),
    // 名簿が増えたら探し直す
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [input, secret, direct, follows, profileCount],
  );

  const q = submitted.trim();
  // 秘密鍵は NIP-50 の検索リレーに送らない
  const textQuery = q && !findSecret(q) && !isIdentifier(interpret(q)) ? q : "";
  const relays = devMode ? [DEV_RELAY_URL] : searchRelays;
  const notes = useNoteFeed(
    textQuery ? { kinds: [NDKKind.Text], search: textQuery, ...(author ? { authors: [author] } : {}) } : null,
    `search:${author}:${textQuery}`,
    relays,
    // 一覧（NoteList）に出すときに確かめる
    { verifyOnShow: true },
  );

  // ネットワーク上の人も探す（NIP-50 のプロフィール検索）。見つかった人は名簿に入れる
  useEffect(() => {
    if (!textQuery || devMode) return;
    const sub = ndk.subscribe(
      { kinds: [NDKKind.Metadata], search: textQuery, limit: 20 },
      {
        closeOnEose: true,
        relaySet: NDKRelaySet.fromRelayUrls(searchRelays, ndk),
        onEvent: (e) => {
          // 検索リレーが返したプロフィールも、署名を確かめてから名簿に入れる
          void verified(e).then((ok) => {
            if (!ok) return;
            // 名簿にあるものより新しいときだけ入れ替える（検索リレーが古い本物のプロフィールを返すことがある）
            const have = useUserProfilesStore.getState().profiles.get(e.pubkey)?.created_at ?? 0;
            if ((e.created_at ?? 0) <= have) return;
            try {
              useUserProfilesStore.getState().setProfile(e.pubkey, profileFromEvent(e));
            } catch {
              // 壊れたプロフィールは無視する
            }
          });
        },
      },
    );
    return () => sub.stop();
  }, [textQuery, devMode, searchRelays]);

  /** ホームのフィードを切り替えて戻る（フォローがまだない人の入り口） */
  const showFeed = (id: "japanese" | "trend") => {
    const p = usePrefs.getState();
    // ホームに出していないフィード（はじめはトレンドを出していない）は、足してから切り替える。
    // 足さないと、戻ってもフォローのまま（「まだ誰もフォローしていません」）で、押しても何も起きないように見えた
    if (!p.homeFeeds.includes(id)) p.setHomeFeeds([...p.homeFeeds, id]);
    p.setLastFeed(id);
    goBack();
  };

  const openNip05 = async (address: string) => {
    setNip05Busy(true);
    const pubkey = await resolvePubkey(address).catch(() => null);
    setNip05Busy(false);
    if (pubkey) router.push(`/user/${pubkey}`);
    else toast(`${address} の持ち主を確かめられませんでした`, "error");
  };

  /** 秘密鍵が入っていたら、わけを出して欄を空にする（検索リレーにも、最近の検索にも残さない） */
  const refuseSecret = (text: string) => {
    if (!stopIfSecret(text)) return false;
    setInput("");
    setSubmitted("");
    return true;
  };

  /** 言葉で投稿をさがす（最近の検索に残す） */
  const searchText = (text: string) => {
    if (refuseSecret(text)) return;
    rememberSearch(text);
    setSubmitted(text);
  };
  const history = useSearchHistory((s) => s.items);
  const recentPeople = useSearchHistory((s) => s.people);
  /** 最近の検索から選んだとき：入れ直して、そのままさがす */
  const reuse = (text: string) => {
    if (refuseSecret(text)) return;
    setInput(text);
    const d = interpret(text);
    const only = d.length === 1 && isIdentifier(d) ? d[0] : null;
    if (only) {
      rememberSearch(text);
      onDirect(only);
    } else searchText(text);
  };

  const onDirect = (d: Direct) => {
    switch (d.type) {
      case "user":
        return router.push(`/user/${d.pubkey}`);
      case "note":
        return router.push(`/thread/${d.id}`);
      case "naddr":
        return addressKind(d.naddr) === NDKKind.Article
          ? router.push(`/article/${d.naddr}`)
          : openUrl(`https://njump.me/${d.naddr}`);
      case "nip05":
        return openNip05(d.address);
      case "tag":
        return router.push(`/tag/${encodeURIComponent(d.tag)}`);
    }
  };

  const directLabel = (d: Direct): { icon: IconName; label: string; hint?: string } => {
    switch (d.type) {
      case "user":
        return { icon: "user", label: "ユーザーを開く", hint: shortNpub(d.pubkey) };
      case "note":
        return { icon: "quote", label: "投稿を開く", hint: d.id.slice(0, 16) };
      case "naddr":
        return addressKind(d.naddr) === NDKKind.Article
          ? { icon: "article", label: "記事を開く" }
          : { icon: "external", label: "njump.me で開く" };
      case "nip05":
        return { icon: "at", label: nip05Busy ? "調べています…" : `${d.address} を開く`, hint: "NIP-05" };
      case "tag":
        return { icon: "hash", label: `#${d.tag} の投稿`, hint: "ハッシュタグ" };
    }
  };

  const header = (
    <View>
      {direct.map((d, i) => {
        const l = directLabel(d);
        return (
          <View key={`${d.type}-${i}`}>
            <ActionRow icon={l.icon} label={l.label} hint={l.hint} onPress={() => onDirect(d)} />
            <DashedLine />
          </View>
        );
      })}
      {people.length > 0 ? (
        // 見つかった人の並びが出てきたときに 1 回だけ、ふわっと（打つたびには動かさない）
        <Enter playKey="people" kind="fade">
          <SectionLabel>{"人"}</SectionLabel>
          {people.map((p) => (
            <PersonRow key={p.pubkey} entry={p} />
          ))}
          <DashedLine />
        </Enter>
      ) : null}
      {secret ? (
        <View className="px-[12px] py-[10px]">
          <Txt tone="hot" className="text-[12.5px] leading-[19px]" accessibilityLiveRegion="polite">
            秘密鍵（nsec1…・ncryptsec1…）が入っています。検索には使いません。消してください（さがせるのは npub1… のほうです）
          </Txt>
        </View>
      ) : null}
      {input.trim() && !secret && !isIdentifier(direct) && input.trim() !== q ? (
        <>
          <ActionRow
            icon="search"
            label={author ? `${authorName} の投稿から「${input.trim()}」を探す` : `「${input.trim()}」を含む投稿を探す`}
            hint={devMode ? "開発リレー" : "NIP-50 検索リレー"}
            onPress={() => searchText(input)}
          />
          <DashedLine />
        </>
      ) : null}
      {textQuery ? <SectionLabel>{author ? `${authorName} の「${textQuery}」を含む投稿` : `「${textQuery}」を含む投稿`}</SectionLabel> : null}
      {!input.trim() && recentPeople.length > 0 ? (
        <View className="pt-[8px]">
          <Txt tone="sub" className="px-[12px] pb-[6px] text-[12px] font-bold" accessibilityRole="header">
            最近見た人
          </Txt>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} scrollsToTop={false} style={{ flexGrow: 0, flexShrink: 0 }} contentContainerStyle={{ gap: 6, paddingHorizontal: 8, paddingBottom: 8 }}>
            {recentPeople.map((p) => (
              <RecentPerson key={p} pubkey={p} />
            ))}
          </ScrollView>
          <DashedLine />
        </View>
      ) : null}
      {!input.trim() && history.length > 0 ? (
        <View className="pb-[4px] pt-[8px]">
          <View className="flex-row items-center px-[12px] pb-[2px]">
            <Txt tone="sub" className="flex-1 text-[12px] font-bold" accessibilityRole="header">
              最近の検索
            </Txt>
            <Pressable accessibilityRole="button" accessibilityLabel="最近の検索をすべて消す" onPress={clearSearchHistory} hitSlop={8}>
              <Txt tone="accent" className="text-[12px] font-bold">
                すべて消す
              </Txt>
            </Pressable>
          </View>
          {history.map((h) => (
            <View key={h} className="flex-row items-center">
              <RowPress
                accessibilityRole="button"
                accessibilityLabel={`「${h}」をもう一度さがす`}
                onPress={() => reuse(h)}
                className="flex-1 flex-row items-center gap-[10px] px-[12px] py-[9px]"
              >
                <Icon name="clock" size={16} tone="sub" />
                <Txt className="flex-1 text-[14px]" numberOfLines={1}>
                  {h}
                </Txt>
              </RowPress>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`「${h}」を最近の検索から消す`}
                onPress={() => forgetSearch(h)}
                hitSlop={6}
                className="h-[36px] w-[40px] items-center justify-center"
              >
                <Icon name="close" size={14} tone="sub" />
              </Pressable>
            </View>
          ))}
          <DashedLine />
        </View>
      ) : null}
      {!input.trim() ? (
        <View className="gap-[10px] p-[12px]">
          <Txt tone="sub" className="text-[12px] leading-[20px]">
            名前・npub・name@domain の形のアドレス・#ハッシュタグ・言葉で探せます。
          </Txt>
          {follows.size === 0 ? (
            // まだ誰もフォローしていない人の入り口：探す前に、日本語の投稿やトレンドを眺めて人を見つけられる
            <View className="gap-[6px] rounded-[14px] bg-chip p-[12px]">
              <Txt className="text-[13px] font-bold">まずは眺めてみる</Txt>
              <Txt tone="sub" className="text-[12px] leading-[18px]">
                気になる人が見つかったら、プロフィールからフォローできます
              </Txt>
              <View className="flex-row flex-wrap gap-[6px] pt-[2px]">
                <Button icon="globe" label="日本語フィードを見る" size="sm" variant="accent" onPress={() => showFeed("japanese")} />
                <Button icon="trending" label="トレンドを見る" size="sm" variant="accent" onPress={() => showFeed("trend")} />
              </View>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );

  return (
    <ScreenFrame>
      <Window title="さがす" onClose={goBack}>
        <View className="gap-[8px] p-[10px]">
          {author ? (
            <View className="flex-row items-center gap-[8px] self-start rounded-full bg-soft py-[4px] pl-[4px] pr-[6px]">
              <Avatar pubkey={author} size={22} />
              <Txt tone="accent" className="max-w-[220px] text-[12.5px] font-bold" numberOfLines={1}>
                {authorName} の投稿の中
              </Txt>
              <Pressable accessibilityRole="button" accessibilityLabel="人を限らずにさがす" onPress={() => setAuthor("")} hitSlop={8}>
                <Icon name="close" size={14} tone="accent" />
              </Pressable>
            </View>
          ) : null}
          <TextField
            value={input}
            onChangeText={setInput}
            placeholder={author ? "この人の投稿の中の言葉" : "言葉・名前・npub・#タグ"}
            accessibilityLabel="検索する言葉"
            maxFontSizeMultiplier={1.3}
            returnKeyType="search"
            onSubmitEditing={() => {
              if (refuseSecret(input)) return;
              const only = direct.length === 1 && isIdentifier(direct) ? direct[0] : null;
              if (only) {
                rememberSearch(input);
                onDirect(only);
              } else searchText(input);
            }}
            autoFocus
          />
        </View>
        <DashedLine />
        {textQuery ? (
          <NoteList
            feed={notes}
            header={header}
            only={devMode ? (e) => e.content.toLowerCase().includes(textQuery.toLowerCase()) : undefined}
            emptyText="見つかりませんでした"
          />
        ) : (
          <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets keyboardDismissMode="on-drag">
            {header}
          </ScrollView>
        )}
      </Window>
    </ScreenFrame>
  );
}
