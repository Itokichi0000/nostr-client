import { useEffect, useState } from "react";
import { AccessibilityInfo } from "react-native";

import { Txt, type Tone } from "./Txt";

/** 端末の点滅カーソル（_）。「視差効果を減らす」がオンなら点滅させない */
export function Cursor({ tone = "encre", className = "" }: { tone?: Tone; className?: string }) {
  const [on, setOn] = useState(true);

  useEffect(() => {
    let id: ReturnType<typeof setInterval> | undefined;
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((reduced) => {
        if (!alive || reduced) return;
        id = setInterval(() => setOn((v) => !v), 530);
      })
      .catch(() => {});
    return () => {
      alive = false;
      if (id) clearInterval(id);
    };
  }, []);

  return (
    <Txt tone={tone} accessible={false} className={className} style={{ opacity: on ? 1 : 0 }}>
      _
    </Txt>
  );
}

/** 「> loading_」の読み込み表示 */
export function Loading({ label = "loading", className = "" }: { label?: string; className?: string }) {
  return (
    <Txt tone="dim" className={`text-[12px] ${className}`} accessibilityLabel="読み込み中">
      {"> "}
      {label}
      <Cursor tone="dim" className="text-[12px]" />
    </Txt>
  );
}
