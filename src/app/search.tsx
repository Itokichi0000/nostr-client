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
import { FollowButton, PersonRow } from "@/components/PersonRow";
import { ScreenFrame } from "@/components/ScreenFrame";
import { TextField } from "@/components/TextField";
import { toast } from "@/components/overlay/Toast";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { DEV_RELAY_URL } from "@/config/relays";
import { addressKind } from "@/lib/content";
import { displayName, shortNpub } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { openUrl } from "@/lib/openUrl";
import { usePrefs } from "@/lib/prefs";
import { clearSearchHistory, forgetProfileView, forgetSearch, rememberSearch, useSearchHistory } from "@/lib/searchHistory";
import { findSecret, stopIfSecret } from "@/lib/secretGuard";
import { safeEncode } from "@/lib/urlParts";
import { resolvePubkey } from "@/nostr/actions";
import { searchDirectory, usePreloadProfiles } from "@/nostr/directory";
import { verified } from "@/nostr/sigQueue";
import { ndk } from "@/nostr/ndk";
import { useNoteFeed } from "@/nostr/useNoteFeed";
import { useSearchRelayUrls } from "@/nostr/searchRelays";
import { t, useLang } from "@/i18n";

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

/** 高さ 30 のボタンの押す場所を、上下に広げる */
const SM_SLOP = { top: 6, bottom: 6 };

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
    <RowPress accessibilityRole="button" onPress={onPress} className="flex-row items-center gap-[10px] px-[16px] py-[10px]">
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

