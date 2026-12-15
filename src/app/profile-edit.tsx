// 自分のプロフィール（kind 0）の編集。X・Instagram・Bluesky・Misskey の編集画面にならって：
//   - 上に本物と同じバナーとアイコン。押すと「写真を選ぶ（アイコンは正方形・バナーは 3:1 に切り取る）・URL を入れる・外す」
//   - 項目は「基本・本人確認と Zap の受け取り・そのほか・バッジ」に分け、NIP-05 とライトニングアドレスは打ったそばから確かめる
//   - 「見え方」で、保存する前の内容のプロフィールを見られる。保存は右上（変えていないときは押せない）と下
//   - 誕生日・ボット（NIP-24）、飾るバッジと並び（NIP-58 の kind 30008）も、ここで一緒に保存する
// 保存の直前に最新の kind 0 を取り直し、このアプリが知らない項目（ほかのクライアントが書いたもの）は消さずに残す
import { NDKEvent, NDKKind, NDKSubscriptionCacheUsage, profileFromEvent } from "@nostr-dev-kit/ndk";
import { useUserProfilesStore } from "@nostr-dev-kit/react";
import { Stack } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Pressable, ScrollView, View, type TextInput } from "react-native";

import { Button } from "@/components/Button";
import { DrawPad } from "@/components/draw/DrawPad";
import { Icon } from "@/components/icons/Icon";
import { openSheet } from "@/components/overlay/ActionSheet";
import { toast } from "@/components/overlay/Toast";
import { SkeletonRows } from "@/components/Placeholders";
import { BadgeShelf } from "@/components/profileEdit/BadgeShelf";
import { EditHeader } from "@/components/profileEdit/EditHeader";
import { Card, Field, type FieldStatus } from "@/components/profileEdit/Field";
import { IdentityEditor } from "@/components/profileEdit/IdentityEditor";
import { ProfilePreview } from "@/components/profileEdit/ProfilePreview";
import { ScreenFrame } from "@/components/ScreenFrame";
import { TextField } from "@/components/TextField";
import { SwitchFace } from "@/components/motion";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { scrollKeyboardAvoidBehavior } from "@/hooks/useKeyboardInset";
import { Alert } from "@/lib/alert";
import { CARD_COLOR_KEY, cardColorOf } from "@/lib/cardColor";
import { DEFAULT_PROFILE_LAYOUT, PROFILE_LAYOUT_KEY, profileLayoutOf, type ProfileLayoutId } from "@/lib/profileLayout";
import { LayoutPicker } from "@/components/profile/LayoutThumbs";
import { feedback } from "@/lib/feedback";
import { isMediaUrl } from "@/lib/mediaUrl";
import { goBack } from "@/lib/nav";
import { usePlay } from "@/lib/play/flags";
import { usePrefs } from "@/lib/prefs";
import { isBot, parseBirthday, type Birthday } from "@/lib/profileExtras";
import { pickMedia, uploadMedia, type PickedMedia } from "@/lib/upload";
import { fetchLatestOwn } from "@/nostr/actions";
import { useAccount } from "@/nostr/account";
import { badgesSeenAt, markBadgesSeen, saveProfileBadges, useReceivedBadges } from "@/nostr/badges";
import { ndk } from "@/nostr/ndk";
import { recheckNip05, useNip05 } from "@/nostr/nip05";
import { verified } from "@/nostr/sigQueue";
import { signAndPublishReplaceable } from "@/nostr/signers";
import { zapProviderPubkey } from "@/nostr/wallet";
import { ACCENTS, type AccentId } from "@/theme/themes";
import { isEnglish, t } from "@/i18n";

const FETCH_TIMEOUT_MS = 8000;

/** 手描きアイコン（遊び機能 drawAvatar）：落書きの紙を正方形で開く */
const AVATAR_TARGET = { kind: "avatar" } as const;

/** kind 0 の文字の項目（このアプリが書き換えるもの） */
const KEYS = ["display_name", "name", "about", "picture", "banner", "website", "nip05", "lud16"] as const;
type Key = (typeof KEYS)[number];

/** 切り取る形と大きさ（アイコンは正方形、バナーは X・Nostr のクライアントと同じ 3:1） */
const CROP = {
  picture: { pick: [1, 1] as [number, number], aspect: 1, maxWidth: 800 },
  banner: { pick: [3, 1] as [number, number], aspect: 3, maxWidth: 1500 },
};

