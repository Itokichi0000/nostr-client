import type { ReactNode } from "react";
import { View } from "react-native";

import { PathBar } from "./PathBar";
import { Window } from "./Window";

type Props = {
  /** 現在地とウィンドウのタイトル（例: home.feed） */
  path: string;
  /** パスバー右側の表示 */
  right?: string;
  /** ウィンドウ左上の状態表示 */
  status?: string;
  children: ReactNode;
};

/** 各画面の土台：パスバー＋ウィンドウ */
export function Screen({ path, right, status, children }: Props) {
  return (
    <View style={{ flex: 1 }}>
      <PathBar path={path} right={right} />
      <Window title={path} status={status}>
        {children}
      </Window>
    </View>
  );
}
