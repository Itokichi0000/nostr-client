import { NDKKind, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useProfileValue } from "@nostr-dev-kit/react";
import { Image as ExpoImage } from "expo-image";
import { router } from "expo-router";
import { memo, useEffect, useMemo, useState } from "react";
import { Image, Pressable, View } from "react-native";

import {
  addressKind,
  contentWarning,
  firstLink,
  invoiceMsat,
  invoiceSats,
  parseContent,
  toBlocks,
  truncateBlocks,
  type Block,
  type InlineSegment,
} from "@/lib/content";
import { mediaFromTags, PICTURE_KIND, VIDEO_KINDS } from "@/lib/media";
import { isHttpUrl, openUrl } from "@/lib/openUrl";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { watchPreview, type LinkPreview } from "@/lib/ogp";
import { usePrefs } from "@/lib/prefs";
import { payInvoice } from "@/nostr/wallet";
import { useTheme } from "@/theme/ThemeProvider";
import { Button } from "../Button";
import { toast } from "../overlay/Toast";
import { displayName, formatNumber, relativeTime, shortLink } from "@/lib/format";
import { useNow } from "@/lib/clock";
import { useFetchEvent, useNote } from "@/nostr/eventCache";
import { Avatar } from "../Avatar";
import { Icon } from "../icons/Icon";
import { BodyText, Txt, type Tone } from "../Txt";
import { useRetro } from "../retro/bevel";
import { RetroSensitive } from "../retro/RetroSensitive";
import { Gallery } from "./Gallery";
import { VideoPlayer } from "./VideoPlayer";

type TextSize = "sm" | "md" | "lg";

function Mention({ pubkey, tone = "accent" }: { pubkey: string; tone?: Tone }) {
  const profile = useProfileValue(pubkey);
  return (
    <Txt inherit tone={tone} className={tone === "accent" ? "" : "underline"} onPress={() => router.push(`/user/${pubkey}`)}>
      @{displayName(profile, pubkey)}
    </Txt>
  );
}

/** 文の中のリンク・メンション・ハッシュタグ・カスタム絵文字。tone はリンクの色（オレンジの吹き出しの上では地の色にして下線を引く） */
export function Inline({ seg, tone = "accent" }: { seg: InlineSegment; tone?: Tone }) {
  const underline = tone === "accent" ? "" : "underline";
  switch (seg.type) {
    case "text":
      return seg.text;
    case "link":
      return (
        <Txt inherit tone={tone} className={underline} accessibilityRole="link" onPress={() => openUrl(seg.url)}>
          {shortLink(seg.url)}
        </Txt>
      );
    case "mention":
      return <Mention pubkey={seg.pubkey} tone={tone} />;
    case "hashtag":
      return (
        <Txt inherit tone={tone} className={underline} onPress={() => router.push(`/tag/${encodeURIComponent(seg.tag)}`)}>
          #{seg.tag}
        </Txt>
      );
    case "emoji":
      return (
        <Image
          source={{ uri: seg.url }}
          style={{ width: 22, height: 22 }}
          resizeMode="contain"
          accessibilityLabel={`:${seg.shortcode}:`}
        />
      );
  }
}

/** 埋め込まれた投稿（nostr:nevent / note）。中の引用はさらに埋め込まず、リンクにする */
export function QuoteCard({ id, depth, refId }: { id: string; depth: number; refId?: string }) {
  const note = useNote(id, refId);
  const now = useNow();
  if (depth >= 1) {
    // 引用の中の引用は、中身まで出さずに小さな入り口だけにする
    return (
      <Pressable
        accessibilityRole="link"
        accessibilityLabel="引用された投稿を開く"
        onPress={() => router.push(`/thread/${id}`)}
        className="flex-row items-center gap-[6px] self-start rounded-full bg-chip px-[12px] py-[6px]"
      >
        <Icon name="quote" size={13} tone="accent" />
        <Txt tone="accent" className="text-[12.5px] font-bold">
          引用された投稿を見る
        </Txt>
      </Pressable>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="引用された投稿を開く"
      onPress={() => router.push(`/thread/${id}`)}
      className="gap-[6px] rounded-[18px] border border-line bg-panel px-[14px] py-[12px]"
      style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1, boxShadow: "0 2px 10px rgba(60,30,90,0.06)" })}
    >
      {note ? (
        <>
          <QuoteAuthor pubkey={note.pubkey} createdAt={note.created_at} now={now} />
          <NoteContent event={note} depth={depth + 1} collapse />
        </>
      ) : (
        <View className="flex-row items-center gap-[6px]">
          <Icon name="quote" size={16} tone="sub" />
          <Txt tone="sub" className="text-[12px]">
            {note === null ? "引用元が見つかりません" : "引用を読み込み中…"}
          </Txt>
        </View>
      )}
    </Pressable>
  );
}

