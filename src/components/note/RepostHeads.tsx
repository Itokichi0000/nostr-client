// リポスト（のろしを継ぐ）の見出し。見せ方は 設定 → 投稿の見た目（prefs.repostStyle）
//   text   … 「のろしを継いだ A → B」の文字の 1 行（前の形）
//   faces  … 継いだ人のアイコンを重ねて「〇〇さん ほか N 人が継ぎました」
//   nested … 「〇〇 が継ぎました」（元の投稿は RepostedNote が小さなカードに入れる）
//   smoke  … 元の人 → 継いだ人を、アイコンとけむりでつなぐ
//   belt   … 緑の帯
//   log    … [RT] の札と、等幅の A → B（ターミナル・Sats-OS）
//   stamp  … 赤い「転載」の判子（和紙・新聞）
// 押すと、のろしの広がり（/spread）を開く
import { useProfileValue } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { Fragment } from "react";
import { Pressable, View } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";

import { useNow } from "@/lib/clock";
import { displayName, relativeTime } from "@/lib/format";
import { FONT_MINCHO_BOLD, FONT_MONO } from "@/theme/fonts";
import { ACTION_COLORS, type RepostStyleId } from "@/theme/postLook";
import { useTheme } from "@/theme/ThemeProvider";
import { withAlpha } from "@/theme/themes";
import { Avatar } from "../Avatar";
import { Icon } from "../icons/Icon";
import { Txt } from "../Txt";
import { FaceStack } from "./ReactionChips";
import { t } from "@/i18n";

const GREEN = ACTION_COLORS.repost;

type Props = {
  look: RepostStyleId;
  /** 継いだ人（新しい順） */
  reposters: string[];
  /** 元の投稿の作者（読み込めたら） */
  author?: string;
  createdAt?: number;
  targetId?: string;
};

export function RepostHead(props: Props) {
  switch (props.look) {
    case "faces":
      return <FacesHead {...props} />;
    case "nested":
      return <NestedHead {...props} />;
    case "smoke":
      return <SmokeHead {...props} />;
    case "belt":
      return <BeltHead {...props} />;
    case "log":
      return <LogHead {...props} />;
    case "stamp":
      return <StampHead {...props} />;
    default:
      return <TextHead {...props} />;
  }
}

function Name({ pubkey }: { pubkey: string }) {
  const profile = useProfileValue(pubkey);
  return <>{displayName(profile, pubkey)}</>;
}

function Time({ at, tone = "sub" }: { at?: number; tone?: "sub" }) {
  const now = useNow();
  return (
    <Txt tone={tone} className="ml-auto shrink-0 pl-[4px] text-[12px]">
      {relativeTime(at, now)}
    </Txt>
  );
}

/** 見出し全体を押すと広がりへ（名前・アイコンを押したときはプロフィールへ） */
function SpreadLink({ targetId, label, children, className = "" }: { targetId?: string; label: string; children: React.ReactNode; className?: string }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("{label}。のろしの広がりを見る", { label })}
      disabled={!targetId}
      onPress={() => router.push(`/spread/${targetId}`)}
      hitSlop={4}
      className={`flex-row items-center ${className}`}
      style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
    >
      {children}
    </Pressable>
  );
}

function ChainName({ pubkey }: { pubkey: string }) {
  const profile = useProfileValue(pubkey);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={t("{name} のプロフィール", { name: displayName(profile, pubkey) })}
      onPress={() => router.push(`/user/${pubkey}`)}
      hitSlop={6}
      className="shrink flex-row items-center gap-[3px]"
    >
      <Avatar pubkey={pubkey} size={18} />
      <Txt className="shrink text-[12px] font-bold" numberOfLines={1}>
        {displayName(profile, pubkey)}
      </Txt>
    </Pressable>
  );
}

/** 前の形：誰から誰へ伝わってきたかを、古い順に「A → B → C」で見せる */
function TextHead({ reposters, createdAt, targetId }: Props) {
  const chain = [...reposters].reverse();
  const shown = chain.slice(-3);
  const rest = chain.length - shown.length;
  return (
    <View className="flex-row items-center gap-[5px] pl-[6px]">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("のろしの広がりを見る")}
        disabled={!targetId}
        onPress={() => router.push(`/spread/${targetId}`)}
        hitSlop={6}
        className="flex-row items-center gap-[5px]"
      >
        <Icon name="repost" size={14} tone="accent" weight={2.4} />
        <Txt tone="accent" className="text-[12px] font-bold">
          {t("のろしを継いだ")}
        </Txt>
      </Pressable>
      {rest > 0 ? (
        <Txt tone="sub" className="text-[12px]">
          {t("ほか{n}人 →", { n: rest })}
        </Txt>
      ) : null}
      {shown.map((p, i) => (
        <View key={p} className="shrink flex-row items-center gap-[5px]">
          {i > 0 ? (
            <Txt tone="accent" className="text-[12px] font-bold">
              →
            </Txt>
          ) : null}
          <ChainName pubkey={p} />
        </View>
      ))}
      <Time at={createdAt} />
    </View>
  );
}

