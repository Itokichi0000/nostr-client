// 投稿の長押しメニューと、♥ 長押しの絵文字リアクション
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import * as Clipboard from "expo-clipboard";
import { router } from "expo-router";
import { Image } from "expo-image";
import { Alert, Linking, Pressable, ScrollView, Share, View } from "react-native";

import { feedback } from "@/lib/feedback";
import { usePrefs } from "@/lib/prefs";
import { formatNumber } from "@/lib/format";
import { deleteNote, reactTo, report, repost, unreact, unrepost, type ReportReason } from "@/nostr/actions";
import { isBookmarked, isPinned, setBookmark, setPin, useMyLists, type CustomEmoji } from "@/nostr/lists";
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
      reposted
        ? {
            label: "リポストを取り消す",
            icon: "repost",
            tone: "braise",
            hint: "削除の依頼を送ります",
            onPress: () => runAction(() => unrepost(event), "リポストを取り消しました"),
          }
        : {
            label: "リポスト",
            icon: "repost",
            hint: "そのまま自分のタイムラインに流します",
            onPress: () => runAction(() => repost(event), "リポストしました"),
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
    const saved = isBookmarked(event.id);
    items.push({
      label: saved ? "ブックマークを外す" : "ブックマーク",
      icon: "bookmark",
      hint: saved ? undefined : "Me → ブックマーク から見られます",
      onPress: () => runAction(() => setBookmark(event, !saved), saved ? "ブックマークを外しました" : "ブックマークしました"),
    });
    if (mine) {
      const pinned = isPinned(event.id);
      items.push({
        label: pinned ? "ピン留めを外す" : "プロフィールにピン留め",
        icon: "pin",
        onPress: () => runAction(() => setPin(event, !pinned), pinned ? "ピン留めを外しました" : "ピン留めしました"),
      });
    }
  }
  items.push({
    label: "反応した人を見る",
    icon: "heart",
    hint: "いいね・リポスト・Zap した人",
    onPress: () => router.push(`/reactions/${event.id}`),
  });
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
    {
      label: "翻訳",
      icon: "globe",
      hint: "Google 翻訳で開きます",
      onPress: () =>
        Linking.openURL(
          `https://translate.google.com/?sl=auto&tl=ja&op=translate&text=${encodeURIComponent(event.content.slice(0, 4000))}`,
        ).catch(() => {}),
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
    if (canSign) items.push({ label: "通報…", icon: "flag", tone: "braise", onPress: () => openReportMenu(event) });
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

const REPORT_REASONS: { id: ReportReason; label: string }[] = [
  { id: "spam", label: "スパム" },
  { id: "impersonation", label: "なりすまし" },
  { id: "nudity", label: "性的な内容" },
  { id: "profanity", label: "暴言・嫌がらせ" },
  { id: "illegal", label: "違法な内容" },
  { id: "other", label: "その他" },
];

/** 通報（NIP-56）。理由を選ぶ。通報は公開されるイベントなので、そのことを書いておく */
function openReportMenu(event: NDKEvent) {
  openSheet({
    title: "report",
    status: "■ NIP-56",
    items: REPORT_REASONS.map((r) => ({
      label: r.label,
      icon: "flag",
      hint: r.id === "spam" ? "通報は公開されます（誰が通報したかも見えます）" : undefined,
      onPress: () => runAction(() => report(event, r.id), "通報しました"),
    })),
  });
}

/** ♥ を長押ししたときの絵文字リアクション */
export const REACTIONS = ["+", "🤙", "🔥", "😂", "👀", "🙏", "⚡", "🫡", "🎉", "🍵"];

export function openReactionPicker(event: NDKEvent) {
  const stats = useStatsStore.getState().byId[event.id];
  const custom = useMyLists.getState().emojis;
  const pick = (content: string, emoji?: CustomEmoji) => {
    closeSheet();
    const go = async () => {
      // すでに別の反応をしていたら、取り消してから送る
      if (stats?.likedByMe && stats.myReactionId) await unreact(event);
      await reactTo(event, content, emoji);
    };
    runAction(go, content === "+" ? "いいねしました" : `${content} を送りました`);
  };

  openSheet({
    title: "reaction",
    status: "■ react",
    header: (
      <ScrollView style={{ maxHeight: 300 }} contentContainerStyle={{ padding: 12, gap: 10 }}>
        <View className="flex-row flex-wrap gap-[6px]">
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
        {custom.length > 0 ? (
          <>
            <Txt tone="dim" className="text-[11px]">
              {"// カスタム絵文字"}
            </Txt>
            <View className="flex-row flex-wrap gap-[6px]">
              {custom.map((e) => {
                const selected = stats?.myReaction === `:${e.shortcode}:`;
                return (
                  <Pressable
                    key={e.shortcode}
                    accessibilityRole="button"
                    accessibilityLabel={`:${e.shortcode}:`}
                    onPress={() => pick(`:${e.shortcode}:`, e)}
                    className={`h-[44px] w-[44px] items-center justify-center border-2 ${selected ? "border-encre" : "border-line"}`}
                  >
                    <Image source={e.url} style={{ width: 28, height: 28 }} contentFit="contain" transition={0} />
                  </Pressable>
                );
              })}
            </View>
          </>
        ) : null}
      </ScrollView>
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
