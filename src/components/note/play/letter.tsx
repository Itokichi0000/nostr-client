// 手紙モードの表示：相手にあてた投稿を、封筒のカードで出す。押すと封が開いて、本文が出る（1 回きりの動き）。
// 宛先は p タグの人（書いた本人は除く）。宛先のない「手紙」は、ふつうの投稿として出す。
// 自分が宛先の手紙を開けたときは、小さな紙吹雪（同じ手紙では 1 回だけ）。
// 開けたことは投稿の id ごとに覚える（lib/play/postPlayMemory.ts。アプリを開いているあいだだけ）。
// 公開の投稿なので、ほかのクライアントでは、ふつうの投稿としてだれでも読める（封筒は Noroshi の見せ方）
import { useProfileValue } from "@nostr-dev-kit/react";
import { useMemo, useState, type ReactNode } from "react";
import { View } from "react-native";

import { Enter } from "@/components/Enter";
import { playFx } from "@/components/fx/fxBus";
import { Icon } from "@/components/icons/Icon";
import { Squish } from "@/components/motion";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { displayName } from "@/lib/format";
import { isLetter, letterRecipients } from "@/lib/play/postPlay";
import { isLetterOpened, rememberLetterOpened } from "@/lib/play/postPlayMemory";
import { useAccount } from "@/nostr/account";
import { registerNotePlay, type NotePlayProps } from "./registry";

/** 封筒の宛名：「A、B ほか 2 人」。自分が宛先なら「あなた」を先に出す。名前を読むのは 2 人まで */
function useAddressees(to: string[], me: string | null | undefined): string {
  const mine = !!me && to.includes(me);
  const others = mine ? to.filter((p) => p !== me) : to;
  const first = others[0];
  const second = mine ? undefined : others[1];
  const p1 = useProfileValue(first);
  const p2 = useProfileValue(second);
  const names = [mine ? t("あなた") : null, first ? displayName(p1, first) : null, second ? displayName(p2, second) : null].filter((n): n is string => !!n);
  const rest = to.length - names.length;
  const list = names.join(t("、"));
  return rest > 0 ? t("{names} ほか {n} 人", { names: list, n: rest }) : list;
}

function LetterWrap({ event, children }: NotePlayProps & { children: ReactNode }) {
  const me = useAccount((s) => s.pubkey);
  const to = useMemo(() => letterRecipients(event.tags, event.pubkey), [event]);
  const [open, setOpen] = useState(() => isLetterOpened(event.id));
  // いま開けた手紙だけ、本文がふわっと出る（開けてあった手紙は動かさない）
  const [played, setPlayed] = useState<string | null>(null);
  const names = useAddressees(to, me);
  if (to.length === 0) return <>{children}</>;
  const mine = !!me && to.includes(me);
  const title = t("{names} さんへ", { names });

  if (!open)
    return (
      <Squish
        accessibilityRole="button"
        accessibilityLabel={t("{title}の手紙を開ける", { title })}
        onPress={() => {
          feedback.pop();
          rememberLetterOpened(event.id);
          setPlayed(`letter-${event.id}`);
          setOpen(true);
          // 自分あての手紙を開けた（本当に開けたあとにだけ出す。同じ手紙では 1 回）
          if (mine) playFx({ kind: "confetti", id: `letter:${event.id}`, strength: 1, sound: "pop" });
        }}
      >
        <View testID="letter-envelope" className={`flex-row items-center gap-[10px] rounded-[14px] border px-[12px] py-[12px] ${mine ? "border-accent bg-soft" : "border-line bg-chip"}`}>
          <View className="h-[38px] w-[38px] items-center justify-center rounded-full bg-panel">
            <Icon name="envelope" size={19} tone={mine ? "accent" : "sub"} />
          </View>
          <View className="flex-1 gap-[2px]" style={{ minWidth: 0 }}>
            <Txt className="text-[14px] font-bold" numberOfLines={1}>
              {title}
            </Txt>
            <Txt tone="sub" className="text-[12px]" numberOfLines={1}>
              {mine ? t("あなたあての手紙です。押して開ける") : t("手紙です。押して開ける")}
            </Txt>
          </View>
          <Icon name="chevron-right" size={14} tone="sub" />
        </View>
      </Squish>
    );

  return (
    <View className="gap-[6px]">
      <View className="flex-row items-center gap-[5px]" accessible accessibilityLabel={t("{title}の手紙", { title })}>
        <Icon name="envelope" size={12} tone={mine ? "accent" : "sub"} />
        <Txt tone={mine ? "accent" : "sub"} className="flex-1 text-[11.5px] font-bold" numberOfLines={1}>
          {title}
        </Txt>
      </View>
      <Enter playKey={played} kind="rise">
        {children}
      </Enter>
    </View>
  );
}

registerNotePlay({ id: "letter", flag: "letter", match: (event) => isLetter(event.tags), Wrap: LetterWrap });
