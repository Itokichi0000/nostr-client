// スマホのメニュー（下の「メニュー」タブ）。いちばん上にさがす欄、その下にまとまりごとの一覧カード（1 行に 1 つ、名前を大きく・ひとことの説明つき）
// （自分のプロフィール・編集・QR コードは「マイページ」タブ。設定は「自分のもの」のいちばん初めと、マイページの右上の歯車）。
// 2026-11-16 本人の選んだ M1：前の 4 列のマス目は、同じ大きさの色の四角が並び、どれが何かわかりにくかった。
// 色はまとまりごとに 1 色（menuItems.ts の color）。形はぷっくり（下に厚み）
import { countRender } from "@/nostr/diagnostics";
import { router, useScrollToTop } from "expo-router";
import { useMemo, useRef, useState } from "react";
import { ScrollView, View, useWindowDimensions } from "react-native";

import { SignerBanner } from "@/components/account/SignerBanner";
import { useAccountSwitcher } from "@/components/account/switcher";
import { Enter } from "@/components/Enter";
import { Icon, type IconName } from "@/components/icons/Icon";
import { MOTION, RowPress, Squish } from "@/components/motion";
import { explainReadonly } from "@/components/note/noteMenu";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { t, useLang } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { openHelp } from "@/lib/help";
import { useScrollTopSignal } from "@/lib/scrollTopSignal";
import { useCanSign } from "@/nostr/account";
import { useNewFootprints } from "@/nostr/footprints";
import { useTheme } from "@/theme/ThemeProvider";
import { mixColor } from "@/theme/themes";
import { MENU_SECTIONS, type MenuItem, type MenuSection } from "./menuItems";
import { usePlayCheck } from "@/lib/play/flags";
import { usePrefs } from "@/lib/prefs";
import { useSimpleMode } from "@/lib/simpleMode";
import { Notice } from "@/components/RoundIconButton";

/** 一覧の 1 行：まとまりの色のアイコン・名前・ひとことの説明・› */
function Row({ item, section, locked, count, first }: { item: MenuItem; section: MenuSection; locked: boolean; count: number; first: boolean }) {
  const { colors } = useTheme();
  const english = useLang() === "en";
  const name = english && item.shortEn ? item.shortEn : t(item.label);
  // 文字を大きくする設定では、ひとことの説明を 2 行まで（1 行だと冒頭しか読めなかった）
  const big = useWindowDimensions().fontScale > 1.3;
  return (
    <RowPress
      accessibilityRole="button"
      accessibilityLabel={count > 0 ? t("{label}（新しく {n} 人）", { label: t(item.label), n: count }) : t(item.label)}
      accessibilityHint={locked ? t("署名方式でログインすると使えます") : t(item.desc)}
      onPress={() => {
        if (locked) return explainReadonly();
        feedback.tap();
        router.push(item.path as never);
      }}
    >
      <View className="flex-row items-center gap-[12px] px-[12px] py-[10px]">
        {/* 区切り線は名前の左端から（アイコンの下まで引くと、横線ばかりが目立った。設定の一覧と同じ形） */}
        {first ? null : <View pointerEvents="none" style={{ position: "absolute", top: 0, left: 64, right: 0, height: 1, backgroundColor: colors.line }} />}
        {/* 下の厚み（3）の分だけ上にもあけて、アイコンを四角の真ん中に置く */}
        <View
          className="items-center justify-center"
          style={{ width: 40, height: 40, borderRadius: 13, paddingTop: 3, backgroundColor: section.color, borderBottomWidth: 3, borderBottomColor: mixColor(section.color, "#000000", 0.24), opacity: locked ? 0.5 : 1 }}
        >
          <Icon name={item.icon} size={20} color="#ffffff" weight={2.2} />
        </View>
        <View className="flex-1" style={{ minWidth: 0 }}>
          <Txt className="text-[15.5px] font-bold" numberOfLines={1}>
            {name}
          </Txt>
          <Txt tone="sub" className="text-[12px] leading-[17px]" numberOfLines={big ? 2 : 1}>
            {t(item.desc)}
          </Txt>
        </View>
        {count > 0 ? (
          <View className="h-[22px] min-w-[22px] items-center justify-center rounded-full bg-hot px-[6px]">
            <Txt tone="panel" className="text-[11px] font-bold" maxFontSizeMultiplier={1}>
              {count > 99 ? "99+" : `${count}`}
            </Txt>
          </View>
        ) : locked ? (
          <Icon name="lock" size={15} tone="sub" />
        ) : null}
        <Icon name="chevron-right" size={18} tone="sub" weight={2.2} />
      </View>
    </RowPress>
  );
}

