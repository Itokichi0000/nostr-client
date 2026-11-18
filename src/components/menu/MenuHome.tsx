// スマホのメニュー（下の「メニュー」タブ）。いちばん上にさがす欄、その下にまとまりごとの一覧カード（1 行に 1 つ、名前を大きく・ひとことの説明つき）
// （自分のプロフィール・編集・QR コードは「マイページ」タブ。設定は「自分のもの」のいちばん初めと、マイページの右上の歯車）。
// 2026-11-16 本人の選んだ M1：前の 4 列のマス目は、同じ大きさの色の四角が並び、どれが何かわかりにくかった。
// 色はまとまりごとに 1 色（menuItems.ts の pop・color）。形は着せ替えで変わる（ポップは太い線とずらした影、いつもはぷっくり）
import { router, useScrollToTop } from "expo-router";
import { useMemo, useRef, useState } from "react";
import { ScrollView, View } from "react-native";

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
import { useSkin, useTheme } from "@/theme/ThemeProvider";
import { mixColor } from "@/theme/themes";
import { MENU_SECTIONS, type MenuItem, type MenuSection } from "./menuItems";
import { usePlayCheck } from "@/lib/play/flags";

/** 一覧の 1 行：まとまりの色のアイコン・名前・ひとことの説明・› */
function Row({ item, section, locked, count, first }: { item: MenuItem; section: MenuSection; locked: boolean; count: number; first: boolean }) {
  const { colors } = useTheme();
  const { pop, skin, chipLine } = useSkin();
  const english = useLang() === "en";
  const name = english && item.shortEn ? item.shortEn : t(item.label);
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
      <View
        className="flex-row items-center gap-[12px] px-[12px] py-[10px]"
        style={first ? undefined : { borderTopWidth: pop ? Math.max(1.5, chipLine - 0.5) : 1, borderTopColor: pop ? skin.ink : colors.line }}
      >
        <View
          className="items-center justify-center"
          style={
            pop
              ? { width: 40, height: 40, borderRadius: 12, backgroundColor: section.pop, borderWidth: chipLine, borderColor: skin.ink, opacity: locked ? 0.5 : 1 }
              : { width: 40, height: 40, borderRadius: 13, backgroundColor: section.color, borderBottomWidth: 3, borderBottomColor: mixColor(section.color, "#000000", 0.24), opacity: locked ? 0.5 : 1 }
          }
        >
          <Icon name={item.icon} size={20} color={pop ? skin.hi.hiText : "#ffffff"} weight={pop ? 2.5 : 2.2} />
        </View>
        <View className="flex-1" style={{ minWidth: 0 }}>
          <Txt className="text-[15.5px] font-bold" numberOfLines={1}>
            {name}
          </Txt>
          <Txt tone="sub" className="text-[12px] leading-[17px]" numberOfLines={1}>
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
        <Icon name="chevron-right" size={18} tone={pop ? "fg" : "sub"} weight={pop ? 2.6 : 2.2} />
      </View>
    </RowPress>
  );
}

/** まとまり：色の点つきの見出しと、一覧のカード。はじめて開いたとき、上から順にふわっと出る */
function Section({ section, order, children }: { section: MenuSection; order: number; children: React.ReactNode }) {
  const { colors, light } = useTheme();
  const { pop, skin, chipLine } = useSkin();
  return (
    <Enter playKey="menu" kind="rise" delay={Math.min(order, 4) * 50}>
      <View className="mx-[14px] gap-[8px]">
        <View className="flex-row items-center gap-[8px] px-[4px]">
          <View style={{ width: 14, height: 14, borderRadius: 4, backgroundColor: pop ? section.pop : section.color, borderWidth: pop ? chipLine : 0, borderColor: skin.ink }} />
          <Txt round className="text-[15px]" accessibilityRole="header">
            {t(section.title)}
          </Txt>
        </View>
        <View
          style={
            pop
              ? { marginRight: skin.shadow, borderRadius: Math.min(skin.radius, 18), backgroundColor: colors.panel, borderWidth: chipLine + 0.5, borderColor: skin.ink, boxShadow: `${skin.shadow}px ${skin.shadow}px 0 ${skin.shadowColors[0]}`, overflow: "hidden" }
              : { borderRadius: 20, backgroundColor: colors.panel, borderWidth: 1.5, borderColor: colors.line, borderBottomWidth: 4, borderBottomColor: mixColor(colors.line, colors.fg, light ? 0.08 : 0.12), overflow: "hidden" }
          }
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
  const { pop, skin, chipLine } = useSkin();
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
        paddingVertical: 8,
        backgroundColor: colors.panel,
        borderWidth: pop ? chipLine : 1,
        borderColor: pop ? skin.ink : colors.line,
      }}
    >
      <Icon name={icon} size={15} tone={pop ? "fg" : "sub"} />
      <Txt className="text-[12.5px] font-bold">{label}</Txt>
    </Squish>
  );
}

export function MenuHome({ pubkey }: { pubkey: string }) {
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
  const sections = useMemo(
    () =>
      MENU_SECTIONS.map((sec) => {
        // 遊び機能の画面は、その機能がオンのときだけ出す
        const items = sec.items.filter((it) => !it.play || playOn(it.play));
        return {
          ...sec,
          items: q ? items.filter((it) => [it.label, it.short ?? "", it.tag, it.desc].some((w) => t(w).toLowerCase().includes(q) || w.toLowerCase().includes(q))) : items,
        };
      }).filter((sec) => sec.items.length > 0),
    [q, playOn],
  );
  return (
    <ScrollView ref={scrollRef} className="flex-1 bg-page" keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={{ paddingTop: 12, paddingBottom: 28, gap: 18 }}>
      <SignerBanner />
      <View className="mx-[14px] flex-row items-center gap-[8px]">
        <View className="flex-1">
          <TextField value={query} onChangeText={setQuery} placeholder={t("機能をさがす")} accessibilityLabel={t("機能をさがす")} returnKeyType="search" />
        </View>
      </View>
      {sections.map((section, si) => (
        <Section key={section.title} section={section} order={si}>
          {section.items.map((item, i) => (
            <Row key={item.path} item={item} section={section} first={i === 0} locked={!!item.sign && !canSign} count={item.badge === "footprints" ? footprints : 0} />
          ))}
        </Section>
      ))}
      {sections.length === 0 ? (
        <Txt tone="sub" className="px-[20px] text-center text-[13px]">
          {t("「{q}」に合う機能はありません", { q: query.trim() })}
        </Txt>
      ) : null}
      <View className="mx-[16px] flex-row flex-wrap justify-center gap-[8px]">
        <Pill icon="article" label={t("使い方")} onPress={openHelp} hint={t("Noroshi の使い方と、よくある質問")} />
        <Pill icon="shield" label={t("安全（スパム対策）")} onPress={() => router.push({ pathname: "/settings", params: { section: "safety" } })} hint={t("知らない人・スパムを止める、籠城モード")} />
        <Pill icon="sliders" label={t("ホームの並び")} onPress={() => router.push("/home-feeds")} hint={t("ホームの上に出すフィードを選ぶ")} />
        <Pill icon="switch" label={t("アカウントの切り替え")} onPress={openAccounts} hint={t("別のアカウントを足して、切り替えて使えます")} />
      </View>
      <Txt tone="sub" className="px-[20px] text-center text-[11px] leading-[17px]" style={{ color: colors.sub }}>
        {t("Noroshi — 丘から丘へ合図を運ぶ狼煙のように、リレーが投稿を運ぶ Nostr クライアント")}
      </Txt>
    </ScrollView>
  );
}
