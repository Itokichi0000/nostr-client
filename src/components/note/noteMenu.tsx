// 投稿の長押しメニューと、♥ 長押しの絵文字リアクション
import { NDKKind, type NDKEvent } from "@nostr-dev-kit/ndk";
import * as Clipboard from "expo-clipboard";
import { translateNote } from "@/lib/translate";
import { router } from "expo-router";

import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { usePrefs } from "@/lib/prefs";
import { formatNumber } from "@/lib/format";
import { openUrl } from "@/lib/openUrl";
import { shareText } from "@/lib/share";
import { deleteNote, reactTo, report, repost, unreact, unrepost, type ReportReason } from "@/nostr/actions";
import { isBookmarked, isPinned, setBookmark, setPin } from "@/nostr/lists";
import { useAccount } from "@/nostr/account";
import { hideReported } from "@/nostr/hidden";
import { isMuted, mute, unmute } from "@/nostr/mute";
import { SIGNING_LOGINS } from "@/nostr/signerHealth";
import { ndk } from "@/nostr/ndk";
import { reactionLabel, useStatsStore } from "@/nostr/stats";
import { loadWallet, sendZap, useWallet } from "@/nostr/wallet";
import { EmojiPicker, resolveChoice, savedChoice, type EmojiChoice } from "../EmojiPicker";
import { closeSheet, openSheet, type SheetItem } from "../overlay/ActionSheet";
import { toast } from "../overlay/Toast";
import { remindItem } from "./remindMenu";
import { threadMuteItem } from "./threadMute";

/**
 * 失敗したら知らせる、送信系の操作。手ごたえは押した瞬間に呼ぶ側が返す（feedback.pop など。届くのを待つと遅れて震える）ので、
 * ここで返すのは、届かなかったときの「ブブッ」と、onDone（Zap のビリビリなど、済んでから返すもの）だけ
 */
export function runAction(fn: () => Promise<void>, done: string | null, onDone?: () => void) {
  fn()
    .then(() => {
      onDone?.();
      // いいねのように何度も押すものは、知らせを出さない（ボタンの色と弾む動きでわかる）
      if (done) toast(done);
    })
    .catch((e: unknown) => {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    });
}

/** 読み取り専用のときに押された操作：黙って何もしないのではなく、理由とどうすればいいかを知らせる */
/** 署名できないときに押されたら、わけと、ログインし直す入り口を出す（ボタンは隠さない） */
export function explainReadonly() {
  feedback.error();
  Alert.alert(
    "いまは読むだけのログインです",
    `投稿・いいね・DM・プロフィールの編集は、${SIGNING_LOGINS}でログインすると使えます`,
    [
      { text: "やめる", style: "cancel" },
      { text: "ログインし直す", onPress: () => router.push("/account-add") },
    ],
  );
}

/** ミュートする期間（X と同じ。期限が来たら自動で外す） */
const MUTE_SPANS: { label: string; seconds: number | null }[] = [
  { label: "24 時間", seconds: 86400 },
  { label: "7 日", seconds: 7 * 86400 },
  { label: "30 日", seconds: 30 * 86400 },
  { label: "ずっと", seconds: null },
];

/** 人をミュートする期間を選ぶ（この端末だけのミュート） */
export function openMuteMenu(pubkey: string, name: string) {
  openSheet({
    title: `${name} をミュートする期間`,
    items: MUTE_SPANS.map((span) => ({
      label: span.label,
      icon: span.seconds ? ("clock" as const) : ("mute" as const),
      tone: span.seconds ? undefined : ("hot" as const),
      hint: span.seconds ? "過ぎたら自動で解除します" : "自分で解除するまで",
      onPress: () => {
        mute(pubkey, span.seconds ? Math.floor(Date.now() / 1000) + span.seconds : undefined);
        toast(span.seconds ? `${span.label} ミュートしました` : "ミュートしました");
      },
    })),
  });
}

/** 投稿を DM で送る画面を開く（X の「ダイレクトメッセージで送る」） */
export function shareToDm(event: NDKEvent) {
  if (!ndk.signer) return explainReadonly();
  router.push({ pathname: "/dm-share", params: { note: event.id, ref: event.encode(), author: event.pubkey } });
}

export function noteLink(event: NDKEvent): string {
  return `https://njump.me/${event.encode()}`;
}

