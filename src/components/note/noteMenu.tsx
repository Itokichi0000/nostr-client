// 投稿の長押しメニューと、♥ 長押しの絵文字リアクション
import { NDKKind, type NDKEvent } from "@nostr-dev-kit/ndk";
import * as Clipboard from "expo-clipboard";
import { translateNote } from "@/lib/translate";
import { router } from "expo-router";

import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { usePrefs } from "@/lib/prefs";
import { formatNumber } from "@/lib/format";
import { markFailed } from "@/lib/reactionFx";
import { shareText } from "@/lib/share";
import { deleteNote, reactTo, report, repost, unreact, unrepost, type ReportReason } from "@/nostr/actions";
import { setTrusted, strangerState, useShieldPrefs } from "@/nostr/shield";
import { isBookmarked, isPinned, setBookmark, setPin } from "@/nostr/lists";
import { useAccount } from "@/nostr/account";
import { hideReported } from "@/nostr/hidden";
import { isMuted, mute, unmute } from "@/nostr/mute";
import { SIGNING_LOGINS } from "@/nostr/signerHealth";
import { ndk } from "@/nostr/ndk";
import { reactionLabel, useStatsStore } from "@/nostr/stats";
import { loadWallet, sendZap, splitsToOthers, useWallet } from "@/nostr/wallet";
import { EmojiPicker, resolveChoice, savedChoice, type EmojiChoice } from "../EmojiPicker";
import { closeSheet, openSheet, type SheetItem } from "../overlay/ActionSheet";
import { toast } from "../overlay/Toast";
import { Txt } from "../Txt";
import { remindItem } from "./remindMenu";
import { threadMuteItem } from "./threadMute";
import { comedyFeel } from "./comedyFeel";
import { CHABUDAI_MS, flipTable, undoWord } from "@/lib/comedy";
// Amethyst・アカウントと安全：人の通報と、投稿の「リレーと中身」
import { reportUser } from "@/nostr/reportUser";
import { eventToolsItem } from "./eventTools";
// 見かけた絵文字を自分のスタンプに足す（Amethyst・絵文字とフィード）
import { emojiAddItem, emojisOfNote } from "../emoji/addEmojiSheet";
// Amethyst・リスト：ブックマークを公開・非公開のどちらで入れるか
import { bookmarkPrivacyItem } from "./bookmarkMenu";
// Amethyst・細かい動き（書く）：その投稿の人をフォローする・外す、リストに追加
import { authorMenuItems } from "./authorMenu";

/**
 * 失敗したら知らせる、送信系の操作。手ごたえは押した瞬間に呼ぶ側が返す（feedback.pop など。届くのを待つと遅れて震える）ので、
 * ここで返すのは、届かなかったときの「ブブッ」と、onDone（Zap のビリビリなど、済んでから返すもの）だけ
 */
export function runAction(fn: () => Promise<void>, done: string | null, onDone?: () => void, opts?: { retry?: boolean; onFail?: () => void }) {
  fn()
    .then(() => {
      onDone?.();
      // いいねのように何度も押すものは、知らせを出さない（ボタンの色と弾む動きでわかる）
      if (done) toast(done);
    })
    .catch((e: unknown) => {
      feedback.error();
      // 押した瞬間に足した数は、actions.ts がもう戻している。ボタンを小さく揺らして「元に戻った」を見せる（opts.onFail）
      opts?.onFail?.();
      const message = e instanceof Error ? e.message : String(e);
      // 公開リレーでは届かないことがよくあるので、同じ操作をもう一度できるボタンを付ける（Amethyst の Retry と同じ）。
      // お金を動かすもの（Zap）は付けない（払えたかわからないときに、続けて払わないように）
      if (opts?.retry === false) toast(message, "error");
      else
        toast(message, "error", {
          action: { label: "もう一度", onPress: () => runAction(fn, done, onDone, opts) },
          ms: RETRY_TOAST_MS,
        });
    });
}
/** 「もう一度」のついたエラーの知らせを出しておく時間 */
const RETRY_TOAST_MS = 7000;

