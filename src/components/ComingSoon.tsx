import { View } from "react-native";

import { Heading } from "./Heading";
import { PathBar } from "./PathBar";
import { Txt } from "./Txt";
import { Window } from "./Window";

type Props = { file: string; status: string; title: string; sub: string; phase: number; note: string };

/** まだ作っていないタブの仮画面 */
export function ComingSoon({ file, status, title, sub, phase, note }: Props) {
  return (
    <View className="flex-1">
      <PathBar path={[file]} />
      <Window title={file} status={status}>
        <Heading title={title} sub={sub} />
        <View className="gap-[8px] px-[12px] pt-[8px]">
          <Txt tone="encre" className="text-[14px]">
            {">"} phase_{phase} で実装予定_
          </Txt>
          <Txt tone="dim" className="text-[12px] leading-[20px]">
            {note}
          </Txt>
        </View>
      </Window>
    </View>
  );
}