/** まとまり：色の点つきの見出しと、一覧のカード。はじめて開いたとき、上から順にふわっと出る */
function Section({ section, order, children }: { section: MenuSection; order: number; children: React.ReactNode }) {
  const { colors, light } = useTheme();
  return (
    <Enter playKey="menu" kind="rise" delay={Math.min(order, 4) * 50}>
      <View className="mx-[16px] gap-[8px]">
        <View className="flex-row items-center gap-[8px] px-[4px]">
          <View style={{ width: 14, height: 14, borderRadius: 4, backgroundColor: section.color }} />
          <Txt round className="text-[15px]" accessibilityRole="header">
            {t(section.title)}
          </Txt>
        </View>
        <View
          style={{ borderRadius: 20, backgroundColor: colors.panel, borderWidth: 1.5, borderColor: colors.line, borderBottomWidth: 4, borderBottomColor: mixColor(colors.line, colors.fg, light ? 0.08 : 0.12), overflow: "hidden" }}
        >
          {children}
        </View>
      </View>
    </Enter>
  );
}

/** いちばん下の小さな札（ほかの場所からも開けるもの） */
function Pill({ icon, label, onPress, hint }: { icon: IconName; label: string; onPress: () => void; hint?: string }) {
  const { colors } = useTheme();
  return (
    <Squish
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      onPress={() => {
        feedback.tap();
        onPress();
      }}
      to={MOTION.pressIcon}
      faceStyle={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        borderRadius: 999,
        paddingHorizontal: 13,
        paddingVertical: 10,
        backgroundColor: colors.panel,
        borderWidth: 1,
        borderColor: colors.line,
      }}
    >
      <Icon name={icon} size={15} tone="sub" />
      <Txt className="text-[12.5px] font-bold">{label}</Txt>
    </Squish>
  );
}

