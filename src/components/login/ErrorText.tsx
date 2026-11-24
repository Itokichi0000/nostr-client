// ログイン画面の、うまくいかなかった理由・押しても進まないわけ（押したボタンのすぐ下に出す）
import { Txt } from "@/components/Txt";

export function ErrorText({ children }: { children: string | null }) {
  if (!children) return null;
  return (
    <Txt tone="hot" className="text-[12px] leading-[18px]" accessibilityLiveRegion="polite">
      {children}
    </Txt>
  );
}
