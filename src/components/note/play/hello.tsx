// はじめましてボタン（遊び機能 hello）：自己紹介のタグ（#introductions・#自己紹介 など。ホームの「はじめまして」のフィードと同じ）
// の付いたほかの人の投稿に、「はじめまして 👋」の札を出す。押すと定型のあいさつを選んで、その投稿への返信（kind 1）として送る。
// - 同じ人には 1 回だけ・1 日 10 回まで（端末に覚える。lib/play/collectStore.ts。同じ文を大量に送らないため）
// - 送るのは選んだとき。押しただけでは送らない。返信先の署名は signNote が確かめる
// - 一覧の行の中なので、動くものは置かない。match はタグを 1 回見るだけ
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { Pressable } from "react-native";

import { NEWCOMER_TAGS } from "@/components/home/feedChips";
import { Icon } from "@/components/icons/Icon";
import { explainReadonly } from "@/components/note/noteMenu";
import { openSheet } from "@/components/overlay/ActionSheet";
import { toast } from "@/components/overlay/Toast";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { todayKey } from "@/lib/localStats";
import { canHello, recordHello } from "@/lib/play/collectMath";
import { readHello, saveHello, useHelloLog } from "@/lib/play/collectStore";
import { useAccount, useCanSign } from "@/nostr/account";
import { publishNote } from "@/nostr/actions";
import { registerNotePlay, type NotePlayProps } from "./registry";

const TAGS = new Set(NEWCOMER_TAGS.map((x) => x.toLowerCase()));

/** 選べるあいさつ（送る文。英語の画面では英語で送る） */
const GREETINGS = ["はじめまして！よろしくお願いします 🔥", "ようこそ Nostr へ！", "はじめまして！これからよろしくね 👋", "ようこそ！のろしが届きました 🌄"]; // i18n-ignore（出すところ・送るところで t() を通す）

function isIntro(e: NDKEvent): boolean {
  if (e.kind !== 1) return false;
  for (const tag of e.tags) if (tag[0] === "t" && typeof tag[1] === "string" && TAGS.has(tag[1].toLowerCase())) return true;
  return false;
}

async function greet(me: string, event: NDKEvent, text: string) {
  const today = todayKey();
  const state = canHello(readHello(me), event.pubkey, today);
  if (state !== "ok") {
    toast(state === "already" ? t("この人にはもうあいさつしました") : t("あいさつは 1 日 {n} 回までです", { n: 10 }), "error");
    return;
  }
  feedback.press();
  try {
    await publishNote(text, event, [], undefined, undefined, undefined, { author: me });
    saveHello(me, recordHello(readHello(me), event.pubkey, today));
    toast(t("あいさつを送りました"), "ok", { icon: "hand" });
  } catch (err) {
    feedback.error();
    toast(err instanceof Error ? err.message : String(err), "error");
  }
}

function HelloBadge({ event }: NotePlayProps) {
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const log = useHelloLog(me);
  if (!me || event.pubkey === me) return null;
  const done = log.greeted.includes(event.pubkey);
  const open = () => {
    if (!canSign) return explainReadonly();
    openSheet({
      title: t("あいさつを選ぶ"),
      items: GREETINGS.map((g) => ({ label: t(g), icon: "hand" as const, onPress: () => void greet(me, event, t(g)) })),
    });
  };
  return (
    <Pressable
      testID="hello-button"
      accessibilityRole="button"
      accessibilityLabel={done ? t("あいさつ済み") : t("はじめましてのあいさつを送る")}
      disabled={done}
      onPress={open}
      hitSlop={6}
      className={`flex-row items-center gap-[6px] self-start rounded-full px-[12px] py-[6px] ${done ? "bg-chip" : "bg-accent/15"}`}
    >
      <Icon name={done ? "check" : "hand"} size={14} tone={done ? "sub" : "accent"} />
      <Txt tone={done ? "sub" : "accent"} className="text-[12.5px] font-bold">
        {done ? t("あいさつ済み") : t("はじめまして 👋")}
      </Txt>
    </Pressable>
  );
}

registerNotePlay({ id: "hello", flag: "hello", match: isIntro, Badge: HelloBadge });