/** 顔を重ねて：緑の丸・継いだ人のアイコン・「〇〇 さん ほか N 人が継ぎました」 */
function FacesHead({ reposters, createdAt, targetId }: Props) {
  const first = reposters[0];
  const rest = reposters.length - 1;
  return (
    <View className="flex-row items-center gap-[8px]">
      <SpreadLink targetId={targetId} label={t("{n} 人が継ぎました", { n: reposters.length })} className="shrink gap-[8px]">
        <View className="h-[22px] w-[22px] items-center justify-center rounded-full" style={{ backgroundColor: GREEN }}>
          <Icon name="repost" size={13} color="#fff" weight={2.6} />
        </View>
        <FaceStack pubkeys={reposters.slice(0, 3)} size={22} />
        <Txt tone="sub" className="shrink text-[12.5px] font-bold" numberOfLines={1}>
          {first ? (
            <Txt tone="fg" inherit>
              <Name pubkey={first} />
            </Txt>
          ) : null}{" "}
          {rest > 0 ? t("さん ほか {n} 人が継ぎました", { n: rest }) : t("さんが継ぎました")}
        </Txt>
      </SpreadLink>
      <Time at={createdAt} />
    </View>
  );
}

/** 入れ子のカードの見出し：「〇〇 が継ぎました」 */
function NestedHead({ reposters, createdAt, targetId }: Props) {
  const first = reposters[0];
  const rest = reposters.length - 1;
  return (
    <View className="flex-row items-center gap-[7px]">
      {first ? <ChainName pubkey={first} /> : null}
      <SpreadLink targetId={targetId} label={t("{n} 人が継ぎました", { n: reposters.length })} className="shrink gap-[4px]">
        <Txt tone="sub" className="shrink text-[12px] font-bold" numberOfLines={1}>
          {rest > 0 ? t("ほか {n} 人が継ぎました", { n: rest }) : t("が継ぎました")}
        </Txt>
        <Icon name="repost" size={13} color={GREEN} weight={2.6} />
      </SpreadLink>
      <Time at={createdAt} />
    </View>
  );
}

/** けむりの点線（丘から丘へ） */
function SmokeLine() {
  return (
    <Svg width={28} height={14} viewBox="0 0 28 14">
      <Path d="M2 9 q3.5 -7 7 0 t7 0 t7 0" fill="none" stroke={GREEN} strokeWidth={2} strokeLinecap="round" strokeDasharray="1 4" />
      <Circle cx={25} cy={9} r={2} fill={GREEN} />
    </Svg>
  );
}

/** けむりのリレー：元の人 → 継いだ人（古い順、3 人まで）を、アイコンとけむりでつなぐ */
function SmokeHead({ reposters, author, createdAt, targetId }: Props) {
  const chain = [...reposters].reverse();
  const shown = chain.slice(-3);
  const hops = (author ? [author] : []).concat(shown);
  const rest = chain.length - shown.length;
  return (
    <View className="flex-row items-center gap-[6px]">
      <SpreadLink targetId={targetId} label={t("のろしが {n} つの丘を渡ってきました", { n: chain.length })} className="shrink">
        {hops.map((p, i) => (
          <Fragment key={`${p}:${i}`}>
            {i > 0 ? <SmokeLine /> : null}
            <Avatar pubkey={p} size={24} />
          </Fragment>
        ))}
        <Txt tone="sub" className="ml-[8px] shrink text-[11.5px] font-bold" numberOfLines={1}>
          {rest > 0 ? t("ほか {n} 人・", { n: rest }) : ""}
          <Txt inherit style={{ color: GREEN }}>
            {t("{n} つの丘", { n: chain.length })}
          </Txt>
          {t("を渡ってきた")}
        </Txt>
      </SpreadLink>
      <Time at={createdAt} />
    </View>
  );
}

