// リポスト（のろしを継ぐ）の見出し：元の人 → 継いだ人を、アイコンとけむりでつなぐ。
// 押すと、のろしの広がり（/spread）を開く
import { router } from "expo-router";
import { Fragment } from "react";
import { Pressable, View } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";

import { useNow } from "@/lib/clock";
import { relativeTime } from "@/lib/format";
import { ACTION_COLORS, type RepostStyleId } from "@/theme/postLook";
import { Avatar } from "../Avatar";
import { Txt } from "../Txt";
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
  return <SmokeHead {...props} />;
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
