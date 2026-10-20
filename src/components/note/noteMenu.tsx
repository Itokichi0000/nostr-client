// 投稿の長押しメニューと、♥ 長押しの絵文字リアクション
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import * as Clipboard from "expo-clipboard";
import { router } from "expo-router";
import { Alert, Pressable, Share, View } from "react-native";

import { feedback } from "@/lib/feedback";
import { usePrefs } from "@/lib/prefs";
import { formatNumber } from "@/lib/format";
import { deleteNote, reactTo, repost, unreact } from "@/nostr/actions";
import { useAccount } from "@/nostr/account";
import { ndk } from "@/nostr/ndk";
import { useStatsStore } from "@/nostr/stats";
import { loadWallet, sendZap, useWallet } from "@/nostr/wallet";
import { closeSheet, openSheet, type SheetItem } from "../overlay/ActionSheet";
import { toast } from "../overlay/Toast";
import { Txt } from "../Txt";

/** 失敗したら知らせる、送信系の操作 */
export function runAction(fn: () => Promise<void>, done: string, kind: "sent" | "zap" = "sent") {
  fn()
    .then(() => {
      feedback[kind]();
      toast(done);
    })
    .catch((e: unknown) => {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    });
}

export function noteLink(event: NDKEvent): string {
  return `https://njump.me/${event.encode()}`;
}

/** リポストするか引用するかを選ぶ */
export function openRepostMenu(event: NDKEvent) {
  const reposted = useStatsStore.getState().byId[event.id]?.repostedByMe;
  openSheet({
    title: "repost",
    status: "■ share",
    items: [
      {
        label: reposted ? "リポスト済み" : "リポスト",
        icon: "repost",
        tone: reposted ? "dim" : "creme",
        hint: "そのまま自分のタイムラインに流します",
        onPress: () => {
          if (!reposted) runAction(() => repost(event), "リポストしました");
        },
      },
      {
        label: "引用して投稿",
        icon: "quote",
        hint: "コメントを付けて紹介します",
        onPress: () => router.push({ pathname: "/compose", params: { quote: event.id } }),
      },
    ],
  });
}

export function openNoteMenu(event: NDKEvent, authorName: string) {
  const me = useAccount.getState().pubkey;
  const canSign = !!ndk.signer;
  const mine = event.pubkey === me;
  const muted = usePrefs.getState().mutedPubkeys.includes(event.pubkey);
  const items: SheetItem[] = [];

  if (canSign) {
    items.push(
      {
        label: "返信",
        icon: "reply",
        onPress: () => router.push({ pathname: "/compose", params: { reply: event.id } }),
      },
      { label: "リポスト・引用", icon: "repost", onPress: () => openRepostMenu(event) },
      { label: "絵文字でリアクション", icon: "smile", hint: "♥ の長押しでも選べます", onPress: () => openReactionPicker(event) },
    );
  }
  items.push(
    {
      label: "本文をコピー",
      icon: "copy",
      onPress: () => {
        Clipboard.setStringAsync(event.content).then(() => toast("本文をコピーしました"));
      },
    },
    {
      label: "リンクをコピー",
      icon: "link",
      hint: "njump.me のリンク（Nostr を使っていない人にも見られます）",
      onPress: () => {
        Clipboard.setStringAsync(noteLink(event)).then(() => toast("リンクをコピーしました"));
      },
    },
    {
      label: "nostr: 参照をコピー",
      icon: "at",
      hint: "ほかの Nostr アプリに貼り付けて引用できます",
      onPress: () => {
        Clipboard.setStringAsync(`nostr:${event.encode()}`).then(() => toast("コピーしました"));
      },
    },
    {
      label: "共有…",
      icon: "share",
      onPress: () => {
        const url = noteLink(event);
        Share.share({ url, message: url }).catch(() => {});
      },
    },
  );
  if (!mine) {
    items.push(
      { label: `${authorName} のプロフィール`, icon: "user", onPress: () => router.push(`/user/${event.pubkey}`) },
      {
        label: muted ? `${authorName} のミュートを解除` : `${authorName} をミュート`,
        icon: "mute",
        tone: muted ? "creme" : "braise",
        hint: muted ? undefined : "この人の投稿と通知を隠します（この端末だけ）",
        onPress: () => {
          usePrefs.getState().toggleMutedPubkey(event.pubkey);
          toast(muted ? "ミュートを解除しました" : "ミュートしました");
        },
      },
    );
  }
  if (mine && canSign) {
    items.push({
      label: "この投稿を削除",
      icon: "trash",
      tone: "braise",
      hint: "削除の依頼を送ります。リレーによっては残ることがあります",
      onPress: () =>
        Alert.alert("投稿を削除しますか？", "取り消せません。", [
          { text: "やめる", style: "cancel" },
          { text: "削除", style: "destructive", onPress: () => runAction(() => deleteNote(event), "削除しました") },
        ]),
    });
  }

  openSheet({ title: authorName, status: "■ note", items });
}

/** ♥ を長押ししたときの絵文字リアクション */
export const REACTIONS = ["+", "🤙", "🔥", "😂", "👀", "🙏", "⚡", "🫡", "🎉", "🍵"];

export function openReactionPicker(event: NDKEvent) {
  const stats = useStatsStore.getState().byId[event.id];
  const pick = (content: string) => {
    closeSheet();
    const go = async () => {
      // すでに別の反応をしていたら、取り消してから送る
      if (stats?.likedByMe && stats.myReactionId) await unreact(event);
      await reactTo(event, content);
    };
    runAction(go, content === "+" ? "いいねしました" : `${content} を送りました`);
  };

  openSheet({
    title: "reaction",
    status: "■ react",
    header: (
      <View className="flex-row flex-wrap gap-[6px] p-[12px]">
        {REACTIONS.map((r) => {
          const selected = stats?.myReaction === r;
          return (
            <Pressable
              key={r}
              accessibilityRole="button"
              accessibilityLabel={r === "+" ? "いいね" : r}
              onPress={() => pick(r)}
              className={`h-[44px] w-[52px] items-center justify-center border-2 ${selected ? "border-encre bg-encre" : "border-line"}`}
            >
              <Txt tone={selected ? "papier" : "creme"} className="text-[20px]">
                {r === "+" ? "♥" : r}
              </Txt>
            </Pressable>
          );
        })}
      </View>
    ),
    items: stats?.likedByMe
      ? [
          {
            label: "リアクションを取り消す",
            icon: "close",
            tone: "braise",
            onPress: () => runAction(() => unreact(event), "取り消しました"),
          },
        ]
      : [],
  });
}

/** ⚡ の長押し：設定の既定の金額をすぐ送る。ウォレットがつながっていなければ Zap の画面を開く */
export async function quickZap(event: NDKEvent) {
  await loadWallet();
  if (useWallet.getState().status !== "ready") {
    router.push({ pathname: "/zap", params: { event: event.id } });
    return;
  }
  const sats = usePrefs.getState().zapAmount;
  toast(`⚡ ${formatNumber(sats)} sats を送っています…`);
  runAction(() => sendZap(event, sats, ""), `⚡ ${formatNumber(sats)} sats を送りました`, "zap");
}