/** 打ち終わってから少し待った値（打つたびに問い合わせない） */
function useSettled<T>(value: T, ms = 700): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return settled;
}

const NIP05_FORM = /^[a-z0-9._-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;
const LN_FORM = /^[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;

/** NIP-05：自分の公開鍵と結びついているか（打ち終わってから確かめる） */
function useNip05Status(me: string, value: string): FieldStatus | null {
  const v = useSettled(value.trim());
  // 「もう一度」：覚えている結果を 1 件だけ忘れて描き直す（useNip05 が聞き直す）
  const [, setAgain] = useState(0);
  const ok = useNip05(me, v && NIP05_FORM.test(v) ? v : undefined);
  if (!value.trim()) return { tone: "sub", text: t("名前@ドメイン の形。確かめられると、名前の下に ✓ つきで出ます") };
  if (!NIP05_FORM.test(value.trim())) return { tone: "hot", icon: "close", text: t("名前@ドメイン の形で入れてください（例：name@example.com）") };
  if (v !== value.trim() || ok === undefined) return { tone: "sub", text: t("確かめています…") };
  if (ok) return { tone: "accent", icon: "check", text: t("確かめられました。あなたの公開鍵と結びついています") };
  if (ok === false) return { tone: "hot", icon: "close", text: t("このアドレスに登録された公開鍵が、あなたのものと違います（ほかの人には ✓ なしで出ます）") };
  // 補足（灰色）と見分けられるよう、濃い文字と印で出す
  return {
    tone: "fg",
    icon: "clock",
    text: t("確かめられませんでした（サーバーに届かないか、まだ登録されていません）"),
    onRetry: () => {
      recheckNip05(me, v);
      setAgain((n) => n + 1);
    },
  };
}

/** ライトニングアドレス：Zap（NIP-57）を受け取れるか */
function useLightningStatus(value: string): FieldStatus | null {
  const v = useSettled(value.trim());
  const [st, setSt] = useState<{ for: string; nonce: number; result: string | null | undefined } | null>(null);
  // 「もう一度」で問い合わせ直す
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    if (!v || !LN_FORM.test(v)) return;
    let alive = true;
    void zapProviderPubkey(v).then((result) => alive && setSt({ for: v, nonce, result }));
    return () => {
      alive = false;
    };
  }, [v, nonce]);
  if (!value.trim()) return { tone: "sub", text: t("Zap を受け取るアドレス（例：name@walletofsatoshi.com）") };
  if (!LN_FORM.test(value.trim())) return { tone: "hot", icon: "close", text: t("名前@ドメイン の形で入れてください") };
  if (v !== value.trim() || st?.for !== v || st.nonce !== nonce) return { tone: "sub", text: t("確かめています…") };
  if (typeof st.result === "string") return { tone: "accent", icon: "zap", text: t("Zap を受け取れます") };
  if (st.result === null) return { tone: "hot", icon: "close", text: t("見つからないか、Zap（NIP-57）に対応していません。ふつうの送金だけ届くことがあります") };
  return { tone: "fg", icon: "clock", text: t("確かめられませんでした（ウォレットのサーバーに届きません）"), onRetry: () => setNonce((n) => n + 1) };
}