function SectionLabel({ children }: { children: string }) {
  return (
    <Txt tone="sub" accessibilityRole="header" className="px-[16px] pb-[4px] pt-[14px] text-[13px] font-bold">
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
      accessibilityLabel={t("最近見た人：{name}", { name })}
      accessibilityHint={t("長押しで一覧から外す")}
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
      {/* 幅 68 の決まった枠の中なので、大きい文字でも 1.3 倍まで（1.8 倍では名前が 5 文字ほどしか見えなかった） */}
      <Txt className="w-full text-center text-[11.5px]" numberOfLines={1} maxFontSizeMultiplier={1.3}>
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
  // 1 語（空白なし）で、URL に入れられる言葉なら、見つからなかったときにタグの画面を勧める
  const tagOfQuery = useMemo(() => {
    const tag = textQuery.replace(/^#/, "");
    return tag && !/[\s#]/.test(tag) && safeEncode(tag) ? tag : "";
  }, [textQuery]);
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

  const lang = useLang();
  /** ホームのフィードを切り替えて戻る（フォローがまだない人の入り口。英語の画面では English のフィード） */
  const showFeed = (id: "japanese" | "english" | "trend") => {
    const p = usePrefs.getState();
    // ホームに出していないフィード（はじめはトレンドを出していない）は、足してから切り替える。
    // 足さないと、戻ってもフォローのまま（「まだ誰もフォローしていません」）で、押しても何も起きないように見えた
    if (!p.homeFeeds.includes(id)) p.setHomeFeeds([...p.homeFeeds, id]);
    p.setLastFeed(id);
    // 「見つける」などから入ったときも、ひとつ前でなくホームへ戻す
    router.navigate("/");
  };

  const openNip05 = async (address: string) => {
    setNip05Busy(true);
    const pubkey = await resolvePubkey(address).catch(() => null);
    setNip05Busy(false);
    if (pubkey) router.push(`/user/${pubkey}`);
    else toast(t("{address} の持ち主を確かめられませんでした", { address }), "error");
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
  /**
   * 入力を決めたとき（Enter・最近の検索から選ぶ）：npub・投稿 ID などはそれを開き、「#タグ」はタグの画面へ
   * （候補の行を押したときと同じ行き先にする。人を限ってさがしているときは全文検索のまま）。# のない言葉は全文検索
   */
  const confirm = (text: string) => {
    if (refuseSecret(text)) return;
    const d = interpret(text);
    const only = d.length === 1 && (isIdentifier(d) || (!author && text.trim().startsWith("#"))) ? d[0] : null;
    if (only) {
      rememberSearch(text);
      onDirect(only);
    } else searchText(text);
  };
  /** 最近の検索から選んだとき：入れ直して、そのままさがす */
  const reuse = (text: string) => {
    if (findSecret(text)) return void refuseSecret(text);
    setInput(text);
    confirm(text);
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
      case "tag": {
        // 履歴からも来るので、壊れた文字で投げない形で
        const tag = safeEncode(d.tag);
        return tag ? router.push(`/tag/${tag}`) : undefined;
      }
    }
  };

  const directLabel = (d: Direct): { icon: IconName; label: string; hint?: string } => {
    switch (d.type) {
      case "user":
        return { icon: "user", label: t("ユーザーを開く"), hint: shortNpub(d.pubkey) };
      case "note":
        return { icon: "quote", label: t("投稿を開く"), hint: d.id.slice(0, 16) };
      case "naddr":
        return addressKind(d.naddr) === NDKKind.Article
          ? { icon: "article", label: t("記事を開く") }
          : { icon: "external", label: t("njump.me で開く") };
      case "nip05":
        return { icon: "at", label: nip05Busy ? t("調べています…") : t("{address} を開く", { address: d.address }), hint: t("name@domain のアドレス") };
      case "tag":
        return { icon: "hash", label: t("#{tag} の投稿", { tag: d.tag }), hint: t("ハッシュタグ") };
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
          <SectionLabel>{t("人")}</SectionLabel>
          {people.map((p) => (
            <PersonRow key={p.pubkey} pubkey={p.pubkey} right={<FollowButton pubkey={p.pubkey} />} />
          ))}
          <DashedLine />
        </Enter>
      ) : null}
      {secret ? (
        <View className="px-[16px] py-[10px]">
          <Txt tone="hot" className="text-[12.5px] leading-[19px]" accessibilityLiveRegion="polite">
            {t("秘密鍵（nsec1…・ncryptsec1…）が入っています。検索には使いません。消してください（さがせるのは npub1… のほうです）")}
          </Txt>
        </View>
      ) : null}
      {input.trim() && !secret && !isIdentifier(direct) && input.trim() !== q ? (
        <>
          <ActionRow
            icon="search"
            label={author ? t("{name} の投稿から「{q}」を探す", { name: authorName, q: input.trim() }) : t("「{q}」を含む投稿を探す", { q: input.trim() })}
            hint={devMode ? t("開発リレー") : t("検索リレーで全文をさがします")}
            onPress={() => searchText(input)}
          />
          <DashedLine />
        </>
      ) : null}
      {textQuery ? <SectionLabel>{author ? t("{name} の「{q}」を含む投稿", { name: authorName, q: textQuery }) : t("「{q}」を含む投稿", { q: textQuery })}</SectionLabel> : null}
      {!input.trim() && recentPeople.length > 0 ? (
        <View className="pt-[8px]">
          <Txt tone="sub" className="px-[16px] pb-[6px] text-[13px] font-bold" accessibilityRole="header">
            {t("最近見た人")}
          </Txt>
          <ScrollView keyboardShouldPersistTaps="handled" horizontal showsHorizontalScrollIndicator={false} scrollsToTop={false} style={{ flexGrow: 0, flexShrink: 0 }} contentContainerStyle={{ gap: 6, paddingHorizontal: 12, paddingBottom: 8 }}>
            {recentPeople.map((p) => (
              <RecentPerson key={p} pubkey={p} />
            ))}
          </ScrollView>
          <DashedLine />
        </View>
      ) : null}
      {!input.trim() && history.length > 0 ? (
        <View className="pb-[4px] pt-[8px]">
          <View className="flex-row items-center px-[16px] pb-[2px]">
            <Txt tone="sub" className="flex-1 text-[13px] font-bold" accessibilityRole="header">
              {t("最近の検索")}
            </Txt>
            <Pressable accessibilityRole="button" accessibilityLabel={t("最近の検索をすべて消す")} onPress={clearSearchHistory} hitSlop={8}>
              <Txt tone="accent" className="text-[12px] font-bold">
                {t("すべて消す")}
              </Txt>
            </Pressable>
          </View>
          {history.map((h) => (
            <View key={h} className="flex-row items-center">
              <RowPress
                accessibilityRole="button"
                accessibilityLabel={t("「{q}」をもう一度さがす", { q: h })}
                onPress={() => reuse(h)}
                className="flex-1 flex-row items-center gap-[10px] py-[11px] pl-[16px] pr-[8px]"
              >
                <Icon name="clock" size={16} tone="sub" />
                <Txt className="flex-1 text-[14px]" numberOfLines={1}>
                  {h}
                </Txt>
              </RowPress>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("「{q}」を最近の検索から消す", { q: h })}
                onPress={() => forgetSearch(h)}
                className="mr-[6px] h-[44px] w-[44px] items-center justify-center"
              >
                <Icon name="close" size={14} tone="sub" />
              </Pressable>
            </View>
          ))}
          <DashedLine />
        </View>
      ) : null}
      {!input.trim() ? (
        <View className="gap-[10px] px-[16px] py-[12px]">
          {/* 探す前の入り口。まだ誰もフォローしていない人は、日本語の投稿やトレンドを眺めて人を見つけられる。
              フォローのある人は、つながりからのおすすめとトレンドへ */}
          <View className="gap-[6px] rounded-[16px] border border-line bg-panel p-[12px]">
            <Txt className="text-[13px] font-bold">{follows.size === 0 ? t("まずは眺めてみる") : t("見つける")}</Txt>
            <Txt tone="sub" className="text-[12px] leading-[18px]">
              {follows.size === 0 ? t("気になる人が見つかったら、プロフィールからフォローできます") : t("フォローしている人のつながりから、人を見つけられます")}
            </Txt>
            <View className="flex-row flex-wrap gap-[6px] pt-[2px]">
              {follows.size > 0 ? (
                <Button icon="compass" label={t("おすすめの人")} size="sm" variant="accent" hitSlop={SM_SLOP} onPress={() => router.push("/discover")} />
              ) : lang === "en" ? (
                <Button icon="globe" label={t("英語のフィードを見る")} size="sm" variant="accent" hitSlop={SM_SLOP} onPress={() => showFeed("english")} />
              ) : (
                <Button icon="globe" label={t("日本語フィードを見る")} size="sm" variant="accent" hitSlop={SM_SLOP} onPress={() => showFeed("japanese")} />
              )}
              <Button icon="trending" label={t("トレンドを見る")} size="sm" variant="accent" hitSlop={SM_SLOP} onPress={() => showFeed("trend")} />
            </View>
          </View>
          {/* 貼れるものの案内は、入り口のカードの下に小さく（はじめに目に入るのはカードの見出し） */}
          <Txt tone="sub" className="px-[2px] text-[11.5px] leading-[18px]">
            {t("name@domain の形のアドレスや、投稿の ID も貼れます")}
          </Txt>
        </View>
      ) : null}
    </View>
  );

  return (
    <ScreenFrame>
      <Window title={t("さがす")} onClose={goBack}>
        <View className="gap-[8px] px-[16px] py-[10px]">
          {author ? (
            <View className="flex-row items-center gap-[8px] self-start rounded-full bg-soft py-[4px] pl-[4px] pr-[6px]">
              <Avatar pubkey={author} size={22} />
              <Txt tone="accent" className="max-w-[220px] text-[12.5px] font-bold" numberOfLines={1}>
                {t("{name} の投稿の中", { name: authorName })}
              </Txt>
              <Pressable accessibilityRole="button" accessibilityLabel={t("人を限らずにさがす")} onPress={() => setAuthor("")} hitSlop={14}>
                <Icon name="close" size={14} tone="accent" />
              </Pressable>
            </View>
          ) : null}
          <TextField
            icon="search"
            value={input}
            onChangeText={(v) => {
              setInput(v);
              // 欄を空にしたら、前の検索の結果も片づける（案内と前の結果が一緒に出ていた）
              if (!v.trim()) setSubmitted("");
            }}
            placeholder={author ? t("この人の投稿の中の言葉") : t("言葉・名前・npub・#タグ")}
            accessibilityLabel={t("検索する言葉")}
            maxFontSizeMultiplier={1.3}
            returnKeyType="search"
            onSubmitEditing={() => confirm(input)}
            autoFocus
          />
        </View>
        <DashedLine />
        {textQuery ? (
          <NoteList
            feed={notes}
            header={header}
            only={devMode ? (e) => e.content.toLowerCase().includes(textQuery.toLowerCase()) : undefined}
            emptyText={t("見つかりませんでした")}
            // 見つからなかったときの次の一手：1 語ならタグの画面、いつもトレンド
            emptyAction={tagOfQuery ? { label: t("#{tag} のタグで見る", { tag: tagOfQuery }), icon: "hash", onPress: () => router.push(`/tag/${safeEncode(tagOfQuery)}`) } : undefined}
            emptySecondary={{ label: t("トレンドを見る"), icon: "trending", onPress: () => showFeed("trend") }}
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
