// 設定 → 投稿（Amethyst・通知と投稿のまとまり）：アプリの名前（NIP-89）・書き直しの出し方（kind 1010）・下書きをそろえる（NIP-37）
import { Pressable, View } from "react-native";

import { Button } from "@/components/Button";
import { SwitchFace } from "@/components/motion";
import { Txt } from "@/components/Txt";
import { feedback } from "@/lib/feedback";
import { usePostOptions, type EditMode } from "@/lib/postOptions";
import { Group, Note } from "./parts";

function Switch({ value, onChange, label, hint }: { value: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ checked: value }}
      aria-checked={value}
      onPress={() => {
        feedback.tap();
        onChange(!value);
      }}
      className="min-h-[36px] flex-row items-center justify-between gap-[12px]"
    >
      <View className="flex-1 gap-[2px]">
        <Txt className="text-[15px]">{label}</Txt>
        {hint ? (
          <Txt tone="sub" className="text-[12px] leading-[17px]">
            {hint}
          </Txt>
        ) : null}
      </View>
      <SwitchFace on={value} />
    </Pressable>
  );
}

const EDIT_MODES: { id: EditMode; label: string; desc: string }[] = [
  { id: "edit", label: "編集として出す", desc: "元の投稿を残したまま中身を直します（いいね・返信が残る）。編集に対応していないアプリでは、元の文のまま見えます" },
  { id: "rewrite", label: "消して出し直す", desc: "新しく上げてから元の投稿を消します（どのアプリでも新しい文が見えますが、反応は引き継がれません）" },
];

export function PostingSettings() {
  const o = usePostOptions();
  const current = EDIT_MODES.find((m) => m.id === o.editMode) ?? EDIT_MODES[0];
  return (
    <Group title="投稿" icon="edit">
      <View className="gap-[6px]">
        <Txt className="text-[15px]">書き直すときの初めの出し方</Txt>
        <View className="flex-row flex-wrap gap-[6px]">
          {EDIT_MODES.map((m) => {
            const on = m.id === o.editMode;
            return (
              <Button
                key={m.id}
                size="sm"
                label={m.label}
                variant={on ? "selected" : "outline"}
                accessibilityRole="radio"
                accessibilityLabel={`書き直すときの初めの出し方：${m.label}`}
                accessibilityState={{ checked: on }}
                aria-checked={on}
                onPress={() => {
                  feedback.tap();
                  o.set({ editMode: m.id });
                }}
              />
            );
          })}
        </View>
        <Txt tone="sub" className="text-[12px] leading-[17px]">
          {current.desc}
        </Txt>
      </View>
      <Switch
        label="下書きをほかの端末とそろえる"
        hint="下書きを自分だけが読めるように暗号化してリレーに置き、iPhone・Mac・Web のどこでも続きを書けるようにします（90 日で消えます）"
        value={o.syncDrafts}
        onChange={(v) => o.set({ syncDrafts: v })}
      />
      <Switch
        label="投稿にアプリの名前（Noroshi）を付ける"
        hint="ほかの人のアプリに「via Noroshi」と出ます。どのアプリを使っているかがわかるので、初めはオフです"
        value={o.clientTag}
        onChange={(v) => o.set({ clientTag: v })}
      />
      <Note>
        リモート署名・ブラウザ拡張でログインしていると、下書きをそろえるときに暗号化の確認が出ます。送るのは投稿画面を閉じたとき、読むのは下書きの一覧を開いたときだけです。
      </Note>
    </Group>
  );
}
