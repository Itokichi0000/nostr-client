// スマホのメニュー（下の「メニュー」タブ）。機能を分けて一覧で並べる（自分のプロフィール・編集・QR コード・設定は「マイページ」タブ）。
// 行ごとに色の違うアイコン・名前・ひとことの説明を出し、名前だけでわからない機能（星座など）も見分けられるようにする
import { router, useScrollToTop } from "expo-router";
import { useRef } from "react";
import { ScrollView, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { SignerBanner } from "@/components/account/SignerBanner";
import { useAccountSwitcher } from "@/components/account/switcher";
import { Icon, type IconName } from "@/components/icons/Icon";
import { RowPress } from "@/components/motion";
import { explainReadonly } from "@/components/note/noteMenu";
import { Txt } from "@/components/Txt";
import { feedback } from "@/lib/feedback";
import { useAccount, useAccounts, useCanSign } from "@/nostr/account";
import { useNewFootprints } from "@/nostr/footprints";
import { MENU_SECTIONS } from "./menuItems";
import { useScrollTopSignal } from "@/lib/scrollTopSignal";

/** 色の地に白い線のアイコン（iPhone の設定と同じ見せ方。機能ごとに色を変えて見分けやすくする） */
function IconBadge({ icon, color }: { icon: IconName; color: string }) {
  return (
    <View className="h-[36px] w-[36px] items-center justify-center rounded-[11px]" style={{ backgroundColor: color }}>
      <Icon name={icon} size={20} color="#ffffff" weight={2.1} />
    </View>
  );
}

/** 一覧の 1 行。左に色のアイコン、名前と説明、右に数・鍵・＞ */
function Row({
  icon,
  color,
  label,
  desc,
  onPress,
  accessibilityLabel,
  accessibilityHint,
  right,
  left,
  last,
}: {
  icon?: IconName;
  color?: string;
  label: string;
  desc?: string;
  onPress: () => void;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  right?: React.ReactNode;
  left?: React.ReactNode;
  last?: boolean;
}) {
  return (
    <RowPress
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint ?? desc}
      onPress={onPress}
      className="flex-row items-center gap-[12px] pl-[14px]"
    >
      {left ?? (icon && color ? <IconBadge icon={icon} color={color} /> : null)}
      <View className={`min-h-[60px] flex-1 flex-row items-center gap-[8px] py-[10px] pr-[14px] ${last ? "" : "border-b border-line"}`}>
        <View className="flex-1 gap-[2px]">
          <Txt className="text-[15px] font-bold" numberOfLines={1}>
            {label}
          </Txt>
          {desc ? (
            <Txt tone="sub" className="text-[12px] leading-[16px]" numberOfLines={2}>
              {desc}
            </Txt>
          ) : null}
        </View>
        {right}
        <Icon name="chevron-right" size={16} tone="sub" />
      </View>
    </RowPress>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View className="mx-[14px] gap-[6px]">
      <Txt tone="sub" className="px-[6px] text-[13px] font-bold" accessibilityRole="header">
        {title}
      </Txt>
      <View className="overflow-hidden rounded-[20px] border border-line bg-panel">{children}</View>
    </View>
  );
}

/** ログインしているアカウント。押すと一覧（切り替え・追加）を開く */
function AccountRow() {
  const me = useAccount((s) => s.pubkey);
  const accounts = useAccounts();
  const openAccounts = useAccountSwitcher();
  const others = accounts.filter((a) => a.pubkey !== me).slice(0, 3);
  return (
    <Row
      label="アカウントの切り替え・追加"
      desc={accounts.length > 1 ? `${accounts.length} 個のアカウントでログインしています` : "別のアカウントを足して、切り替えて使えます"}
      onPress={() => {
        feedback.tap();
        openAccounts();
      }}
      accessibilityLabel="アカウントを切り替え・追加"
      left={
        others.length ? (
          <View className="h-[36px] w-[36px] items-center justify-center">
            {others.slice(0, 2).map((a, i) => (
              <View key={a.pubkey} className="absolute" style={{ left: i * 10, top: i * 8 }}>
                <Avatar pubkey={a.pubkey} size={26} border="line" />
              </View>
            ))}
          </View>
        ) : (
          <IconBadge icon="switch" color="#8e8e93" />
        )
      }
      last
    />
  );
}

export function MenuHome({ pubkey }: { pubkey: string }) {
  const canSign = useCanSign();
  const footprints = useNewFootprints(pubkey);
  // 下のメニューの「メニュー」をもう一度押したら先頭へ（パソコンの左のメニューも）
  const scrollRef = useRef<ScrollView>(null);
  useScrollToTop(scrollRef);
  useScrollTopSignal(() => scrollRef.current?.scrollTo({ y: 0, animated: true }));
  return (
    <ScrollView ref={scrollRef} className="flex-1 bg-page" contentContainerStyle={{ paddingTop: 12, paddingBottom: 28, gap: 20 }}>
      <SignerBanner />
      {MENU_SECTIONS.map((section) => (
        <Section key={section.title} title={section.title}>
          {section.items.map((item, i) => {
            const locked = item.sign && !canSign;
            const badge = item.badge === "footprints" ? footprints : 0;
            return (
              <Row
                key={item.path}
                icon={item.icon}
                color={item.color}
                label={item.label}
                desc={item.desc}
                last={i === section.items.length - 1}
                accessibilityLabel={badge > 0 ? `${item.label}（新しく ${badge} 人）` : item.label}
                accessibilityHint={locked ? "署名方式でログインすると使えます" : item.desc}
                onPress={() => {
                  if (locked) return explainReadonly();
                  feedback.tap();
                  router.push(item.path as never);
                }}
                right={
                  locked ? (
                    <Icon name="lock" size={14} tone="sub" />
                  ) : badge > 0 ? (
                    <View className="h-[22px] min-w-[22px] items-center justify-center rounded-full bg-hot px-[7px]">
                      <Txt tone="panel" className="text-[11.5px] font-bold" maxFontSizeMultiplier={1}>
                        {badge > 99 ? "99+" : `${badge}`}
                      </Txt>
                    </View>
                  ) : null
                }
              />
            );
          })}
        </Section>
      ))}
      <Section title="アカウントと表示">
        <Row
          icon="sliders"
          color="#8e8e93"
          label="ホームの並びを変える"
          desc="ホームの上に出すフィードを選ぶ"
          accessibilityLabel="ホームに並べるフィードを変える"
          onPress={() => router.push("/home-feeds")}
        />
        <AccountRow />
      </Section>
      <Txt tone="sub" className="px-[20px] text-center text-[11px] leading-[17px]">
        Noroshi — 丘から丘へ合図を運ぶ狼煙のように、リレーが投稿を運ぶ Nostr クライアント
      </Txt>
    </ScrollView>
  );
}