/** Web サイト：http(s):// がなければ https:// を付ける */
function withScheme(url: string): string {
  const v = url.trim();
  if (!v || /^[a-z][a-z0-9+.-]*:\/\//i.test(v)) return v;
  return `https://${v}`;
}

type Mode = "edit" | "preview";

export default function ProfileEditScreen() {
  const me = useAccount((s) => s.pubkey);
  const [raw, setRaw] = useState<Record<string, unknown> | null>(null);
  // kind 0 のタグ（NIP-30 の絵文字、NIP-39 の外部アカウントなど）も保存し直すときに残す
  const rawTags = useRef<string[][]>([]);
  const [found, setFound] = useState<boolean | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [initial, setInitial] = useState<Record<string, string>>({});
  // 誕生日（月・日・年を文字のまま持つ）とボット
  const [bday, setBday] = useState({ month: "", day: "", year: "" });
  const [initialBday, setInitialBday] = useState({ month: "", day: "", year: "" });
  const [bot, setBot] = useState(false);
  const [initialBot, setInitialBot] = useState(false);
  // 名刺の色（Noroshi だけの項目 noroshi_color。null は設定の色のまま）
  const [cardColor, setCardColor] = useState<AccentId | null>(null);
  const [initialCardColor, setInitialCardColor] = useState<AccentId | null>(null);
  // プロフィールの形（Noroshi だけの項目 noroshi_layout。null は選んでいない＝見る人には名刺）
  const [layout, setLayout] = useState<ProfileLayoutId | null>(null);
  const [initialLayout, setInitialLayout] = useState<ProfileLayoutId | null>(null);
  const [busy, setBusy] = useState(false);
  const edited = useRef(false);
  const [mode, setMode] = useState<Mode>("edit");
  const [showUrls, setShowUrls] = useState(false);
  const urlRefs = useRef<Partial<Record<"picture" | "banner", TextInput | null>>>({});
  const scrollRef = useRef<ScrollView>(null);

  // バッジ：もらったもの・いま飾っているもの（並び）
  const [badgeNonce, setBadgeNonce] = useState(0);
  const received = useReceivedBadges(me, badgeNonce);
  const [shown, setShown] = useState<string[] | null>(null);
  const [seenAt] = useState(() => (me ? badgesSeenAt(me) : 0));
  if (!received.loading && shown === null) setShown(received.shown);
  const badgesChanged = shown !== null && !received.loading && shown.join(",") !== received.shown.join(",");
  // 開いたら、もらったバッジは「見た」にする（次に開いたときは NEW を外す）
  useEffect(() => {
    if (!me || received.loading || received.list.length === 0) return;
    markBadgesSeen(me, Math.max(...received.list.map((r) => r.award.created_at ?? 0)));
  }, [me, received.loading, received.list]);

  const fetchLatest = async (): Promise<{ content: Record<string, unknown>; tags: string[][]; exists: boolean; createdAt?: number }> => {
    // リレーが応えないときも待ち続けないよう、上限時間を設ける（見つからない扱いにして、保存前に確認する）。
    // 署名を確かめた本物のうちいちばん新しいものを土台にする。偽のプロフィール（Lightning アドレスなどを差し替えたもの）を
    // 土台にすると、編集していない項目ごと、自分の署名で公開してしまう（Zap の行き先を変えられる）
    const fromRelay = await fetchLatestOwn(NDKKind.Metadata, me!, FETCH_TIMEOUT_MS);
    let event = fromRelay.event;
    if (!event && !fromRelay.answered) {
      // リレーが答えないときは、端末に覚えているもの（署名を確かめてから）
      const cached = await ndk
        .fetchEvent({ kinds: [NDKKind.Metadata], authors: [me!] }, { cacheUsage: NDKSubscriptionCacheUsage.ONLY_CACHE, groupable: false })
        .catch(() => null);
      if (cached && cached.pubkey === me && (await verified(cached))) event = cached;
    }
    if (!event) return { content: {}, tags: [], exists: false };
    try {
      return { content: JSON.parse(event.content) as Record<string, unknown>, tags: event.tags, exists: true, createdAt: event.created_at };
    } catch {
      return { content: {}, tags: event.tags, exists: true, createdAt: event.created_at };
    }
  };

  useEffect(() => {
    if (!me) return;
    let alive = true;
    fetchLatest()
      .then(({ content, tags, exists }) => {
        if (!alive) return;
        setRaw(content);
        rawTags.current = tags;
        setFound(exists);
        if (edited.current) return;
        const v: Record<string, string> = {};
        for (const k of KEYS) {
          const value = content[k] ?? (k === "display_name" ? content.displayName : undefined);
          v[k] = typeof value === "string" ? value : "";
        }
        setInitial(v);
        setValues(v);
        const b = parseBirthday(content.birthday);
        const bt = { month: b?.month ? String(b.month) : "", day: b?.day ? String(b.day) : "", year: b?.year ? String(b.year) : "" };
        setBday(bt);
        setInitialBday(bt);
        setBot(isBot(content.bot));
        setInitialBot(isBot(content.bot));
        setCardColor(cardColorOf(content));
        setInitialCardColor(cardColorOf(content));
        setLayout(profileLayoutOf(content));
        setInitialLayout(profileLayoutOf(content));
      })
      .catch(() => {
        if (alive) {
          setRaw({});
          setFound(false);
        }
      });
    return () => {
      alive = false;
    };
    // 開いたときに 1 回だけ読む
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me]);

  const set = (key: Key, value: string) => {
    edited.current = true;
    setValues((v) => ({ ...v, [key]: value }));
  };
  const val = (k: Key) => values[k] ?? "";

  // 誕生日の確かめ（月と日がそろっていれば有効。年は空でよい）
  const birthday: Birthday | null = (() => {
    const m = Number(bday.month);
    const d = Number(bday.day);
    const y = Number(bday.year);
    if (!bday.month && !bday.day && !bday.year) return null;
    if (!Number.isInteger(m) || m < 1 || m > 12 || !Number.isInteger(d) || d < 1 || d > new Date(2024, m, 0).getDate()) return null;
    if (bday.year && (!Number.isInteger(y) || y < 1900 || y > new Date().getFullYear())) return null;
    return { month: m, day: d, ...(bday.year ? { year: y } : {}) };
  })();
  const bdayFilled = !!(bday.month || bday.day || bday.year);
  const bdayError = bdayFilled && !birthday;
  const bdayChanged = bday.month !== initialBday.month || bday.day !== initialBday.day || bday.year !== initialBday.year;

  const fieldsChanged = KEYS.some((k) => val(k).trim() !== (initial[k] ?? "").trim());
  const profileChanged = fieldsChanged || bdayChanged || bot !== initialBot || cardColor !== initialCardColor || layout !== initialLayout;
  const dirty = profileChanged || badgesChanged;

  const nip05Status = useNip05Status(me ?? "", val("nip05"));
  const lnStatus = useLightningStatus(val("lud16"));

  /** 変えたまま閉じようとしたら確かめる */
  const close = () => {
    if (!dirty || busy) return goBack();
    Alert.alert(t("変更を保存していません"), t("このまま閉じると、入力した内容は消えます。"), [
      { text: t("やめる"), style: "cancel" },
      { text: t("閉じる"), style: "destructive", onPress: goBack },
    ]);
  };

  // アイコン・バナー：写真を選んで切り取り、自分の Blossom サーバーへ上げる
  const mediaServer = usePrefs((s) => s.mediaServer);
  const [uploading, setUploading] = useState<"picture" | "banner" | null>(null);
  // 手描きアイコン：描いた絵（正方形の PNG）を、選んだ写真と同じ道筋で上げる
  const drawAvatarOn = usePlay("drawAvatar");
  const [drawingAvatar, setDrawingAvatar] = useState(false);
  const upload = async (key: "picture" | "banner", drawn?: PickedMedia) => {
    try {
      const picked = drawn ?? (await pickMedia({ crop: CROP[key].pick })).find((m) => m.mime.startsWith("image/"));
      if (!picked) return;
      setUploading(key);
      const up = await uploadMedia(picked, mediaServer, { aspect: CROP[key].aspect, maxWidth: CROP[key].maxWidth });
      set(key, up.url);
      feedback.sent();
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setUploading(null);
    }
  };
  const imageMenu = (key: "picture" | "banner") => {
    openSheet({
      title: key === "picture" ? t("アイコン") : t("バナー"),
      items: [
        { label: t("写真を選ぶ"), icon: "image-plus", hint: key === "picture" ? t("正方形に切り取ります") : t("横長（3:1）に切り取ります"), onPress: () => void upload(key) },
        ...(key === "picture" && drawAvatarOn ? [{ label: t("描いて作る"), icon: "pencil" as const, hint: t("落書きの紙に描いた絵を、アイコンにします"), onPress: () => setDrawingAvatar(true) }] : []),
        {
          label: t("画像の URL を入れる"),
          icon: "link",
          onPress: () => {
            setShowUrls(true);
            setTimeout(() => {
              scrollRef.current?.scrollToEnd({ animated: true });
              urlRefs.current[key]?.focus();
            }, 250);
          },
        },
        ...(val(key) ? [{ label: key === "picture" ? t("アイコンを外す") : t("バナーを外す"), icon: "trash" as const, tone: "hot" as const, onPress: () => set(key, "") }] : []),
      ],
    });
  };

  /** 保存の前の確認：画像の URL は https:// で始まっているか（開発のテスト用リレーのときだけ、このパソコンの http も）・誕生日の形 */
  const problems = (): string[] => {
    const out: string[] = [];
    for (const k of ["picture", "banner"] as const) {
      const v = val(k).trim();
      if (v && !isMediaUrl(v)) out.push(k === "picture" ? t("アイコンの画像の URL は https:// から始めてください") : t("バナーの画像の URL は https:// から始めてください"));
    }
    if (bdayError) out.push(t("誕生日は、月と日をそろえて入れてください（年はなくてもかまいません）"));
    return out;
  };

  const publish = async () => {
    if (!me) return;
    setBusy(true);
    try {
      if (profileChanged) {
        // ほかの端末で変えた内容を消さないよう、保存の直前にもう一度取り直して重ねる。
        // 取り直せなかったときは、開いたときに読めた内容を土台にする（空から作り直さない）
        const latest = await fetchLatest().catch(() => null);
        const base = latest?.exists ? latest : { content: raw ?? {}, tags: rawTags.current };
        const next: Record<string, unknown> = { ...base.content };
        for (const k of KEYS) {
          const value = (k === "website" ? withScheme(val(k)) : val(k)).trim();
          if (value) next[k] = value;
          else delete next[k];
        }
        // 古いクライアント向けの displayName もそろえる
        if ("displayName" in next || values.display_name) next.displayName = next.display_name;
        if (!next.displayName) delete next.displayName;
        if (birthday) next.birthday = birthday;
        else delete next.birthday;
        if (bot) next.bot = true;
        else delete next.bot;
        if (cardColor) next[CARD_COLOR_KEY] = cardColor;
        else delete next[CARD_COLOR_KEY];
        if (layout) next[PROFILE_LAYOUT_KEY] = layout;
        else delete next[PROFILE_LAYOUT_KEY];

        const event = new NDKEvent(ndk, { kind: NDKKind.Metadata, content: JSON.stringify(next), tags: base.tags, pubkey: me });
        await signAndPublishReplaceable(event, (latest?.exists ? (latest.createdAt ?? 0) : 0) + 1);
        useUserProfilesStore.getState().setProfile(me, profileFromEvent(event));
      }
      if (badgesChanged && shown) {
        const removed = received.shown.filter((c) => !shown.includes(c));
        await saveProfileBadges(received.profileList, shown, received.list, removed);
        setBadgeNonce((n) => n + 1);
      }
      feedback.sent();
      toast(t("プロフィールを保存しました"));
      goBack();
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(false);
    }
  };

  const save = () => {
    if (!dirty || busy) return;
    const found_ = problems();
    if (found_.length > 0) {
      feedback.error();
      toast(found_[0], "error");
      return;
    }
    if (profileChanged && found === false) {
      Alert.alert(
        t("プロフィールが見つかりません"),
        t("リレーから今のプロフィールを読めませんでした。このまま保存すると、ここに入力した内容だけのプロフィールになります。"),
        [
          { text: t("やめる"), style: "cancel" },
          { text: t("保存する"), onPress: publish },
        ],
      );
    } else void publish();
  };

  /** 写真を上げているあいだは保存しない（黙って押せなくせず、押したらわけを出す） */
  const trySave = () => {
    if (uploading !== null) {
      toast(t("写真を置き終わるまでお待ちください"));
      return;
    }
    save();
  };



  return (
    <ScreenFrame>
      {/* 変えたままのときは、iOS の左の端からはらう「戻る」を止める（確かめずに入力が消えていた）。戻るボタンなら確かめてから閉じる */}
      <Stack.Screen options={{ gestureEnabled: !dirty || busy }} />
      <KeyboardAvoidingView className="flex-1" behavior={scrollKeyboardAvoidBehavior}>
        <Window
          title={t("プロフィールを編集")}
          onClose={close}
          right={
            // 下の「署名して保存」と同じ部品・同じ動き（押すと沈む）。写真を上げているあいだは、押すとわけを出す
            <Button size="sm" variant={dirty ? "primary" : "outline"} label={busy ? t("保存中…") : t("保存")} accessibilityLabel={t("保存")} disabled={!dirty || busy} onPress={trySave} />
          }
        >
          {raw === null || !me ? (
            <SkeletonRows count={4} />
          ) : (
            <ScrollView ref={scrollRef} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive" contentContainerStyle={{ paddingBottom: 24, width: "100%", maxWidth: 640, alignSelf: "center" }}>
              {/* 編集と見え方の切り替え */}
              <View className="flex-row gap-[4px] self-center rounded-full bg-chip p-[3px]" style={{ marginVertical: 10 }}>
                {(
                  [
                    { id: "edit", label: t("編集"), icon: "pencil" },
                    { id: "preview", label: t("見え方"), icon: "eye" },
                  ] as const
                ).map((tab) => (
                  <Pressable
                    key={tab.id}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: mode === tab.id }}
                    aria-selected={mode === tab.id}
                    accessibilityLabel={tab.label}
                    onPress={() => setMode(tab.id)}
                    className={`flex-row items-center gap-[5px] rounded-full px-[16px] py-[7px] ${mode === tab.id ? "bg-panel" : ""}`}
                  >
                    <Icon name={tab.icon} size={14} tone={mode === tab.id ? "accent" : "sub"} />
                    <Txt tone={mode === tab.id ? "accent" : "sub"} className="text-[13px] font-bold">
                      {tab.label}
                    </Txt>
                  </Pressable>
                ))}
              </View>

              {mode === "preview" ? (
                <View className="mx-[12px] overflow-hidden rounded-[18px] border border-line bg-panel">
                  <ProfilePreview
                    pubkey={me}
                    values={{ ...values, website: withScheme(val("website")) }}
                    birthday={birthday}
                    bot={bot}
                    badges={(shown ?? []).map((c) => received.list.find((r) => r.badge.coord === c)).filter((r) => !!r)}
                    layout={layout ?? DEFAULT_PROFILE_LAYOUT}
                    accent={cardColor}
                  />
                </View>
              ) : (
                <>
                  <View className="mx-[12px] mb-[12px] overflow-hidden rounded-[18px] border border-line bg-panel pb-[12px]">
                    <EditHeader pubkey={me} picture={val("picture")} banner={val("banner")} busy={uploading} onAvatar={() => imageMenu("picture")} onBanner={() => imageMenu("banner")} />
                    <Txt tone="sub" className="px-[16px] pt-[8px] text-[12px] leading-[18px]">
                      {t("アイコン・バナーを押すと、写真を選べます（上げ先は設定の画像サーバー）")}
                    </Txt>
                  </View>

                  <Card title={t("基本")} icon="user">
                    <Field label={t("表示名")} value={val("display_name")} onChange={(v) => set("display_name", v)} initial={initial.display_name} count={48} placeholder={t("例：のろし")}
                      autoCapitalize="none"
                      hint={!val("display_name").trim() && val("name").trim() ? t("空のときは、ユーザー名が表示されます") : undefined}
                    />
                    <Field
                      label={t("ユーザー名")}
                      value={val("name")}
                      onChange={(t) => set("name", t)}
                      initial={initial.name}
                      placeholder={t("例：noroshi")}
                      status={/\s/.test(val("name").trim()) ? { tone: "hot", text: t("空白を入れないことをおすすめします（@ のうしろに出すクライアントがあります）") } : null}
                      hint={t("英数字の短い名前。表示名がないときに使われます")}
                    />
                    <Field label={t("自己紹介")} value={val("about")} onChange={(v) => set("about", v)} initial={initial.about} count={300} multiline placeholder={t("好きなこと・やっていること・リンクなど")} hint={t("改行・リンク・#タグ・絵文字がそのまま出ます（「見え方」で確かめられます）")} />
                    <Field
                      label={t("Web サイト")}
                      value={val("website")}
                      onChange={(t) => set("website", t)}
                      initial={initial.website}
                      placeholder="example.com"
                      keyboardType="url"
                      onBlur={() => val("website").trim() && set("website", withScheme(val("website")))}
                      hint={t("https:// は付けなくてもかまいません")}
                    />
                  </Card>

                  <Card title={t("本人確認と Zap の受け取り")} icon="check">
                    <Field label={t("本人確認のアドレス（NIP-05）")} value={val("nip05")} onChange={(t) => set("nip05", t)} initial={initial.nip05} placeholder="name@example.com" keyboardType="email-address" status={nip05Status} />
                    <Field
                      label={t("ライトニングアドレス")}
                      value={val("lud16")}
                      onChange={(t) => set("lud16", t)}
                      initial={initial.lud16}
                      placeholder="name@wallet.example"
                      keyboardType="email-address"
                      status={lnStatus}
                      hint={t("入れると Zap（ビットコインの投げ銭）を受け取れます。ウォレットのアプリに書いてあります")}
                    />
                  </Card>

                  <Card title={t("そのほか")} icon="sliders">
                    <View className="gap-[6px]">
                      <View className="flex-row items-center">
                        <Txt className="flex-1 text-[13px] font-bold">{t("誕生日")}</Txt>
                        {bdayFilled ? (
                          <Pressable accessibilityRole="button" accessibilityLabel={t("誕生日を消す")} hitSlop={6} onPress={() => setBday({ month: "", day: "", year: "" })}>
                            <Txt tone="accent" className="text-[12px] font-bold">
                              {t("消す")}
                            </Txt>
                          </Pressable>
                        ) : null}
                      </View>
                      <View className="flex-row items-center gap-[6px]">
                        <View style={{ width: 70 }}>
                          <TextField value={bday.month} onChangeText={(v) => setBday((b) => ({ ...b, month: v.replace(/\D/g, "").slice(0, 2) }))} placeholder={isEnglish() ? "MM" : "月" /* i18n-ignore（「月」「日」はほかの画面では別の訳になる） */} keyboardType="number-pad" accessibilityLabel={t("誕生日の月")} />
                        </View>
                        {isEnglish() ? null : <Txt tone="sub">月</Txt> /* i18n-ignore（英語では入力欄の文字だけで伝える） */}
                        <View style={{ width: 70 }}>
                          <TextField value={bday.day} onChangeText={(v) => setBday((b) => ({ ...b, day: v.replace(/\D/g, "").slice(0, 2) }))} placeholder={isEnglish() ? "DD" : "日" /* i18n-ignore */} keyboardType="number-pad" accessibilityLabel={t("誕生日の日")} />
                        </View>
                        {isEnglish() ? null : <Txt tone="sub">日</Txt> /* i18n-ignore（英語では入力欄の文字だけで伝える） */}
                        <View style={{ width: 92 }}>
                          <TextField value={bday.year} onChangeText={(v) => setBday((b) => ({ ...b, year: v.replace(/\D/g, "").slice(0, 4) }))} placeholder={t("年（任意）")} keyboardType="number-pad" accessibilityLabel={t("誕生日の年")} />
                        </View>
                      </View>
                      <Txt tone={bdayError ? "hot" : "sub"} className="text-[12px] leading-[17px]">
                        {bdayError ? t("月と日をそろえて入れてください（年はなくてもかまいません）") : t("当日はプロフィールに「今日が誕生日 🎉」と出ます。年は入れなくても大丈夫です")}
                      </Txt>
                    </View>
                    <Pressable
                      accessibilityRole="switch"
                      accessibilityLabel={t("ボットのアカウント")}
                      accessibilityState={{ checked: bot }}
                      onPress={() => {
                        feedback.tap();
                        setBot(!bot);
                      }}
                      className="flex-row items-center gap-[12px]"
                    >
                      <View className="flex-1 gap-[2px]">
                        <Txt className="text-[13px] font-bold">{t("ボットのアカウント")}</Txt>
                        <Txt tone="sub" className="text-[12px] leading-[17px]">
                          {t("自動で投稿するアカウントなら、名前の横に「ボット」と出します")}
                        </Txt>
                      </View>
                      <SwitchFace on={bot} />
                    </Pressable>
                  </Card>

                  <Card title={t("名刺の色")} icon="layers">
                    <Txt tone="sub" className="text-[12px] leading-[18px]">
                      {t("プロフィールの名刺（ボタン・輪・QR コード）をこの色で塗ります。Noroshi で見た人に伝わります（ほかのアプリでは変わりません）")}
                    </Txt>
                    <View className="flex-row flex-wrap gap-[10px]">
                      {[{ id: null, label: t("なし"), light: null }, ...ACCENTS].map((a) => {
                        const on = cardColor === a.id;
                        return (
                          <Pressable
                            key={a.id ?? "none"}
                            accessibilityRole="radio"
                            accessibilityState={{ checked: on }}
                            aria-checked={on}
                            accessibilityLabel={t("名刺の色：{color}", { color: t(a.label) })}
                            onPress={() => {
                              feedback.tap();
                              setCardColor(a.id);
                            }}
                            className="items-center gap-[4px]"
                          >
                            <View
                              className={`h-[40px] w-[40px] items-center justify-center rounded-full border-2 ${on ? "border-fg" : "border-line"}`}
                              style={{ backgroundColor: a.light ? a.light.accent : "transparent" }}
                            >
                              {on ? <Icon name="check" size={18} tone={a.light ? "panel" : "fg"} weight={3} /> : null}
                            </View>
                            <Txt tone={on ? "fg" : "sub"} className="text-[11px] font-bold">
                              {t(a.label)}
                            </Txt>
                          </Pressable>
                        );
                      })}
                    </View>
                  </Card>

                  <Card title={t("プロフィールの形")} icon="grid">
                    <Txt tone="sub" className="text-[12px] leading-[18px]">
                      {t("あなたのプロフィールを、Noroshi で見た人にこの形で見せます（見る人が自分の形に決めているときは、そちら）。「見え方」で確かめられます")}
                    </Txt>
                    <LayoutPicker<ProfileLayoutId> label={t("プロフィールの形")} value={layout ?? DEFAULT_PROFILE_LAYOUT} onChange={setLayout} />
                  </Card>

                  <Card title={t("GitHub とのつながり")} icon="link">
                    <IdentityEditor pubkey={me} />
                  </Card>

                  <Card title={t("バッジ")} icon="award">
                    <BadgeShelf received={received.list} loading={received.loading} shown={shown ?? []} onChange={setShown} seenAt={seenAt} />
                  </Card>

                  <Card
                    title={t("画像の URL")}
                    icon="image"
                    right={
                      <Pressable accessibilityRole="button" accessibilityLabel={showUrls ? t("画像の URL を閉じる") : t("画像の URL を開く")} hitSlop={8} onPress={() => setShowUrls(!showUrls)}>
                        <View style={{ transform: [{ rotate: showUrls ? "180deg" : "0deg" }] }}>
                          <Icon name="chevron-down" size={18} tone="sub" />
                        </View>
                      </Pressable>
                    }
                  >
                    {showUrls ? (
                      <>
                        <Field
                          label={t("アイコン画像の URL")}
                          value={val("picture")}
                          onChange={(v) => set("picture", v)}
                          initial={initial.picture}
                          placeholder="https://…"
                          keyboardType="url"
                          inputRef={(r: TextInput | null) => {
                            urlRefs.current.picture = r;
                          }}
                          status={val("picture").trim() && !isMediaUrl(val("picture").trim()) ? { tone: "hot", text: t("https:// から始まる URL を入れてください") } : null}
                        />
                        <Field
                          label={t("バナー画像の URL")}
                          value={val("banner")}
                          onChange={(v) => set("banner", v)}
                          initial={initial.banner}
                          placeholder="https://…"
                          keyboardType="url"
                          inputRef={(r: TextInput | null) => {
                            urlRefs.current.banner = r;
                          }}
                          status={val("banner").trim() && !isMediaUrl(val("banner").trim()) ? { tone: "hot", text: t("https:// から始まる URL を入れてください") } : null}
                        />
                      </>
                    ) : (
                      <Txt tone="sub" className="text-[12px]">
                        {t("写真の代わりに、置いてある画像の URL を入れるとき")}
                      </Txt>
                    )}
                  </Card>
                </>
              )}

              <View className="flex-row items-center justify-end gap-[10px] px-[12px] pt-[4px]">
                {dirty ? (
                  <Txt tone="sub" className="flex-1 text-[12px]">
                    {t("保存していない変更があります")}
                  </Txt>
                ) : null}
                <Button label={dirty ? (busy ? t("署名して保存しています…") : t("署名して保存")) : t("変更はありません")} variant="primary" size="lg" disabled={!dirty || busy} onPress={trySave} />
              </View>
            </ScrollView>
          )}
        </Window>
      </KeyboardAvoidingView>
      {/* 手描きアイコン：描き終えたら、写真と同じ道筋で置いて、アイコンの欄に入れる（保存は「署名して保存」） */}
      {drawAvatarOn ? (
        <DrawPad
          visible={drawingAvatar}
          target={AVATAR_TARGET}
          owner={me}
          onClose={() => setDrawingAvatar(false)}
          onDone={(m) => {
            setDrawingAvatar(false);
            void upload("picture", m);
          }}
        />
      ) : null}
    </ScreenFrame>
  );
}