export function MenuHome({ pubkey }: { pubkey: string }) {
  countRender("MenuHome");
  const canSign = useCanSign();
  const footprints = useNewFootprints(pubkey);
  const openAccounts = useAccountSwitcher();
  const { colors } = useTheme();
  const [query, setQuery] = useState("");
  // 下のメニューの「メニュー」をもう一度押したら先頭へ（パソコンの左のメニューも）
  const scrollRef = useRef<ScrollView>(null);
  useScrollToTop(scrollRef);
  useScrollTopSignal(() => scrollRef.current?.scrollTo({ y: 0, animated: true }));
  // さがす：名前・ひとこと・説明（いまの言葉）に、打った文字が入っているものだけ
  const q = query.trim().toLowerCase();
  const playOn = usePlayCheck();
  // かんたん表示（はじめのうち）：慣れてから使う機能は隠す。さがしたときは全部から探す
  const simple = useSimpleMode();
  const setSimpleMode = usePrefs((s) => s.setSimpleMode);
  const sections = useMemo(
    () =>
      MENU_SECTIONS.map((sec) => {
        // 遊び機能の画面は、その機能がオンのときだけ出す
        const items = sec.items.filter((it) => (!it.play || playOn(it.play)) && (q || !simple || !it.advanced));
        return {
          ...sec,
          items: q ? items.filter((it) => [it.label, it.short ?? "", it.tag, it.desc].some((w) => t(w).toLowerCase().includes(q) || w.toLowerCase().includes(q))) : items,
        };
      }).filter((sec) => sec.items.length > 0),
    [q, playOn, simple],
  );
  // いちばん下の札（ほかの場所からも開けるもの）。さがしているあいだは、名前・説明が合うものだけを出す
  const allPills: { icon: IconName; label: string; hint: string; onPress: () => void }[] = [
    { icon: "article", label: t("使い方"), hint: t("Noroshi の使い方と、よくある質問"), onPress: openHelp },
    { icon: "shield", label: t("安全（スパム対策）"), hint: t("知らない人・スパムを止める、籠城モード"), onPress: () => router.push({ pathname: "/settings", params: { section: "safety" } }) },
    { icon: "sliders", label: t("ホームのフィード"), hint: t("ホームの上に出すフィードを選ぶ"), onPress: () => router.push("/home-feeds") },
    { icon: "switch", label: t("アカウントの切り替え"), hint: t("別のアカウントを足して、切り替えて使えます"), onPress: openAccounts },
  ];
  const pills = q ? allPills.filter((p) => p.label.toLowerCase().includes(q) || p.hint.toLowerCase().includes(q)) : allPills;
  const nothing = sections.length === 0 && pills.length === 0;
  // 設定の言葉（ダークモード・ミュートなど）は、設定の中の検索に渡す
  const searchSettings = () => router.push({ pathname: "/settings", params: { q: query.trim() } });
  // キーボードの「検索」：当たりがちょうど 1 つなら、それを開く
  const submit = () => {
    if (!q) return;
    const rows = sections.flatMap((sec) => sec.items);
    if (rows.length + pills.length !== 1) return;
    const row = rows[0];
    if (!row) return pills[0].onPress();
    if (row.sign && !canSign) return explainReadonly();
    router.push(row.path as never);
  };
  return (
    <ScrollView ref={scrollRef} className="flex-1 bg-page" keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets contentContainerStyle={{ paddingTop: 12, paddingBottom: 28, gap: 18 }}>
      <SignerBanner />
      {simple && !q ? (
        <Notice
          icon="compass"
          label={t("すべての機能を出す")}
          onPress={() => setSimpleMode("off")}
          right={
            <Txt tone="accent" round className="text-[13px]">
              {t("すべて出す")}
            </Txt>
          }
        >
          <Txt className="text-[13px] leading-[19px]">{t("はじめのうちは、よく使う機能だけを並べています（フォローが 10 人になると全部出ます）")}</Txt>
        </Notice>
      ) : null}
      <View className="mx-[16px] flex-row items-center gap-[8px]">
        <View className="flex-1">
          <TextField icon="search" surface="panel" value={query} onChangeText={setQuery} placeholder={t("機能をさがす")} accessibilityLabel={t("機能をさがす")} maxFontSizeMultiplier={1.3} returnKeyType="search" clearButtonMode="while-editing" onSubmitEditing={submit} />
        </View>
      </View>
      {sections.map((section, si) => (
        <Section key={section.title} section={section} order={si}>
          {section.items.map((item, i) => (
            <Row key={item.path} item={item} section={section} first={i === 0} locked={!!item.sign && !canSign} count={item.badge === "footprints" ? footprints : 0} />
          ))}
        </Section>
      ))}
      {nothing ? (
        <Txt tone="sub" className="px-[20px] text-center text-[13px]">
          {t("「{q}」に合う機能はありません", { q: query.trim() })}
        </Txt>
      ) : null}
      {pills.length > 0 || q ? (
        <View className="mx-[16px] flex-row flex-wrap justify-center gap-[8px]">
          {pills.map((p) => (
            <Pill key={p.label} icon={p.icon} label={p.label} onPress={p.onPress} hint={p.hint} />
          ))}
          {q ? <Pill icon="search" label={t("設定の中をさがす")} onPress={searchSettings} hint={t("「{q}」を設定の中でさがす", { q: query.trim() })} /> : null}
        </View>
      ) : null}
      <Txt tone="sub" className="px-[20px] text-center text-[11px] leading-[17px]" style={{ color: colors.sub }}>
        {t("Noroshi — 丘から丘へ合図を運ぶ狼煙のように、リレーが投稿を運ぶ Nostr クライアント")}
      </Txt>
    </ScrollView>
  );
}
