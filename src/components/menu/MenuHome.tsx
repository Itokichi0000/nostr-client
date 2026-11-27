// スマホのメニュー（下の「メニュー」タブ）。いちばん上にさがす欄、その下に機能をまとまりごとに、ぷっくりしたアイコンのマス目（4 列）で並べる
// （自分のプロフィール・編集・QR コードは「マイページ」タブ。設定は「自分のもの」のいちばん初めと、マイページの右上の歯車）。
// 2026-11-27 本人の依頼「UI のデザインを 0.1.0 (9) のものに戻して」：2026-11-16 の一覧カード（M1）から、build 9 のマス目に戻した。
// 色は機能ごと（menuItems.ts の item.color）。マス目の名前は short、その下のひとことは tag
import { countRender } from "@/nostr/diagnostics";
import { router, useScrollToTop } from "expo-router";
import { useMemo, useRef, useState } from "react";
import { ScrollView, View } from "react-native";

import { SignerBanner } from "@/components/account/SignerBanner";
import { useAccountSwitcher } from "@/components/account/switcher";
import { Enter } from "@/components/Enter";
import { Icon, type IconName } from "@/components/icons/Icon";
import { MOTION, Squish } from "@/components/motion";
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
import { MENU_SECTIONS, type MenuItem } from "./menuItems";
import { usePlayCheck } from "@/lib/play/flags";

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
  const name = english && item.shortEn ? item.shortEn : t(item.short ?? item.label);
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
          <View className="absolute items-center justify-center rounded-full bg-hot px-[5px]" style={{ top: -6, right: -8, minWidth: 22, height: 22, borderWidth: 2, borderColor: colors.panel }}>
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
        {/* 長い名前（グループチャットなど）は「…」で切らずに 2 行まで（2026-11-28） */}
        <Txt className="text-center text-[12.5px] font-bold leading-[15px]" numberOfLines={2} maxFontSizeMultiplier={1.25}>
          {name}
        </Txt>
        <Txt tone="sub" className="text-center text-[10px] leading-[13px]" numberOfLines={1} maxFontSizeMultiplier={1.2}>
          {t(item.tag)}
        </Txt>
      </View>
    </Squish>
  );
}

/** まとまり：見出しと、厚みのあるカードの中のマス目 */
function Section({ title, color, children }: { title: string; color: string; children: React.ReactNode }) {
  const { colors, light } = useTheme();
  return (
    <View className="mx-[12px] gap-[8px]">
      {/* 見出しの色の印は一覧カードの版（M1）から（どのまとまりか一目でわかる。2026-11-28 build 9 と最新の中間） */}
      <View className="flex-row items-center gap-[8px] px-[8px]">
        <View style={{ width: 12, height: 12, borderRadius: 4, backgroundColor: color }} />
        <Txt round className="text-[14px]" accessibilityRole="header">
          {t(title)}
        </Txt>
      </View>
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
  // マス目が順にぽんっと出るよう、まとまりをまたいで通しの番号にする
  const offsets = sections.reduce<number[]>((acc, sec, i) => [...acc, i === 0 ? 0 : acc[i - 1] + sections[i - 1].items.length], []);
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
      <View className="mx-[16px] flex-row items-center gap-[8px]">
        <View className="flex-1">
          <TextField icon="search" surface="panel" value={query} onChangeText={setQuery} placeholder={t("機能をさがす")} accessibilityLabel={t("機能をさがす")} maxFontSizeMultiplier={1.3} returnKeyType="search" clearButtonMode="while-editing" onSubmitEditing={submit} />
        </View>
      </View>
      {sections.map((section, si) => (
        <Section key={section.title} title={section.title} color={section.color}>
          {section.items.map((item, i) => (
            <Tile key={item.path} item={item} order={offsets[si] + i} locked={!!item.sign && !canSign} count={item.badge === "footprints" ? footprints : 0} />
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