function QuoteAuthor({ pubkey, createdAt, now }: { pubkey: string; createdAt?: number; now: number }) {
  const profile = useProfileValue(pubkey);
  return (
    <View className="flex-row items-center gap-[6px]">
      <Avatar pubkey={pubkey} size={18} />
      <Txt tone="accent" className="shrink text-[13px]" numberOfLines={1}>
        {displayName(profile, pubkey)}
      </Txt>
      <Txt tone="sub" className="text-[11px]">
        · {relativeTime(createdAt, now)}
      </Txt>
    </View>
  );
}

/** 長文記事など（naddr）。記事（kind 30023）はアプリの中で読み、それ以外は njump.me で開く */
function AddressCard({ naddr }: { naddr: string }) {
  const event = useFetchEvent(naddr);
  const isArticle = addressKind(naddr) === NDKKind.Article;
  const title =
    event?.tagValue("title") || event?.tagValue("name") || (event === null ? "見つかりません" : "読み込み中…");
  const summary = event?.tagValue("summary");
  const image = event?.tagValue("image");
  return (
    <Pressable
      accessibilityRole="link"
      onPress={() =>
        isArticle
          ? router.push(`/article/${naddr}`)
          : openUrl(`https://njump.me/${naddr}`)
      }
      className="overflow-hidden rounded-[14px] border border-line"
    >
      {isHttpUrl(image) ? (
        <Image source={{ uri: image }} style={{ width: "100%", aspectRatio: 2 }} resizeMode="cover" />
      ) : null}
      <View className="flex-row items-center gap-[8px] px-[10px] py-[8px]">
        <Icon name="article" size={16} tone="accent" />
        <View className="flex-1 gap-[2px]">
          <Txt className="text-[14px]" numberOfLines={2}>
            {title}
          </Txt>
          {summary ? (
            <Txt tone="sub" className="text-[12px]" numberOfLines={2}>
              {summary}
            </Txt>
          ) : null}
          <Txt tone="sub" className="text-[11px]">
            {isArticle ? "記事 · タップで読む" : "njump.me で開く"}
          </Txt>
        </View>
        <Icon name={isArticle ? "chevron-right" : "external"} size={16} tone="sub" />
      </View>
    </Pressable>
  );
}