/** 緑の帯：⟲ A → B が継いだ */
function BeltHead({ reposters, createdAt, targetId }: Props) {
  const { light } = useTheme();
  const chain = [...reposters].reverse();
  const shown = chain.slice(-2);
  const rest = chain.length - shown.length;
  const deep = light ? "#128a52" : "#5fd49a";
  return (
    <SpreadLink
      targetId={targetId}
      label={t("{n} 人が継ぎました", { n: chain.length })}
      className="gap-[6px] rounded-[10px] px-[10px] py-[6px]"
    >
      <View
        pointerEvents="none"
        className="absolute bottom-0 left-0 right-0 top-0 rounded-[10px]"
        style={{ experimental_backgroundImage: `linear-gradient(90deg, ${withAlpha(GREEN, light ? 0.16 : 0.24)}, ${withAlpha(GREEN, light ? 0.05 : 0.08)})` }}
      />
      <Icon name="repost" size={14} color={deep} weight={2.6} />
      {rest > 0 ? (
        <Txt className="text-[12px] font-bold" style={{ color: deep }}>
          {t("ほか {n} 人 →", { n: rest })}
        </Txt>
      ) : null}
      {shown.map((p, i) => (
        <View key={p} className="shrink flex-row items-center gap-[4px]">
          {i > 0 ? (
            <Txt className="text-[12px] font-bold" style={{ color: deep }}>
              →
            </Txt>
          ) : null}
          <Avatar pubkey={p} size={18} />
          <Txt className="shrink text-[12px] font-bold" numberOfLines={1} style={{ color: deep }}>
            <Name pubkey={p} />
          </Txt>
        </View>
      ))}
      <Txt className="text-[12px] font-bold" style={{ color: deep }}>
        {t("が継いだ")}
      </Txt>
      <BeltTime at={createdAt} color={deep} />
    </SpreadLink>
  );
}

function BeltTime({ at, color }: { at?: number; color: string }) {
  const now = useNow();
  return (
    <Txt className="ml-auto shrink-0 pl-[4px] text-[12px]" style={{ color, opacity: 0.8 }}>
      {relativeTime(at, now)}
    </Txt>
  );
}

/** ログ：[RT] の札・等幅の「A → B」・時刻（ターミナル・Sats-OS のデザイン） */
function LogHead({ reposters, createdAt, targetId }: Props) {
  const { colors } = useTheme();
  const chain = [...reposters].reverse();
  const shown = chain.slice(-2);
  const rest = chain.length - shown.length;
  const mono = { fontFamily: FONT_MONO, fontSize: 12, fontWeight: "700" } as const;
  return (
    <View className="flex-row items-center gap-[6px]">
      <SpreadLink targetId={targetId} label={t("{n} 人が継ぎました", { n: chain.length })} className="shrink gap-[6px]">
        <View className="rounded-[3px] px-[5px]" style={{ backgroundColor: colors.accent }}>
          <Txt tone="panel" maxFontSizeMultiplier={1.2} style={mono}>
            RT
          </Txt>
        </View>
        <Txt tone="sub" className="shrink" numberOfLines={1} style={mono}>
          {rest > 0 ? `+${rest} → ` : ""}
          {shown.map((p, i) => (
            <Txt key={p} inherit tone="fg">
              {i > 0 ? <Txt inherit tone="accent">{" → "}</Txt> : null}
              <Name pubkey={p} />
            </Txt>
          ))}
        </Txt>
      </SpreadLink>
      <Time at={createdAt} />
    </View>
  );
}

/** 転載の判子：赤い「転載」の判子と「〇〇 さん ほか N 人が継ぎました」（和紙・新聞のデザイン） */
function StampHead({ reposters, createdAt, targetId }: Props) {
  const { colors } = useTheme();
  const first = reposters[0];
  const rest = reposters.length - 1;
  return (
    <View className="flex-row items-center gap-[8px]">
      <SpreadLink targetId={targetId} label={t("{n} 人が継ぎました", { n: reposters.length })} className="shrink gap-[8px]">
        <View style={{ borderWidth: 2, borderColor: colors.hot, borderRadius: 4, paddingHorizontal: 5, paddingVertical: 0, transform: [{ rotate: "-5deg" }] }}>
          <Txt maxFontSizeMultiplier={1.2} style={{ fontFamily: FONT_MINCHO_BOLD, fontWeight: "700", fontSize: 13, color: colors.hot, letterSpacing: 1 }}>
            {t("転載")}
          </Txt>
        </View>
        {first ? <Avatar pubkey={first} size={20} /> : null}
        <Txt tone="sub" className="shrink text-[12.5px] font-bold" numberOfLines={1}>
          {first ? (
            <Txt tone="fg" inherit>
              <Name pubkey={first} />
            </Txt>
          ) : null}{" "}
          {rest > 0 ? t("さん ほか {n} 人が継ぎました", { n: rest }) : t("さんが継ぎました")}
        </Txt>
      </SpreadLink>
      <Time at={createdAt} />
    </View>
  );
}
