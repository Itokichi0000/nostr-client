// 1 件の投稿を昔の Windows の窓で見せる（Mac 版のレトロ表示）。Misskey のノートのように、写真を大きく、スタンプの絵を大きく。
// タイトルバー：アイコンと「名前 — 写真のファイル名」。＿ でたたむ・□ でスレッドを開く・× でこの画面から隠す。
// 下の欄：のろし中か・どのアプリから来たか・ストーリーに出ているか
import { NDKKind, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useProfileValue } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";

import { useNow } from "@/lib/clock";
import { displayName, formatNumber, fullTime, relativeTime } from "@/lib/format";
import { coverOf, fileNameOf, sourceOf } from "@/lib/media";
import { useCanSign } from "@/nostr/account";
import { remember } from "@/nostr/eventCache";
import { hideEvent } from "@/nostr/hidden";
import { useInStories } from "@/nostr/stories";
import { useNoteStats } from "@/nostr/stats";
import { Avatar } from "../Avatar";
import { NoteContent } from "../note/NoteContent";
import { AvatarLink, ReplyContext, useHandle, useHot, useRepostInner, type RowProps } from "../note/NoteRow";
import { explainReadonly, openNoteMenu, openReactionPicker, openRepostMenu, quickZap } from "../note/noteMenu";
import { toast } from "../overlay/Toast";
import { INK_SUB, SUNKEN } from "./bevel";
import { DotText, RetroButton, RetroWindow } from "./Retro";
import { RetroStamps } from "./RetroStamps";

/** たたんだ投稿（一覧の行が使い回されても、たたんだままにする） */
const collapsedIds = new Set<string>();

const isRepost = (e: NDKEvent) => e.kind === NDKKind.Repost || e.kind === NDKKind.GenericRepost;

/** 窓のタイトル：写真があればそのファイル名、なければ本文の書き出し */
function titleOf(event: NDKEvent): string {
  const cover = coverOf(event);
  if (cover) return fileNameOf(cover.url);
  const text = event.content.replace(/\s+/g, " ").replace(/(https?|nostr):\S+/g, "").trim();
  return text ? `${[...text].slice(0, 18).join("")}${[...text].length > 18 ? "…" : ""}.txt` : "メモ帳";
}

function StatusLine({ event, focus }: { event: NDKEvent; focus?: boolean }) {
  const s = useNoteStats(event.id);
  const hot = useHot(event);
  const n = s.likes + s.reposts + s.replies;
  if (focus) return <>{fullTime(event.created_at)}</>;
  return <>{hot ? `のろし中 — 3 時間で ${n} の反応` : n > 0 ? `反応 ${n}` : "まだ反応はありません"}</>;
}

function Actions({ event, name }: { event: NDKEvent; name: string }) {
  const s = useNoteStats(event.id);
  const canSign = useCanSign();
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6, paddingTop: 8, borderTopWidth: 1, borderTopColor: "#dfdfdf" }}>
      <RetroButton
        label={`↩ 返信${s.replies ? ` ${s.replies}` : ""}`}
        a11y={`返信 ${s.replies}件。返信する`}
        onPress={canSign ? () => router.push({ pathname: "/compose", params: { reply: event.id } }) : explainReadonly}
      />
      <RetroButton
        label={`のろしを継ぐ${s.reposts ? ` ${s.reposts}` : ""}`}
        a11y={`リポスト ${s.reposts}件${s.repostedByMe ? "、リポスト済み" : ""}`}
        down={s.repostedByMe}
        onPress={canSign ? () => openRepostMenu(event) : explainReadonly}
      />
      <RetroButton label="＋ スタンプ" a11y="スタンプ帳を開いてスタンプを送る" onPress={canSign ? () => openReactionPicker(event) : explainReadonly} />
      <RetroButton
        a11y={`Zap ${s.zapSats} sats。長押しで既定の金額をすぐ送る`}
        down={s.zappedByMe}
        onPress={canSign ? () => router.push({ pathname: "/zap", params: { event: event.id } }) : explainReadonly}
        onLongPress={canSign ? () => quickZap(event) : undefined}
      >
        <DotText style={{ color: "#8a3409" }}>⚡ Zap{s.zapSats ? ` ${formatNumber(s.zapSats)}` : ""}</DotText>
      </RetroButton>
      <View style={{ flex: 1 }} />
      <RetroButton label="…" a11y="その他の操作" onPress={() => openNoteMenu(event, name)} />
    </View>
  );
}