/** 本文の最初のリンクのプレビュー（ページのタイトル・説明・画像） */
function LinkPreviewCard({ url }: { url: string }) {
  const [preview, setPreview] = useState<LinkPreview | null | undefined>(undefined);
  // 画面に出てから少し待って取りに行き、同時に取る数も抑える（速いスクロールで何十ページも読みに行かないように）
  useEffect(() => watchPreview(url, setPreview), [url]);
  if (!preview) return null;
  let host = url;
  try {
    host = new URL(url).hostname.replace(/^www\./, "");
  } catch {
    // そのまま
  }
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${preview.title ?? host} を開く`}
      onPress={() => openUrl(url)}
      className="overflow-hidden rounded-[14px] border border-line bg-chip"
    >
      {preview.image ? (
        <ExpoImage source={preview.image} style={{ width: "100%", aspectRatio: 1.91 }} contentFit="cover" transition={0} />
      ) : null}
      <View className="gap-[2px] px-[10px] py-[8px]">
        <Txt tone="sub" className="text-[11px]" numberOfLines={1}>
          {preview.site ?? host}
        </Txt>
        <Txt className="text-[14px] leading-[20px]" numberOfLines={2}>
          {preview.title}
        </Txt>
        {preview.description ? (
          <Txt tone="sub" className="text-[12px] leading-[18px]" numberOfLines={2}>
            {preview.description}
          </Txt>
        ) : null}
      </View>
    </Pressable>
  );
}

/** 払っている・払った請求書。一覧の行が使い回されたり、スクロールで作り直されたりしても「払う」に戻さない */
const invoiceStates = new Map<string, "paying" | "paid">();

/** ライトニングの請求書（BOLT11）。金額を出し、つないだウォレットで払える */
function InvoiceCard({ pr }: { pr: string }) {
  const { colors } = useTheme();
  const sats = invoiceSats(pr);
  const [, rerender] = useState(0);
  const state = invoiceStates.get(pr) ?? "idle";
  const setState = (next: "idle" | "paying" | "paid") => {
    if (next === "idle") invoiceStates.delete(pr);
    else invoiceStates.set(pr, next);
    rerender((n) => n + 1);
  };
  const msat = invoiceMsat(pr);
  const pay = () => {
    // 金額の入っていない請求書は払わない（いくら払うかを相手が決められてしまう）
    if (!msat) return Alert.alert("この請求書は払えません", "金額が入っていない（または読めない）請求書です");
    const exact = msat % 1000 === 0 ? formatNumber(msat / 1000) : (msat / 1000).toLocaleString("ja-JP", { maximumFractionDigits: 3 });
    Alert.alert("この請求書を払いますか？", `${exact} sats`, [
      { text: "やめる", style: "cancel" },
      {
        text: "払う",
        onPress: () => {
          setState("paying");
          payInvoice(pr)
            .then(() => {
              setState("paid");
              feedback.zap();
              toast("支払いました");
            })
            .catch((e: unknown) => {
              setState("idle");
              feedback.error();
              toast(e instanceof Error ? e.message : String(e), "error");
            });
        },
      },
    ]);
  };
  return (
    <View className="flex-row items-center gap-[10px] rounded-[14px] bg-soft px-[12px] py-[12px]">
      <Icon name="zap-filled" size={24} tone="accent" />
      <View className="flex-1 gap-[2px]">
        <Txt tone="sub" className="text-[11px]">
          ライトニングの請求書
        </Txt>
        <Txt
          round
          tone="accent"
          className="text-[26px]"
          style={{ textShadowColor: colors.deep, textShadowOffset: { width: 2, height: 2 }, textShadowRadius: 0 }}
        >
          {sats !== undefined ? `${formatNumber(sats)} sats` : "金額指定なし"}
        </Txt>
      </View>
      <Button
        label={state === "paid" ? "支払い済み" : state === "paying" ? "…" : "払う"}
        variant="primary"
        disabled={state !== "idle"}
        onPress={pay}
      />
    </View>
  );
}

function BlockView({
  block,
  depth,
  numberOfLines,
  selectable,
  size,
}: {
  block: Block;
  depth: number;
  numberOfLines?: number;
  selectable?: boolean;
  size: TextSize;
}) {
  switch (block.type) {
    case "text":
      return (
        <BodyText size={size} numberOfLines={numberOfLines} selectable={selectable}>
          {block.segments.map((seg, j) => (
            <Inline key={j} seg={seg} />
          ))}
        </BodyText>
      );
    case "images":
      return <Gallery images={block.images} />;
    case "video":
      return <VideoPlayer url={block.url} />;
    case "note":
      return <QuoteCard id={block.id} refId={block.ref} depth={depth} />;
    case "address":
      return <AddressCard naddr={block.naddr} />;
    case "invoice":
      return <InvoiceCard pr={block.pr} />;
  }
}

type Props = {
  event: Pick<NDKEvent, "content" | "tags"> & { kind?: number };
  /** タイムラインでは長い投稿を折りたたむ */
  collapse?: boolean;
  /** 通知の一覧など、文を何行かだけ見せるとき（画像などのブロックは出さない） */
  numberOfLines?: number;
  /** 引用の入れ子の深さ */
  depth?: number;
  /** 文字を選んでコピーできるようにする（スレッドの主役の投稿だけ。一覧では長押しメニューと重なるため） */
  selectable?: boolean;
  /** 文字の大きさ（スレッドの主役は大きめ、引用・通知は小さめ） */
  size?: TextSize;
};

/** 投稿本文。文のかたまり・画像・動画・引用を順に並べる */
export const NoteContent = memo(function NoteContent({
  event,
  collapse,
  numberOfLines,
  depth = 0,
  selectable,
  size = depth > 0 ? "sm" : "md",
}: Props) {
  const [expanded, setExpanded] = useState(false);
  const linkPreviews = usePrefs((st) => st.linkPreviews);
  const warning = useMemo(() => contentWarning(event.tags), [event.tags]);
  const [revealed, setRevealed] = useState(false);
  const kind = event.kind;
  const all = useMemo(() => {
    const out = toBlocks(parseContent(event.content, event.tags));
    // 写真アプリの写真（kind 20）・短い動画（kind 21・22）は、写真・動画が本文ではなく imeta タグに入る。写真を先頭に出す
    if (kind !== PICTURE_KIND && (kind === undefined || !VIDEO_KINDS.includes(kind))) return out;
    const have = new Set(out.flatMap((b) => (b.type === "images" ? b.images.map((i) => i.url) : b.type === "video" ? [b.url] : [])));
    const tagged = mediaFromTags(event.tags);
    const images = tagged.images.filter((i) => !have.has(i.url)).map((i) => ({ type: "image" as const, url: i.url, meta: i.meta }));
    const videos = tagged.videos.filter((v) => !have.has(v.url)).map((v) => ({ type: "video" as const, url: v.url }));
    return [...(images.length > 0 ? [{ type: "images" as const, images }] : []), ...videos, ...out];
  }, [event.content, event.tags, kind]);
  const retro = useRetro();
  const { blocks, truncated } = useMemo(
    () => (collapse && !expanded ? truncateBlocks(all) : { blocks: all, truncated: false }),
    [all, collapse, expanded],
  );

  if (warning !== null && !revealed && retro) {
    return <RetroSensitive reason={warning} onReveal={() => setRevealed(true)} />;
  }
  if (warning !== null && !revealed) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`閲覧注意${warning ? `：${warning}` : ""}。タップで表示`}
        onPress={() => setRevealed(true)}
        className="flex-row items-center gap-[8px] rounded-[12px] bg-chip px-[12px] py-[10px]"
      >
        <Icon name="eye-off" size={16} tone="hot" />
        <Txt tone="hot" className="flex-1 text-[12px]" numberOfLines={2}>
          閲覧注意{warning ? `：${warning}` : ""}
        </Txt>
        <Txt tone="accent" className="text-[12px]">
          表示する
        </Txt>
      </Pressable>
    );
  }

  const shown = numberOfLines !== undefined ? blocks.filter((b) => b.type === "text") : blocks;
  // 画像や引用がない投稿だけ、最初のリンクのプレビューを出す（設定で止められる）
  const previewUrl =
    linkPreviews && numberOfLines === undefined && depth === 0 && blocks.every((b) => b.type === "text")
      ? firstLink(all)
      : undefined;

  return (
    <View className="gap-[8px]">
      {shown.map((block, i) => (
        <BlockView
          key={i}
          block={block}
          depth={depth}
          numberOfLines={numberOfLines}
          selectable={selectable}
          size={size}
        />
      ))}
      {previewUrl ? <LinkPreviewCard url={previewUrl} /> : null}
      {truncated && depth > 0 ? (
        // 引用の中では、カードを押すとスレッドが開くので、続きはそちらで読む
        <Txt tone="accent" className="text-[12px]">
          … 続きはタップして読む
        </Txt>
      ) : truncated ? (
        <Pressable
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => setExpanded(true)}
          className="flex-row items-center gap-[4px] self-start"
        >
          <Icon name="chevron-down" size={16} tone="accent" />
          <Txt tone="accent" className="text-[12px]">
            続きを読む
          </Txt>
        </Pressable>
      ) : null}
    </View>
  );
});
