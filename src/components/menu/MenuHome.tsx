// スマホのメニュー（下の「メニュー」タブ）。機能をまとまりごとに、ぷっくりしたアイコンのマス目（4 列）で並べる
// （自分のプロフィール・編集・QR コードは「マイページ」タブ。設定はマス目のいちばん初めと、マイページの右上の歯車）。
// 2026-11-01 本人の依頼「メニューをもっとわかりやすく。そもそも多すぎ？」：説明つきの長い一覧（22 行）をやめ、
// ほかの場所から開けるもの（使い方・安全・ホームの並び・アカウント）はいちばん下の小さな札にまとめた。
// マス目の名前は短く、その下にほんのひとこと（「チャットの部屋」など）で、名前だけではわからないちがいを見分けられるようにする
import { router, useScrollToTop } from "expo-router";
import { useRef } from "react";
import { ScrollView, View } from "react-native";

import { SignerBanner } from "@/components/account/SignerBanner";
import { useAccountSwitcher } from "@/components/account/switcher";
import { Enter } from "@/components/Enter";
import { Icon, type IconName } from "@/components/icons/Icon";
import { MOTION, Squish } from "@/components/motion";
import { explainReadonly } from "@/components/note/noteMenu";
import { Txt } from "@/components/Txt";
import { t, useLang } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { openHelp } from "@/lib/help";
import { useScrollTopSignal } from "@/lib/scrollTopSignal";
import { useCanSign } from "@/nostr/account";
import { useNewFootprints } from "@/nostr/footprints";
import { useTheme } from "@/theme/ThemeProvider";
import { mixColor } from "@/theme/themes";
import { MENU_SECTIONS, type MenuItem } from "./menuItems";

/** マス目の 1 つ：下に厚みのある色のアイコン、短い名前、ひとこと。はじめて開いたとき、順にぽんっと出る（order） */
function Tile({ item, locked, count, order }: { item: MenuItem; locked: boolean; count: number; order: number }) {
  return (
    <Enter playKey="menu" kind="pop" delay={Math.min(order, 18) * 24} style={{ width: "25%" }}>
      <TileButton item={item} locked={locked} count={count} />
    </Enter>
  );
}

function TileButton({ item, locked, count }: { item: MenuItem; locked: boolean; count: number }) {
  const { colors } = useTheme();
  const english = useLang() === "en";
  return (
    <Squish
      accessibilityRole="button"
      accessibilityLabel={count > 0 ? t("{label}（新しく {n} 人）", { label: t(item.label), n: count }) : t(item.label)}
      accessibilityHint={locked ? t("署名方式でログインすると使えます") : t(item.desc)}
      onPress={() => {
        if (locked) return explainReadonly();
        feedback.tap();
        router.push(item.path as never);
      }}
      to={MOTION.pressIcon}
      faceStyle={{ alignItems: "center", gap: 6, paddingTop: 4, paddingBottom: 8, paddingHorizontal: 2 }}
    >
      <View
        className="items-center justify-center"
        style={{
          width: 56,
          height: 56,
          borderRadius: 20,
          backgroundColor: item.color,
          borderBottomWidth: 4,
          borderBottomColor: mixColor(item.color, "#000000", 0.24),
          opacity: locked ? 0.5 : 1,
        }}
      >
        <Icon name={item.icon} size={26} color="#ffffff" weight={2.2} />
        {count > 0 ? (
          <View
            className="absolute items-center justify-center rounded-full bg-hot px-[5px]"
            style={{ top: -6, right: -8, minWidth: 22, height: 22, borderWidth: 2, borderColor: colors.panel }}
          >
            <Txt tone="panel" className="text-[11px] font-bold" maxFontSizeMultiplier={1}>
              {count > 99 ? "99+" : `${count}`}
            </Txt>
          </View>
        ) : locked ? (
          <View className="absolute items-center justify-center rounded-full bg-panel" style={{ bottom: -6, right: -6, width: 22, height: 22 }}>
            <Icon name="lock" size={12} tone="sub" />
          </View>
        ) : null}
      </View>
      <View className="w-full items-center">
        <Txt className="text-center text-[12.5px] font-bold" numberOfLines={1} maxFontSizeMultiplier={1.25}>
          {english && item.shortEn ? item.shortEn : t(item.short ?? item.label)}
        </Txt>
        <Txt tone="sub" className="text-center text-[10px] leading-[13px]" numberOfLines={1} maxFontSizeMultiplier={1.2}>
          {t(item.tag)}
        </Txt>
      </View>
    </Squish>
  );
}