/** ブックマークに入れたときの知らせ（しおりの絵と「見る」） */
export function bookmarkedToast(text = "ブックマークしました") {
  toast(text, "ok", { icon: "bookmark", action: { label: "見る", onPress: () => router.push("/saved") } });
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
              runAction(() => unrepost(event), "リポストを取り消しました", undefined, { onFail: () => markFailed(event.id, "repost") });
            },
          }
        : {
            label: "リポスト",
            icon: "repost",
            hint: "そのまま自分のタイムラインに流します",
            onPress: () => {
              feedback.pop();
              runAction(() => repost(event), "リポストしました", undefined, { onFail: () => markFailed(event.id, "repost") });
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

/**
 * 投稿の「⋯」・長押しのメニュー。よく使うものだけを上に並べ（6 つまで）、ほかは「共有・コピー」「そのほか」の奥に入れる。
 * 返信・リポスト・リアクションは投稿の下のボタンにあるので、ここには出さない
 */
export function openNoteMenu(event: NDKEvent, authorName: string) {
  const me = useAccount.getState().pubkey;
  const canSign = !!ndk.signer;
  const mine = event.pubkey === me;
  const muted = isMuted(event.pubkey);
  const items: SheetItem[] = [];

  if (canSign) {
    const saved = isBookmarked(event.id);
    items.push({
      label: saved ? "ブックマークを外す" : "ブックマーク",
      icon: "bookmark",
      onPress: () => {
        feedback.pop(!saved);
        // 入れたときは、しおりの絵がぽんと出る知らせに「見る」（ブックマークの一覧へ。Instagram の「保存しました」のように）
        runAction(() => setBookmark(event, !saved), saved ? "ブックマークを外しました" : null, saved ? undefined : bookmarkedToast);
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
  items.push({ label: "共有・コピー", icon: "share", onPress: () => openShareMenu(event) });
  if (!mine)
    items.push({
      label: "翻訳する",
      icon: "translate",
      onPress: () => void translateNote(event.id, event.content),
    });
  if (mine && canSign && event.kind === NDKKind.Text)
    items.push({ label: "書き直す", icon: "edit", onPress: () => router.push({ pathname: "/compose", params: { rewrite: event.id } }) });
  if (!mine) {
    items.push({
      label: muted ? `${authorName} のミュートを解除` : `${authorName} をミュート`,
      icon: "mute",
      tone: muted ? "fg" : "hot",
      onPress: () => {
        if (!muted) return openMuteMenu(event.pubkey, authorName);
        unmute(event.pubkey)
          .then(() => toast("ミュートを解除しました"))
          .catch((e: unknown) => toast(e instanceof Error ? e.message : String(e), "error"));
      },
    });
    if (canSign) items.push({ label: "通報…", icon: "flag", tone: "hot", onPress: () => openReportMenu(event) });
  }
  if (mine && canSign) {
    items.push({
      label: "この投稿を削除",
      icon: "trash",
      tone: "hot",
      onPress: () =>
        Alert.alert("投稿を削除しますか？", "削除の依頼を送ります。リレーによっては残ることがあります。", [
          { text: "やめる", style: "cancel" },
          {
            text: "削除",
            style: "destructive",
            onPress: () => {
              const remove = () => runAction(() => deleteNote(event), "削除しました");
              // ちゃぶ台返し：その投稿が画面に出ていれば、ひっくり返す演出のあとで消す（設定でオフにできる）
              if (usePrefs.getState().chabudai && flipTable(event.id)) {
                feedback.smack();
                setTimeout(remove, CHABUDAI_MS);
              } else remove();
            },
          },
        ]),
    });
  }
  items.push({ label: "そのほか…", icon: "more", onPress: () => openNoteMoreMenu(event, authorName) });

  openSheet({ title: authorName, items });
}

/** 「共有・コピー」：リンク・本文・DM・Kemuri */
function openShareMenu(event: NDKEvent) {
  const canSign = !!ndk.signer;
  const items: SheetItem[] = [
    {
      label: "リンクをコピー",
      icon: "link",
      onPress: () => {
        Clipboard.setStringAsync(noteLink(event)).then(() => toast("リンクをコピーしました"));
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
  ];
  if (canSign) items.push({ label: "DM で送る", icon: "send", onPress: () => shareToDm(event) });
  if (canSign && event.kind === NDKKind.Text)
    items.push({
      label: "Kemuri で紹介",
      icon: "flame",
      onPress: () => router.push({ pathname: "/story-new", params: { quote: event.id } }),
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
      label: "nostr: 参照をコピー",
      icon: "at",
      onPress: () => {
        Clipboard.setStringAsync(`nostr:${event.encode()}`).then(() => toast("コピーしました"));
      },
    },
  );
  openSheet({ title: "共有・コピー", items });
}

/** 「そのほか」：反応した人・会話のつながり・あとで知らせる・会話の通知 */
function openNoteMoreMenu(event: NDKEvent, authorName: string) {
  const me = useAccount.getState().pubkey;
  const items: SheetItem[] = [
    { label: "反応した人を見る", icon: "heart", onPress: () => router.push(`/reactions/${event.id}`) },
    { label: "会話マップで見る", icon: "map", onPress: () => router.push(`/map/${event.id}`) },
    { label: "のろしの広がりを見る", icon: "flame", onPress: () => router.push(`/spread/${event.id}`) },
  ];
  // あとで知らせる・会話の通知を切る（どちらもこの端末だけ。署名は要らない）
  if (me) items.push(remindItem(event), threadMuteItem(event));
  // 公開・非公開を選んでブックマーク（非公開は自分あてに暗号化。NIP-51 kind 10003）
  if (ndk.signer) items.push(bookmarkPrivacyItem(event));
  if (event.pubkey !== me) items.push({ label: `${authorName} のプロフィール`, icon: "user", onPress: () => router.push(`/user/${event.pubkey}`) });
  // その投稿の人をフォローする・外す、リストに追加（プロフィールを開かなくても）
  if (ndk.signer && me && event.pubkey !== me) items.push(...authorMenuItems(event.pubkey, authorName));
  // どのリレーにあるか・ほかのリレーにも送る・中身を見る（まとめて 1 つの入り口に）
  items.push(eventToolsItem(event));
  // 本文・リアクションのカスタム絵文字を、自分のスタンプに足す
  const emojiItem = emojiAddItem(emojisOfNote(event));
  if (emojiItem) items.push(emojiItem);
  // 安全の設定：知らない人としてたたまれる人を「大丈夫」にする・戻す（この端末だけ）
  if (me && event.pubkey !== me) {
    const trusted = useShieldPrefs.getState().trusted.includes(event.pubkey);
    if (trusted || strangerState(event.pubkey) === true)
      items.push({
        label: trusted ? `${authorName} を「大丈夫」から外す` : `${authorName} は大丈夫（たたまない）`,
        icon: "shield",
        hint: trusted ? undefined : "知らない人でも、この人の返信・通知・DM はたたみません（この端末だけ）",
        onPress: () => {
          setTrusted(event.pubkey, !trusted);
          toast(trusted ? "「大丈夫」から外しました" : `${authorName} をたたまないようにしました`);
        },
      });
  }
  openSheet({ title: "そのほか", items });
}

const REPORT_REASONS: { id: ReportReason; label: string }[] = [
  { id: "spam", label: "スパム" },
  { id: "impersonation", label: "なりすまし" },
  { id: "nudity", label: "性的な内容" },
  { id: "profanity", label: "暴言・嫌がらせ" },
  { id: "illegal", label: "違法な内容" },
  { id: "other", label: "その他" },
];

/**
 * 通報のメニューの上の注意。前は 1 つ目の理由（スパム）の下にだけ書いていたので、スパムのときだけの話に読めた。
 * 理由を押すとすぐ送る（確かめを挟まない）ことも、ここで言う
 */
function ReportNote() {
  return (
    <Txt tone="sub" className="px-[18px] pb-[8px] text-[12.5px] leading-[19px]">
      通報は公開されます（だれが通報したかも見えます）。理由を押すと、すぐに送ります。
    </Txt>
  );
}

/** 通報（NIP-56）。理由を選ぶ。通報は公開されるイベントなので、そのことを書いておく */
function openReportMenu(event: NDKEvent) {
  openSheet({
    title: "通報",
    header: <ReportNote />,
    items: REPORT_REASONS.map((r) => ({
      label: r.label,
      icon: "flag",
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
 * 人を通報する（NIP-56。p タグだけ）。理由の選び方は投稿の通報と同じ。
 * 通報した人は、この端末でミュートに入れて投稿を出さない（App Store のガイドライン 1.2。設定 → ミュートから戻せる）
 */
export function openUserReportMenu(pubkey: string, name: string) {
  if (!ndk.signer) return explainReadonly();
  openSheet({
    title: `${name} を通報`,
    header: <ReportNote />,
    items: REPORT_REASONS.map((r) => ({
      label: r.label,
      icon: "flag",
      onPress: () =>
        runAction(async () => {
          await reportUser(pubkey, r.id);
          mute(pubkey);
        }, "通報しました。この人の投稿は表示しません（設定 → ミュートから戻せます）"),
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
  comedyFeel(event, reactionLabel(choice.label), !had);
  runAction(async () => {
    const { content, emoji } = await resolveChoice(choice);
    const label = reactionLabel(content);
    const mine = useStatsStore.getState().byId[event.id]?.mine ?? {};
    if (Object.hasOwn(mine, label)) await unreact(event, label);
    else await reactTo(event, content, emoji);
  }, null, undefined, { onFail: () => markFailed(event.id, "react") });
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
    // ハリセンは、投稿をバシッと揺らして強めの手ごたえ
    comedyFeel(event, reactionLabel(choice.label), !already);
    const go = async () => {
      const { content, emoji } = await resolveChoice(choice);
      const label = reactionLabel(content);
      const mine = useStatsStore.getState().byId[event.id]?.mine ?? {};
      if (Object.hasOwn(mine, label)) await unreact(event, label);
      else await reactTo(event, content, emoji);
    };
    runAction(go, already ? undoWord(reactionLabel(choice.label), shown) : `${shown} を送りました`, undefined, { onFail: () => markFailed(event.id, "react") });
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
                runAction(() => unreact(event), "取り消しました", undefined, { onFail: () => markFailed(event.id, "react") });
              },
            },
          ]
        : [],
  });
}

/** ⚡ の長押し：設定の既定の金額（amount を渡すとその金額）をすぐ送る。ウォレットがつながっていなければ Zap の画面を開く */
export async function quickZap(event: NDKEvent, amount?: number) {
  await loadWallet();
  // Zap を作者のほかの人にも分ける投稿（zap タグ）は、すぐ送らずに Zap の画面で受け取る人と割合を見せてから
  if (useWallet.getState().status !== "ready" || splitsToOthers(event)) {
    router.push({ pathname: "/zap", params: { event: event.id } });
    return;
  }
  const sats = amount ?? usePrefs.getState().zapAmount;
  feedback.press();
  toast(`⚡ ${formatNumber(sats)} sats を送っています…`);
  // 払えなかったら、⚡ を小さく揺らして元に戻す（払えたときの「+21」・ビリビリは出さない）
  runAction(() => sendZap(event, sats, ""), `⚡ ${formatNumber(sats)} sats を送りました`, () => feedback.zap(sats), {
    retry: false,
    onFail: () => markFailed(event.id, "zap"),
  });
}
