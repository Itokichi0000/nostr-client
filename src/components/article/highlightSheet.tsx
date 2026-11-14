// ハイライト（NIP-84）を出す・見るシート。記事を読む画面から開く
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { useProfileValue } from "@nostr-dev-kit/react";
import * as Clipboard from "expo-clipboard";
import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";

import { Button } from "@/components/Button";
import { explainReadonly } from "@/components/note/noteMenu";
import { closeSheet, openSheet } from "@/components/overlay/ActionSheet";
import { toast } from "@/components/overlay/Toast";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { feedback } from "@/lib/feedback";
import { displayName, snippet } from "@/lib/format";
import { useCanSign } from "@/nostr/account";
import { MAX_COMMENT, parseHighlight, publishHighlight } from "@/nostr/highlights";
import { t } from "@/i18n";

function Composer({ article, text, context, onDone }: { article: NDKEvent; text: string; context?: string; onDone: (e: NDKEvent) => void }) {
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const canSign = useCanSign();
  const send = () => {
    if (!canSign) {
      closeSheet(explainReadonly);
      return;
    }
    setBusy(true);
    feedback.send();
    publishHighlight({ article, text, context, comment })
      .then((e) => {
        onDone(e);
        closeSheet();
        toast(t("ハイライトを出しました"));
      })
      .catch((e: unknown) => {
        feedback.error();
        setBusy(false);
        toast(e instanceof Error ? e.message : String(e), "error");
      });
  };
  return (
    <View className="gap-[10px] px-[8px] pb-[6px]">
      <View className="overflow-hidden rounded-[12px] bg-soft py-[8px] pl-[14px] pr-[10px]">
        <View className="absolute bottom-0 left-0 top-0 w-[4px] bg-accent" />
        <Txt className="text-[14px] leading-[22px]" numberOfLines={8} accessibilityLabel={t("ハイライトする文：{text}", { text })}>
          {text}
        </Txt>
      </View>
      <TextField
        value={comment}
        onChangeText={setComment}
        placeholder={t("ひとこと（なくてもよい）")}
        accessibilityLabel={t("ハイライトに添えるひとこと")}
        multiline
        maxLength={MAX_COMMENT}
      />
      <Button label={busy ? t("出しています…") : t("ハイライトを出す")} icon="pencil" variant="primary" disabled={busy} onPress={send} />
      <Txt tone="sub" className="px-[4px] text-[11.5px] leading-[17px]">
        {t("ハイライトはみんなに見える投稿として出ます（NIP-84）。フォローの人のタイムラインに、記事の題と一緒に出ます")}
      </Txt>
    </View>
  );
}

/** ハイライトを出すシート（文と、まわりの段落を渡す） */
export function openHighlightComposer(article: NDKEvent, text: string, context: string | undefined, onDone: (e: NDKEvent) => void) {
  openSheet({
    title: t("ハイライトする"),
    header: <Composer article={article} text={text} context={context} onDone={onDone} />,
    items: [],
  });
}

/** iPhone・Android：段落を長押ししたときのメニュー */
export function openParagraphMenu(article: NDKEvent, plain: string, onDone: (e: NDKEvent) => void) {
  openSheet({
    title: snippet(plain, 40),
    items: [
      { label: t("この段落をハイライト"), icon: "pencil", onPress: () => closeSheet(() => openHighlightComposer(article, plain, plain, onDone)) },
      {
        label: t("段落をコピー"),
        icon: "copy",
        onPress: () => {
          closeSheet();
          void Clipboard.setStringAsync(plain).then(() => toast(t("コピーしました")));
        },
      },
    ],
  });
}

function HighlightLine({ e }: { e: NDKEvent }) {
  const profile = useProfileValue(e.pubkey);
  const h = parseHighlight(e);
  return (
    <Txt className="text-[13px] leading-[19px]" numberOfLines={3}>
      <Txt inherit className="font-bold">
        {displayName(profile, e.pubkey)}
      </Txt>
      {h.comment ? t("：{comment}", { comment: h.comment }) : t("：（ひとことなし）")}
    </Txt>
  );
}

/** ハイライトの一覧（押すと、そのハイライトの投稿を開く） */
export function openHighlightList(title: string, list: NDKEvent[]) {
  openSheet({
    title,
    header: (
      <View className="gap-[8px] px-[12px] pb-[4px]">
        {list.slice(0, 8).map((e) => (
          <View key={e.id} className="gap-[2px] rounded-[12px] bg-chip px-[10px] py-[7px]">
            <Txt tone="accent" className="text-[12px]" numberOfLines={2}>
              「{snippet(e.content, 60)}」
            </Txt>
            <HighlightLine e={e} />
          </View>
        ))}
      </View>
    ),
    items: list.slice(0, 8).map((e) => ({
      label: t("「{text}」を開く", { text: snippet(e.content, 24) }),
      icon: "quote" as const,
      onPress: () => closeSheet(() => router.push(`/thread/${e.id}`)),
    })),
  });
}
