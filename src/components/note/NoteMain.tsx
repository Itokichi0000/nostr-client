// 投稿の本文（NoteRow の一覧の行・スレッドの主役）。NoteContent の前後に、Amethyst・通知と投稿のまとまりのものを足す：
// - 件名（NIP-14 の subject）：本文の上に太字で
// - 書き直し（kind 1010）：書いた本人のいちばん新しい版の中身で出し、「編集済み」の札（押すと前の版の一覧）
// - ほかの SNS から橋渡しされた投稿（NIP-48 の proxy）：「ActivityPub から」などの札と、元の投稿へのリンク
// - 投稿に使ったアプリ（NIP-89 の client）：スレッドの主役の下に小さく「via ○○」
// - 本文をそのまま読む種類でないもの：KindCards.tsx のカード（コード・ファイル・Wiki・alt）
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { router } from "expo-router";
import { memo, useMemo, type ComponentProps } from "react";
import { Pressable, View } from "react-native";

import { Icon } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { cleanName } from "@/lib/format";
import { isMediaUrl } from "@/lib/mediaUrl";
import { isHttpUrl, openUrl } from "@/lib/openUrl";
import { usePlay } from "@/lib/play/flags";
import { CUSTOM_TAGS } from "@/nostr/customEvents";
import { useEditedView } from "@/nostr/edits";
import { isTextKind, KindCard } from "./KindCards";
import { NoteContent } from "./NoteContent";
import { t } from "@/i18n";

type ContentProps = Omit<ComponentProps<typeof NoteContent>, "event">;

/** 件名（NIP-14）。短い投稿（kind 1）だけ */
export function subjectOf(tags: string[][]): string {
  const v = tags.find((t) => t[0] === "subject" && t[1])?.[1];
  return v ? cleanName(v).trim().slice(0, 120) : "";
}

/** NIP-48 の橋渡しの印（protocol → 札の文） */
const PROXY_LABEL: Record<string, string> = {
  activitypub: "ActivityPub から", // i18n-ignore（出すところで t() で訳す）
  atproto: "Bluesky から", // i18n-ignore（出すところで t() で訳す）
  rss: "RSS から", // i18n-ignore（出すところで t() で訳す）
  web: "Web から", // i18n-ignore（出すところで t() で訳す）
};

/** 元の投稿の URL（http(s) のもの。Bluesky の at:// は bsky.app の URL にする） */
export function proxyOf(tags: string[][]): { label: string; url?: string } | null {
  const t = tags.find((x) => x[0] === "proxy" && x[1]);
  if (!t) return null;
  const id = t[1].slice(0, 1000);
  const label = PROXY_LABEL[(t[2] ?? "").toLowerCase()] ?? "ほかの SNS から"; // i18n-ignore（出すところで t() で訳す）
  const at = /^at:\/\/([^/\s]{1,200})\/app\.bsky\.feed\.post\/([^/\s]{1,100})$/.exec(id);
  const url = at ? `https://bsky.app/profile/${at[1]}/post/${at[2]}` : isHttpUrl(id) ? id : undefined;
  return { label, url };
}

/** 描く過程の再生の印（noroshi-strokes）の付いた絵の URL。その投稿の画像（本文か imeta）にある https の URL だけ */
export function strokesUrlOf(tags: string[][], content: string): string | null {
  const url = tags.find((t) => t[0] === CUSTOM_TAGS.strokes && t[1])?.[1];
  if (!url || url.length > 600 || !isMediaUrl(url)) return null;
  const shown = content.includes(url) || tags.some((t) => t[0] === "imeta" && t.includes(`url ${url}`));
  return shown ? url : null;
}

/** 「描くところ」の札（遊び機能がオンのときだけ出す。印のある投稿の行にだけ置く） */
function DrawReplayChip({ id, url }: { id: string; url: string }) {
  const on = usePlay("drawReplay");
  if (!on) return null;
  return <Chip icon="play" label={t("描くところ")} a11y={t("描くところを見る（描いた順に再生）")} onPress={() => router.push({ pathname: "/draw-replay", params: { id, url } })} />;
}

/** 投稿に使ったアプリ（NIP-89 の client。他人が書いた名前なので、見えない文字を取って短くする） */
export function clientOf(tags: string[][]): string {
  const v = tags.find((t) => t[0] === "client" && t[1])?.[1];
  return v ? cleanName(v).trim().slice(0, 40) : "";
}

function Chip({ icon, label, a11y, onPress }: { icon: "edit" | "globe" | "play"; label: string; a11y: string; onPress?: () => void }) {
  return (
    <Pressable
      accessibilityRole={onPress ? "button" : "text"}
      accessibilityLabel={a11y}
      disabled={!onPress}
      onPress={onPress}
      hitSlop={6}
      className="flex-row items-center gap-[4px] self-start rounded-full bg-chip px-[9px] py-[3px]"
    >
      <Icon name={icon} size={12} tone="sub" />
      <Txt tone="sub" className="text-[11.5px] font-bold" numberOfLines={1}>
        {label}
      </Txt>
    </Pressable>
  );
}

/** 本文の下の札（編集済み・橋渡し・via） */
function Marks({ event, edited, focus }: { event: NDKEvent; edited: boolean; focus?: boolean }) {
  const proxy = useMemo(() => proxyOf(event.tags), [event.tags]);
  const client = focus ? clientOf(event.tags) : "";
  // お絵かきの「描くところ」：絵（PNG）の中の線のデータを、描いた順に再生する画面へ
  const drawing = useMemo(() => strokesUrlOf(event.tags, event.content), [event.tags, event.content]);
  if (!edited && !proxy && !client && !drawing) return null;
  return (
    <View className="flex-row flex-wrap items-center gap-[6px]">
      {edited ? (
        <Chip icon="edit" label={t("編集済み")} a11y={t("編集済み。押すと前の版を見る")} onPress={() => router.push(`/edits/${event.id}`)} />
      ) : null}
      {proxy ? (
        <Chip
          icon="globe"
          label={t(proxy.label)}
          a11y={proxy.url ? t("{from}橋渡しされた投稿。元の投稿を開く", { from: t(proxy.label) }) : t("{from}橋渡しされた投稿", { from: t(proxy.label) })}
          onPress={proxy.url ? () => openUrl(proxy.url!) : undefined}
        />
      ) : null}
      {drawing && event.id ? <DrawReplayChip id={event.id} url={drawing} /> : null}
      {client ? (
        <Txt tone="sub" className="text-[11.5px]" numberOfLines={1} accessibilityLabel={t("{client} から投稿", { client })}>
          via {client}
        </Txt>
      ) : null}
    </View>
  );
}

/** 投稿の本文（件名・書き直し・橋渡し・アプリの名前・知らない種類のカードを足したもの） */
export const NoteMain = memo(function NoteMain({ event, focus, ...rest }: ContentProps & { event: NDKEvent; focus?: boolean }) {
  const text = isTextKind(event.kind);
  // スレッドの主役は、開くたびに書き直しを聞き直す（一覧で前に聞いたあとに書き直されたかもしれない）
  const { view, edit } = useEditedView(text ? event : null, !!focus);
  const shown = view ?? event;
  const subject = event.kind === 1 ? subjectOf(shown.tags) : "";
  if (!text) return <KindCard event={event} compact={!focus} />;
  return (
    <>
      {subject ? (
        <Txt className="text-[16px] font-bold leading-[23px]" accessibilityRole="header" numberOfLines={3}>
          {subject}
        </Txt>
      ) : null}
      <NoteContent event={shown} {...rest} />
      <Marks event={event} edited={!!edit} focus={focus} />
    </>
  );
});
