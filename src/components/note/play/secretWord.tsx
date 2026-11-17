// 合言葉投稿（遊び機能 secretWord）の表示：["noroshi-secret","v1"] の付いた投稿の本文を、合言葉の欄と「開ける」に替える。
// 開け方は lib/play/secretWord.ts。合言葉は保存しない。開けた本文は、この部品が画面にあるあいだだけ持つ（置き場にも端末にも置かない）。
// 包んだ文が読めない形（壊れている・印だけ）のときは、ふつうの本文のまま出す
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Platform, View } from "react-native";

import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { TextField } from "@/components/TextField";
import { BodyText, Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { cleanName } from "@/lib/format";
import { findSecretPayload, hasSecretTag, hintOf, openSecret, SECRET_WORD_MAX } from "@/lib/play/secretWord";
import { CUSTOM_TAGS } from "@/nostr/customEvents";
import { registerNotePlay, type NotePlayProps } from "./registry";

/**
 * 一覧の行は、行ごと押せる（押すとスレッドが開く）。欄・ボタンを押したときに、行まで押したことにしない。
 * iPhone・Android は、この枠が先に押す動きを引き取る。Web は、クリックを行まで伝えない
 */
const SHIELD = Platform.OS === "web" ? ({ onClick: (e: { stopPropagation: () => void }) => e.stopPropagation() } as object) : null;

function SecretWrap({ event, children }: NotePlayProps & { children: ReactNode }) {
  const payload = useMemo(() => findSecretPayload(event.content), [event.content]);
  const hint = useMemo(() => cleanName(hintOf(event.tags, CUSTOM_TAGS.secretHint)).trim(), [event.tags]);
  const [word, setWord] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "wrong">("idle");
  const [plain, setPlain] = useState<string | null>(null);
  // 開けているあいだに画面から外れたら、結果を置かない
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  if (!payload) return <>{children}</>;

  const open = async () => {
    if (state === "busy" || !word.trim()) return;
    setState("busy");
    const out = await openSecret(payload, word);
    if (!alive.current) return;
    if (out === null) {
      feedback.error();
      return setState("wrong");
    }
    feedback.pop(true);
    // 合言葉は、開けたら手放す
    setWord("");
    setPlain(out);
    setState("idle");
  };

  return (
    <View testID="note-secret" className="gap-[8px] rounded-[14px] bg-chip px-[12px] py-[10px]" onStartShouldSetResponder={() => true} {...SHIELD}>
      <View className="flex-row items-center gap-[6px]">
        <Icon name={plain === null ? "lock" : "key"} size={14} tone="accent" />
        <Txt tone="accent" className="flex-1 text-[12.5px] font-bold">
          {plain === null ? t("合言葉で読める投稿") : t("合言葉で開けた投稿")}
        </Txt>
      </View>
      {hint ? (
        <Txt tone="sub" className="text-[12.5px] leading-[17px]" numberOfLines={3}>
          {t("ヒント：{hint}", { hint })}
        </Txt>
      ) : null}
      {plain === null ? (
        <>
          <View className="flex-row items-center gap-[8px]">
            <TextField
              className="flex-1"
              accessibilityLabel={t("合言葉を入れる")}
              placeholder={t("合言葉")}
              value={word}
              onChangeText={(v) => {
                setWord(v);
                if (state === "wrong") setState("idle");
              }}
              onSubmitEditing={() => void open()}
              editable={state !== "busy"}
              maxLength={SECRET_WORD_MAX}
              autoComplete="off"
              importantForAutofill="no"
              returnKeyType="done"
            />
            <Button label={state === "busy" ? t("開けています…") : t("開ける")} icon="key" variant="accent" size="md" disabled={state === "busy"} onPress={() => void open()} />
          </View>
          {state === "wrong" ? (
            <Txt tone="hot" className="text-[12.5px]" accessibilityLiveRegion="polite">
              {t("合言葉が違います")}
            </Txt>
          ) : null}
        </>
      ) : (
        <>
          <BodyText selectable testID="note-secret-plain">
            {plain}
          </BodyText>
          <View className="flex-row">
            <Button label={t("しまう")} icon="lock" size="sm" onPress={() => setPlain(null)} />
          </View>
        </>
      )}
    </View>
  );
}

registerNotePlay({
  id: "secretWord",
  flag: "secretWord",
  // 短い投稿（kind 1）と、コミュニティなどへのコメント（kind 1111）
  match: (event) => (event.kind === 1 || event.kind === 1111) && hasSecretTag(event.tags, CUSTOM_TAGS.secret),
  Wrap: SecretWrap,
});