/** まとまり：見出しと、厚みのあるカードの中のマス目 */
function Section({ title, children }: { title: string; children: React.ReactNode }) {
  const { colors, light } = useTheme();
  return (
    <View className="mx-[12px] gap-[8px]">
      <Txt round tone="sub" className="px-[8px] text-[14px]" accessibilityRole="header">
        {t(title)}
      </Txt>
      <View
        className="flex-row flex-wrap px-[6px] pb-[4px] pt-[12px]"
        style={{
          borderRadius: 24,
          backgroundColor: colors.panel,
          borderWidth: 1.5,
          borderColor: colors.line,
          borderBottomWidth: 4,
          borderBottomColor: mixColor(colors.line, colors.fg, light ? 0.08 : 0.12),
          rowGap: 4,
        }}
      >
        {children}
      </View>
    </View>
  );
}

/** いちばん下の小さな札（ほかの場所からも開けるもの） */
function Pill({ icon, label, onPress, hint }: { icon: IconName; label: string; onPress: () => void; hint?: string }) {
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
      faceStyle={{ flexDirection: "row", alignItems: "center", gap: 6 }}
      className="rounded-full border border-line bg-panel px-[13px] py-[8px]"
    >
      <Icon name={icon} size={15} tone="sub" />
      <Txt className="text-[12.5px] font-bold">{label}</Txt>
    </Squish>
  );
}

export function MenuHome({ pubkey }: { pubkey: string }) {
  const canSign = useCanSign();
  const footprints = useNewFootprints(pubkey);
  const openAccounts = useAccountSwitcher();
  // 下のメニューの「メニュー」をもう一度押したら先頭へ（パソコンの左のメニューも）
  const scrollRef = useRef<ScrollView>(null);
  useScrollToTop(scrollRef);
  useScrollTopSignal(() => scrollRef.current?.scrollTo({ y: 0, animated: true }));
  return (
    <ScrollView ref={scrollRef} className="flex-1 bg-page" contentContainerStyle={{ paddingTop: 12, paddingBottom: 28, gap: 18 }}>
      <SignerBanner />
      {MENU_SECTIONS.map((section, si) => {
        const before = MENU_SECTIONS.slice(0, si).reduce((n, sec) => n + sec.items.length, 0);
        return (
          <Section key={section.title} title={section.title}>
            {section.items.map((item, i) => (
              <Tile key={item.path} item={item} order={before + i} locked={!!item.sign && !canSign} count={item.badge === "footprints" ? footprints : 0} />
            ))}
          </Section>
        );
      })}
      <View className="mx-[16px] flex-row flex-wrap justify-center gap-[8px]">
        <Pill icon="article" label={t("使い方")} onPress={openHelp} hint={t("Noroshi の使い方と、よくある質問")} />
        <Pill icon="shield" label={t("安全（スパム対策）")} onPress={() => router.push({ pathname: "/settings", params: { section: "safety" } })} hint={t("知らない人・スパムを止める、籠城モード")} />
        <Pill icon="sliders" label={t("ホームの並び")} onPress={() => router.push("/home-feeds")} hint={t("ホームの上に出すフィードを選ぶ")} />
        <Pill icon="switch" label={t("アカウントの切り替え")} onPress={openAccounts} hint={t("別のアカウントを足して、切り替えて使えます")} />
      </View>
      <Txt tone="sub" className="px-[20px] text-center text-[11px] leading-[17px]">
        {t("Noroshi — 丘から丘へ合図を運ぶ狼煙のように、リレーが投稿を運ぶ Nostr クライアント")}
      </Txt>
    </ScrollView>
  );
}