function NoteWindowBody({ event, focus, hideReplyContext }: { event: NDKEvent; focus?: boolean; hideReplyContext?: boolean }) {
  remember(event);
  const profile = useProfileValue(event.pubkey);
  const handle = useHandle(profile, event.pubkey);
  const now = useNow();
  const name = displayName(profile, event.pubkey);
  return (
    <Pressable
      accessibilityRole={focus ? undefined : "button"}
      accessibilityLabel={focus ? undefined : `${name} の投稿、${relativeTime(event.created_at, now)}。押すとスレッドを開く`}
      disabled={focus}
      onPress={() => router.push(`/thread/${event.id}`)}
      style={{ backgroundColor: "#ffffff", marginTop: 3, marginHorizontal: 1, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 10, boxShadow: SUNKEN, flexDirection: "row", gap: 14 }}
    >
      <AvatarLink pubkey={event.pubkey} size={52} />
      <View style={{ flex: 1, minWidth: 0, gap: 8 }}>
        <View style={{ flexDirection: "row", alignItems: "baseline", gap: 6 }}>
          <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 16, fontWeight: "700", color: "#000000" }}>
            {name}
          </Text>
          <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 13, color: INK_SUB }}>
            {handle}
          </Text>
          <Text style={{ marginLeft: "auto", fontSize: 13, color: INK_SUB }}>{relativeTime(event.created_at, now)}</Text>
        </View>
        {hideReplyContext ? null : <ReplyContext event={event} />}
        <NoteContent key={event.id} event={event} collapse={!focus} selectable={focus} size={focus ? "lg" : "md"} />
        <RetroStamps event={event} max={focus ? 40 : 14} />
        <Actions event={event} name={name} />
      </View>
    </Pressable>
  );
}

function ReposterName({ pubkey }: { pubkey: string }) {
  const profile = useProfileValue(pubkey);
  return <>{displayName(profile, pubkey)}</>;
}

/** 投稿 1 件の窓（リポストは、継いだ人の名前をタイトルに入れて中の投稿を出す） */
export function RetroNote({ event, reposters, selected, focus, hideReplyContext }: RowProps) {
  const repost = isRepost(event);
  const { inner } = useRepostInner(repost ? event : null);
  const note = repost ? inner : event;
  const author = useProfileValue(note?.pubkey);
  const [hover, setHover] = useState(false);
  const [collapsed, setCollapsed] = useState(() => collapsedIds.has(event.id));
  const authorName = note ? displayName(author, note.pubkey) : "";
  const story = useInStories(note);
  const by = reposters && reposters.length > 0 ? reposters[0] : event.pubkey;

  const toggle = () => {
    if (collapsed) collapsedIds.delete(event.id);
    else collapsedIds.add(event.id);
    setCollapsed(!collapsed);
  };
  const hide = () => {
    hideEvent(event.id);
    toast("この投稿を隠しました（開き直すと、また出ます）");
  };

  const title = note ? `${authorName} — ${titleOf(note)}` : "読み込み中…";
  return (
    <View onPointerEnter={() => setHover(true)} onPointerLeave={() => setHover(false)} style={{ paddingHorizontal: 14, paddingVertical: 8 }}>
      <RetroWindow
        title={repost ? `のろしを継いだ：${title}` : title}
        icon={note ? <Avatar pubkey={note.pubkey} size={16} /> : undefined}
        active={hover || !!selected || !!focus}
        onMinimize={focus ? undefined : toggle}
        minimizeLabel={collapsed ? "ひらく" : "たたむ"}
        onMaximize={note && !focus ? () => router.push(`/thread/${note.id}`) : undefined}
        maximizeLabel="スレッドを開く"
        onClose={focus ? undefined : hide}
        closeLabel="この投稿を隠す"
        status={
          note
            ? [
                <StatusLine key="s" event={note} focus={focus} />,
                repost ? (
                  <ReposterName key="r" pubkey={by} />
                ) : (
                  sourceOf(note)
                ),
                ...(story ? ["ストーリーに出ています"] : []),
              ]
            : undefined
        }
      >
        {collapsed ? null : note ? (
          <NoteWindowBody event={note} focus={focus} hideReplyContext={hideReplyContext} />
        ) : (
          <View style={{ backgroundColor: "#ffffff", marginTop: 3, padding: 14, boxShadow: SUNKEN }}>
            <DotText>{note === null ? "元の投稿が見つかりません" : "読み込み中…"}</DotText>
          </View>
        )}
      </RetroWindow>
    </View>
  );
}