/** リポストするか引用するかを選ぶ */
export function openRepostMenu(event: NDKEvent) {
  const reposted = useStatsStore.getState().byId[event.id]?.repostedByMe;
  openSheet({
    title: "リポスト",
    items: [
      reposted
        ? {
            label: "リポストを取り消す",
            icon: "repost",
            tone: "hot",
            hint: "削除の依頼を送ります",
            onPress: () => {
              feedback.pop(false);
              runAction(() => unrepost(event), "リポストを取り消しました");
            },
          }
        : {
            label: "リポスト",
            icon: "repost",
            hint: "そのまま自分のタイムラインに流します",
            onPress: () => {
              feedback.pop();
              runAction(() => repost(event), "リポストしました");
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
  const muted = isMuted(event.pubkey);
  const items: SheetItem[] = [];

  if (canSign) {
    items.push(
      {
        label: "返信",
        icon: "reply",
        onPress: () => router.push({ pathname: "/compose", params: { reply: event.id } }),
      },
      { label: "リポスト・引用", icon: "repost", onPress: () => openRepostMenu(event) },
      {
        label: "DM で送る",
        icon: "send",
        hint: "この投稿を会話に送ります。相手の DM では中身ごとカードで出ます",
        onPress: () => shareToDm(event),
      },
      { label: "絵文字でリアクション", icon: "smile", hint: "投稿の下の ＋ からも選べます", onPress: () => openReactionPicker(event) },
    );
    if (event.kind === 1)
      items.push({
        label: "Kemuri で紹介",
        icon: "flame",
        hint: "この投稿のカードを載せた Kemuri（24 時間で消える）",
        onPress: () => router.push({ pathname: "/story-new", params: { quote: event.id } }),
      });
    const saved = isBookmarked(event.id);
    items.push({
      label: saved ? "ブックマークを外す" : "ブックマーク",
      icon: "bookmark",
      hint: saved ? undefined : "メニューの「ブックマーク」から見られます",
      onPress: () => {
        feedback.pop(!saved);
        runAction(() => setBookmark(event, !saved), saved ? "ブックマークを外しました" : "ブックマークしました");
      },
    });
    if (mine) {
      const pinned = isPinned(event.id);
      items.push({
        label: pinned ? "ピン留めを外す" : "プロフィールにピン留め",
        icon: "pin",
        onPress: () => {
          feedback.pop(!pinned);
          runAction(() => setPin(event, !pinned), pinned ? "ピン留めを外しました" : "ピン留めしました");
        },
      });
    }
  }
  // あとで知らせる（その時刻に「通知」に出す。署名は要らない）
  if (me) items.push(remindItem(event));
  items.push({
    label: "反応した人を見る",
    icon: "heart",
    hint: "いいね・リポスト・引用・Zap した人",
    onPress: () => router.push(`/reactions/${event.id}`),
  });
  items.push({
    label: "会話マップで見る",
    icon: "map",
    hint: "返信のつながりを木の形で",
    onPress: () => router.push(`/map/${event.id}`),
  });
  items.push({
    label: "のろしの広がりを見る",
    icon: "flame",
    hint: "リポスト・引用で、誰から誰へ伝わったか",
    onPress: () => router.push(`/spread/${event.id}`),
  });
  items.push({
    label: "翻訳する",
    icon: "translate",
    hint: "ブラウザが訳せるときはその場で、できないときは Google 翻訳を開きます",
    onPress: () => void translateNote(event.id, event.content),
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
        shareText(url, url);
      },
    },
    {
      label: "翻訳",
      icon: "globe",
      hint: "Google 翻訳で開きます",
      onPress: () =>
        openUrl(`https://translate.google.com/?sl=auto&tl=ja&op=translate&text=${encodeURIComponent(event.content.slice(0, 4000))}`),
    },
  );
  // 会話の通知を切る（自分の投稿がたくさん反応をもらっているときなど）。ログインしているときだけ
  if (me) items.push(threadMuteItem(event));
  if (!mine) {
    items.push(
      { label: `${authorName} のプロフィール`, icon: "user", onPress: () => router.push(`/user/${event.pubkey}`) },
      {
        label: muted ? `${authorName} のミュートを解除` : `${authorName} をミュート`,
        icon: "mute",
        tone: muted ? "fg" : "hot",
        hint: muted ? "ミュート一覧（NIP-51）に入っていれば、そこからも外します" : "この人の投稿と通知を隠します（この端末だけ。期間を選べます）",
        onPress: () => {
          if (!muted) return openMuteMenu(event.pubkey, authorName);
          unmute(event.pubkey)
            .then(() => toast("ミュートを解除しました"))
            .catch((e: unknown) => toast(e instanceof Error ? e.message : String(e), "error"));
        },
      },
    );
    if (canSign) items.push({ label: "通報…", icon: "flag", tone: "hot", onPress: () => openReportMenu(event) });
  }
  if (mine && canSign && event.kind === NDKKind.Text) {
    items.push({
      label: "書き直す",
      icon: "edit",
      hint: "新しく上げ直して、この投稿を消します（Nostr の投稿は直せないため）",
      onPress: () => router.push({ pathname: "/compose", params: { rewrite: event.id } }),
    });
  }
  if (mine && canSign) {
    items.push({
      label: "この投稿を削除",
      icon: "trash",
      tone: "hot",
      hint: "削除の依頼を送ります。リレーによっては残ることがあります",
      onPress: () =>
        Alert.alert("投稿を削除しますか？", "取り消せません。", [
          { text: "やめる", style: "cancel" },
          { text: "削除", style: "destructive", onPress: () => runAction(() => deleteNote(event), "削除しました") },
        ]),
    });
  }

  openSheet({ title: authorName, items });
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
    title: "通報",
    items: REPORT_REASONS.map((r) => ({
      label: r.label,
      icon: "flag",
      hint: r.id === "spam" ? "通報は公開されます（誰が通報したかも見えます）" : undefined,
      // 通報した投稿は、この端末ですぐに隠す（開き直しても隠したまま）
      onPress: () =>
        runAction(async () => {
          await report(event, r.id);
          hideReported(event.id);
        }, "通報しました。この投稿は表示しません"),
    })),
  });
}

/**
 * ＋ の長押し：設定で選んだリアクション（初期は ❤️）をすぐ送る。もう付けていれば、それだけを取り消す。
 * 知らせは出さず、ボタンの色と弾む動きで示す
 */
export function toggleQuickReaction(event: NDKEvent) {
  const choice = savedChoice(usePrefs.getState().quickReaction);
  // 押した瞬間に（付ける・外す）手ごたえ。長押しが決まった「ゴツッ」は Pressable が先に返している
  const had = Object.hasOwn(useStatsStore.getState().byId[event.id]?.mine ?? {}, reactionLabel(choice.label));
  feedback.pop(!had);
  runAction(async () => {
    const { content, emoji } = await resolveChoice(choice);
    const label = reactionLabel(content);
    const mine = useStatsStore.getState().byId[event.id]?.mine ?? {};
    if (Object.hasOwn(mine, label)) await unreact(event, label);
    else await reactTo(event, content, emoji);
  }, null);
}

/** 絵文字・スタンプを選んでリアクション（投稿の下の ＋） */

export function openReactionPicker(event: NDKEvent) {
  const stats = useStatsStore.getState().byId[event.id];
  const pick = (choice: EmojiChoice) => {
    closeSheet();
    usePrefs.getState().pushRecentEmoji({ label: choice.label, url: choice.custom?.url });
    const shown = choice.label === "+" ? "❤️" : choice.stamp ? choice.stamp.label : choice.label;
    // スタンプはいくつも付けられる。もう付けているものを選ぶと、それだけを取り消す
    const already = Object.values(stats?.mine ?? {}).some((m) => m.content === choice.label || (choice.label === "+" && m.content === "+"));
    feedback.pop(!already);
    const go = async () => {
      const { content, emoji } = await resolveChoice(choice);
      const label = reactionLabel(content);
      const mine = useStatsStore.getState().byId[event.id]?.mine ?? {};
      if (Object.hasOwn(mine, label)) await unreact(event, label);
      else await reactTo(event, content, emoji);
    };
    runAction(go, already ? `${shown} を取り消しました` : `${shown} を送りました`);
  };
  const count = Object.keys(stats?.mine ?? {}).length;

  openSheet({
    title: count > 0 ? `リアクション（付けたもの ${count}）` : "リアクション",
    header: <EmojiPicker onPick={pick} selected={Object.values(stats?.mine ?? {}).map((m) => m.content)} />,
    items:
      count > 0
        ? [
            {
              label: count > 1 ? `付けたリアクションを全部取り消す（${count}）` : "リアクションを取り消す",
              icon: "close",
              tone: "hot",
              hint: "絵文字・スタンプはいくつでも付けられます。付けたものをもう一度選ぶと、それだけを取り消します",
              onPress: () => {
                feedback.pop(false);
                runAction(() => unreact(event), "取り消しました");
              },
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
  feedback.press();
  toast(`⚡ ${formatNumber(sats)} sats を送っています…`);
  runAction(() => sendZap(event, sats, ""), `⚡ ${formatNumber(sats)} sats を送りました`, () => feedback.zap(sats));
}
