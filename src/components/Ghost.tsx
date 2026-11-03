// 外したものの写し（leaving.ts の useLeaving で gone になったもの）を、出してから消しはじめる。
// ふだんは入れものを置かない札（スタンプの札など）を、消えるときだけ Vanish で包むためのもの。
// Web の CSS の transition は、はじめから消えた形で出すと動かない（ぱっと消える）ので、出たのを 2 コマ見届けてから消しはじめる
import { useEffect, useState, type ReactNode } from "react";
import { View } from "react-native";

import { Vanish } from "./Vanish";

export function Ghost({ onGone, children }: { onGone: () => void; children: ReactNode }) {
  const [go, setGo] = useState(false);
  useEffect(() => {
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => setGo(true));
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, []);
  return (
    <Vanish gone={go} onGone={onGone}>
      {/* 消えるのを待つあいだも押せない */}
      <View pointerEvents="none">{children}</View>
    </Vanish>
  );
}
