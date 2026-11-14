import { NDKKind, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useProfileValue } from "@nostr-dev-kit/react";
import { Image as ExpoImage } from "expo-image";
import { router } from "expo-router";
import { memo, useEffect, useMemo, useState, type ReactNode } from "react";
import { Image, Pressable, View } from "react-native";

import {
  addressKind,
  contentWarning,
  firstLink,
  invoiceMsat,
  invoiceSats,
  truncateBlocks,
  type Block,
  type InlineSegment,
} from "@/lib/content";
import { isHttpUrl, openUrl } from "@/lib/openUrl";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { watchPreview, type LinkPreview } from "@/lib/ogp";
import { usePrefs } from "@/lib/prefs";
import { hostLabel } from "@/lib/urlParts";
import { hasWallet, payInvoice } from "@/nostr/wallet";
// ウォレット（NWC）をつないでいないときは、ウォレットのアプリで払う（Amethyst・お金）
import { openPayElsewhere } from "@/components/zap/payElsewhere";
import { useTheme } from "@/theme/ThemeProvider";
import { withAlpha } from "@/theme/themes";
import { Button } from "../Button";
import { Enter } from "../Enter";
import { toast } from "../overlay/Toast";
import { displayName, formatNumber, shortLink } from "@/lib/format";
import { useMinuteNow } from "@/lib/clock";
import { useFetchEvent, useNote } from "@/nostr/eventCache";
import { Avatar } from "../Avatar";
import { Icon } from "../icons/Icon";
import { BodyText, Txt, type Tone } from "../Txt";
import { Gallery } from "./Gallery";
import { LikeTarget } from "./likeTarget";
import { VideoPlayer } from "./VideoPlayer";
import { CalendarCard, LiveCard } from "./AddressableCards";
import { IMAGE_FADE_MS } from "@/lib/imageFade";
import { blocksOf, truncatedOf } from "@/lib/parseCache";
import { hasRuby } from "@/lib/ruby";
import { verticalMode } from "@/lib/verse";
import { RubySize, RubyText } from "./Ruby";
import { Tanzaku, VerticalBody } from "./Vertical";
import { useEditedView, type EditedView } from "@/nostr/edits";
import { isTextKind, KindCard, wantsKindCard } from "./KindCards";
import { KindMedia } from "../media/KindMedia";
import { isPictureKind, isVideoKind, withoutKindMedia } from "@/nostr/mediaPosts";
import { isCardKind, KindContent, type RenderBody } from "./RichKindCards";
// 細かい動き：「もっと見る」・閲覧注意を開いた状態を投稿ごとに覚える／たたむときは投稿の頭へ戻る
import { isExpanded, isRevealed, rememberExpanded, rememberRevealed } from "@/lib/noteMemory";
import { useRevealTop } from "./listScroll";
import { RelativeTime } from "./TimeStamp";
// 細かい動き：請求書の期限（あと何分・期限切れ）・コピー・QR コード
import { expiryLabel, invoiceExpiresAt } from "@/lib/invoiceExpiry";
import { copyInvoice } from "@/components/zap/ZapInvoices";
import { openSheet } from "../overlay/ActionSheet";
import { QrCode } from "../QrCode";
import { BadgeAddressCard } from "../badges/BadgeCards";
import { t } from "@/i18n";

type TextSize = "sm" | "md" | "big" | "lg";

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
      // ルビ（｜漢字《かんじ》・漢字《かんじ》）があれば、親文字の上に小さなかなを載せる
      return hasRuby(seg.text) ? <RubyText text={seg.text} tone={tone} /> : seg.text;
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
export function QuoteCard({ id, depth, refId, onLongPress }: { id: string; depth: number; refId?: string; onLongPress?: () => void }) {
  const note = useNote(id, refId);
  // 書き直し（kind 1010）があれば、いちばん新しい版の中身で出す（nostr/edits.ts）
  const edited = useEditedView(note).view;
  // 「引用を読み込み中…」のあとに届いた中身は、ふわっと入れ替える。はじめから手元にあったもの（スクロールで戻ってきた行など）は動かさない
  const [waited] = useState(() => note === undefined);
  if (depth >= 1) {
    // 引用の中の引用は、中身まで出さずに小さな入り口だけにする
    return (
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={t("引用された投稿を開く")}
        onPress={() => router.push(`/thread/${id}`)}
        className="flex-row items-center gap-[6px] self-start rounded-full bg-chip px-[12px] py-[6px]"
      >
        <Icon name="quote" size={13} tone="accent" />
        <Txt tone="accent" className="text-[12.5px] font-bold">
          {t("引用された投稿を見る")}
        </Txt>
      </Pressable>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("引用された投稿を開く")}
      onPress={() => router.push(`/thread/${id}`)}
      onLongPress={onLongPress}
      delayLongPress={350}
      className="gap-[6px] rounded-[18px] border border-line bg-panel px-[14px] py-[12px]"
      style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1, boxShadow: "0 2px 10px rgba(60,30,90,0.06)" })}
    >
      {note ? (
        waited ? (
          <Enter playKey={note.id} kind="fade" style={QUOTE_BODY}>
            <QuoteBody note={note} edited={edited} depth={depth} />
          </Enter>
        ) : (
          <QuoteBody note={note} edited={edited} depth={depth} />
        )
      ) : (
        <View className="flex-row items-center gap-[6px]">
          <Icon name="quote" size={16} tone="sub" />
          <Txt tone="sub" className="text-[12px]">
            {note === null ? t("引用元が見つかりません") : t("引用を読み込み中…")}
          </Txt>
        </View>
      )}
    </Pressable>
  );
}

/** 引用のカードの中身の並び（カードの gap-[6px] と同じ） */
const QUOTE_BODY = { gap: 6 } as const;

function QuoteBody({ note, edited, depth }: { note: NDKEvent; edited: EditedView | null; depth: number }) {
  return (
    <>
      <QuoteAuthor pubkey={note.pubkey} createdAt={note.created_at} />
      {/* 本文をそのまま読む種類でないもの（コード・ファイル・Wiki・知らない種類）はカードで（KindCards.tsx） */}
      {/* 引用の中の写真をダブルタップしても、外の投稿にいいねしない */}
      <LikeTarget.Provider value={null}>
        {isTextKind(note.kind) ? <NoteContent event={edited ?? note} depth={depth + 1} collapse /> : <KindCard event={note} compact />}
      </LikeTarget.Provider>
    </>
  );
}

function QuoteAuthor({ pubkey, createdAt }: { pubkey: string; createdAt?: number }) {
  const profile = useProfileValue(pubkey);
  return (
    <View className="flex-row items-center gap-[6px]">
      <Avatar pubkey={pubkey} size={18} />
      <Txt tone="accent" className="shrink text-[13px]" numberOfLines={1}>
        {displayName(profile, pubkey)}
      </Txt>
      {/* 1 分ごとに描き直すのは時刻の文字だけ（引用のカードごと描き直さない） */}
      <RelativeTime at={createdAt} prefix="· " className="text-[11px]" />
    </View>
  );
}

/** naddr の種類ごとに、アプリの中で開く画面（ないものは njump.me） */
function inAppRoute(kind: number | undefined, naddr: string): string | null {
  if (kind === NDKKind.Article) return `/article/${naddr}`;
  if (kind === 34550) return `/community/${naddr}`;
  // 絵文字パック（NIP-30 kind 30030）
  if (kind === 30030) return `/emoji-pack/${naddr}`;
  // バッジ（NIP-58 kind 30009）
  if (kind === 30009) return `/badge/${naddr}`;
  return null;
}

/** 長文記事など（naddr）。記事・コミュニティはアプリの中で開き、ライブ配信・イベントの予定はカードで出す。それ以外は njump.me で開く */
export function AddressCard({ naddr, onLongPress }: { naddr: string; onLongPress?: () => void }) {
  const kind = addressKind(naddr);
  // バッジ（NIP-58 kind 30009）は絵・名前・作った人のカード。押すとバッジの画面
  if (kind === 30009) return <BadgeAddressCard naddr={naddr} onLongPress={onLongPress} />;
  return <FetchedAddressCard naddr={naddr} kind={kind} onLongPress={onLongPress} />;
}

function FetchedAddressCard({ naddr, kind, onLongPress }: { naddr: string; kind: number | undefined; onLongPress?: () => void }) {
  const event = useFetchEvent(naddr);
  if (event && kind === 30311) return <LiveCard event={event} />;
  if (event && (kind === 31922 || kind === 31923)) return <CalendarCard event={event} />;
  // Wiki・知らない種類（alt の文と、ほかのアプリで開く入り口。KindCards.tsx）
  if (event && wantsKindCard(kind)) return <KindCard event={event} compact />;
  return <PlainAddressCard naddr={naddr} event={event} onLongPress={onLongPress} />;
}

function PlainAddressCard({ naddr, event, onLongPress }: { naddr: string; event: NDKEvent | null | undefined; onLongPress?: () => void }) {
  const kind = addressKind(naddr);
  const route = inAppRoute(kind, naddr);
  const isArticle = kind === NDKKind.Article;
  const title =
    event?.tagValue("title") || event?.tagValue("name") || (event === null ? t("見つかりません") : event ? (isArticle ? t("記事") : t("（題名なし）")) : t("読み込み中…"));
  const summary = event?.tagValue("summary");
  const image = event?.tagValue("image");
  return (
    <Pressable
      accessibilityRole="link"
      onPress={() => (route ? router.push(route) : openUrl(`https://njump.me/${naddr}`))}
      onLongPress={onLongPress}
      delayLongPress={350}
      className="overflow-hidden rounded-[14px] border border-line bg-panel"
    >
      {isHttpUrl(image) ? (
        // 読み終わったら、ほかの投稿の写真と同じ長さでふわっと出す（expo-image の transition）
        <ExpoImage source={{ uri: image }} style={{ width: "100%", aspectRatio: 2 }} contentFit="cover" transition={IMAGE_FADE_MS} />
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
            {isArticle ? t("記事 · タップで読む") : route ? t("タップで開く") : t("njump.me で開く")}
          </Txt>
        </View>
        <Icon name={route ? "chevron-right" : "external"} size={16} tone="sub" />
      </View>
    </Pressable>
  );
}

/** 本文の最初のリンクのプレビュー（ページのタイトル・説明・画像） */
export function LinkPreviewCard({ url }: { url: string }) {
  const [state, setState] = useState<{ preview: LinkPreview | null | undefined; late: boolean }>({ preview: undefined, late: false });
  // 画面に出てから少し待って取りに行き、同時に取る数も抑える（速いスクロールで何十ページも読みに行かないように）。
  // 取りに行って待ったもの（手元に覚えていなかったもの）だけ、あとから本文の下にふわっと出す（覚えていたものはすぐ出して動かさない）
  useEffect(() => {
    const asked = Date.now();
    return watchPreview(url, (preview) => setState({ preview, late: Date.now() - asked > PREVIEW_LATE_MS }));
  }, [url]);
  const { preview, late } = state;
  if (!preview) return null;
  const host = hostLabel(url) || url;
  const card = (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={t("{name} を開く", { name: preview.title ?? host })}
      onPress={() => openUrl(url)}
      className="overflow-hidden rounded-[14px] border border-line bg-chip"
    >
      {preview.image ? (
        <ExpoImage source={preview.image} style={{ width: "100%", aspectRatio: 1.91 }} contentFit="cover" transition={IMAGE_FADE_MS} />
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
  return late ? (
    <Enter playKey={url} kind="fade">
      {card}
    </Enter>
  ) : (
    card
  );
}

/** これより待ってから届いたリンクのプレビューは、取りに行ったもの（覚えていたものは、すぐ届く） */
const PREVIEW_LATE_MS = 60;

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
    if (!msat) return Alert.alert(t("この請求書は払えません"), t("金額が入っていない（または読めない）請求書です"));
    const exact = msat % 1000 === 0 ? formatNumber(msat / 1000) : (msat / 1000).toLocaleString("ja-JP", { maximumFractionDigits: 3 });
    Alert.alert(t("この請求書を払いますか？"), `${exact} sats`, [
      { text: t("やめる"), style: "cancel" },
      {
        text: t("払う"),
        onPress: () => {
          setState("paying");
          payInvoice(pr)
            .then(() => {
              setState("paid");
              feedback.zap(Math.round(msat / 1000));
              toast(t("支払いました"));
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
  // つないだウォレットがなければ、ウォレットのアプリ・コピー・QR コードで払う
  const payOrElsewhere = () => void hasWallet().then((ok) => (ok ? pay() : openPayElsewhere(pr, msat)));
  // 期限（あと何分・期限切れ）。切れた請求書は払えない
  const now = useMinuteNow();
  const expiresAt = invoiceExpiresAt(pr);
  const expiry = expiresAt !== undefined ? expiryLabel(expiresAt, now) : null;
  const expired = !!expiry?.expired && state !== "paid";
  const showQr = () => {
    feedback.tap();
    openSheet({
      title: sats !== undefined ? t("{sats} sats の請求書", { sats: formatNumber(sats) }) : t("ライトニングの請求書"),
      header: (
        <View className="items-center gap-[6px] pb-[6px]">
          <QrCode value={`lightning:${pr.toLowerCase()}`} size={196} />
          <Txt tone="sub" className="text-center text-[12px] leading-[18px]">
            {t("ほかの端末のウォレットで読み取って払えます")}{expiry ? t("（{text}）", { text: expiry.text }) : ""}
          </Txt>
        </View>
      ),
      items: [{ label: t("請求書をコピー"), icon: "copy", onPress: () => void copyInvoice(pr) }],
    });
  };
  return (
    <View className="gap-[8px] rounded-[14px] bg-soft px-[12px] py-[12px]">
      <View className="flex-row items-center gap-[10px]">
        <Icon name="zap-filled" size={24} tone="accent" />
        <View className="flex-1 gap-[2px]">
          <Txt tone="sub" className="text-[11px]">
            {t("ライトニングの請求書")}
          </Txt>
          <Txt
            round
            tone="accent"
            className="text-[26px]"
            style={{ textShadowColor: colors.deep, textShadowOffset: { width: 2, height: 2 }, textShadowRadius: 0, opacity: expired ? 0.5 : 1 }}
          >
            {sats !== undefined ? `${formatNumber(sats)} sats` : t("金額指定なし")}
          </Txt>
        </View>
        <Button
          label={state === "paid" ? t("支払い済み") : state === "paying" ? "…" : expired ? t("期限切れ") : t("払う")}
          variant="primary"
          disabled={state !== "idle" || expired}
          onPress={payOrElsewhere}
        />
      </View>
      <View className="flex-row flex-wrap items-center gap-[8px]">
        {expiry && state !== "paid" ? (
          <View className="flex-row items-center gap-[4px]">
            <Icon name="clock" size={13} tone={expired ? "hot" : "sub"} />
            {/* i18n-ignore（あと はライブラリの日本語の文を外すため） */}
            <Txt tone={expired ? "hot" : "sub"} className="text-[12px] font-bold" accessibilityLabel={expired ? t("この請求書は期限切れです") : t("支払いの期限まで{time}", { time: expiry.text.replace("あと", "") })}>
              {expiry.text}
            </Txt>
          </View>
        ) : null}
        <View className="ml-auto flex-row gap-[6px]">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("請求書をコピー")}
            hitSlop={6}
            onPress={() => void copyInvoice(pr)}
            className="h-[30px] flex-row items-center gap-[4px] rounded-full bg-panel px-[10px]"
            style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
          >
            <Icon name="copy" size={14} tone="fg" />
            <Txt className="text-[12px] font-bold">{t("コピー")}</Txt>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("請求書の QR コードを出す")}
            hitSlop={6}
            onPress={showQr}
            className="h-[30px] flex-row items-center gap-[4px] rounded-full bg-panel px-[10px]"
            style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
          >
            <Icon name="qr" size={14} tone="fg" />
            <Txt className="text-[12px] font-bold">QR</Txt>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

/** 本文の文字の大きさ（ルビの親文字をまわりにそろえる。Txt.tsx の BODY_SIZE と同じ値） */
const RUBY_SIZE: Record<TextSize, number> = { sm: 14, md: 15.5, big: 16.5, lg: 18 };

function BlockView({
  block,
  depth,
  numberOfLines,
  selectable,
  size,
  onVideoTimecode,
}: {
  block: Block;
  depth: number;
  numberOfLines?: number;
  selectable?: boolean;
  size: TextSize;
  onVideoTimecode?: (seconds: number, url: string) => void;
}) {
  switch (block.type) {
    case "text":
      return (
        <RubySize.Provider value={RUBY_SIZE[size]}>
          <BodyText size={size} numberOfLines={numberOfLines} selectable={selectable}>
            {block.segments.map((seg, j) => (
              <Inline key={j} seg={seg} />
            ))}
          </BodyText>
        </RubySize.Provider>
      );
    case "images":
      return <Gallery images={block.images} />;
    case "video":
      return <VideoPlayer url={block.url} onTimecode={onVideoTimecode ? (seconds) => onVideoTimecode(seconds, block.url) : undefined} />;
    case "note":
      return <QuoteCard id={block.id} refId={block.ref} depth={depth} />;
    case "address":
      return <AddressCard naddr={block.naddr} />;
    case "invoice":
      return <InvoiceCard pr={block.pr} />;
  }
}

/** 閲覧注意のボタンに出す中身の大きさ（「120 文字・画像 2 枚」など） */
function cwSummary(blocks: Block[]): string {
  let chars = 0;
  let media = 0;
  for (const b of blocks) {
    if (b.type === "text") for (const seg of b.segments) chars += seg.type === "text" ? seg.text.length : 0;
    else if (b.type === "images") media += b.images.length;
    else if (b.type === "video") media += 1;
  }
  return [chars > 0 ? t("{n} 文字", { n: chars }) : null, media > 0 ? t("画像・動画 {n}", { n: media }) : null].filter(Boolean).join(t("・")) || t("中身");
}

type Props = {
  /** kind は写真・動画の投稿（NIP-68・NIP-71）を見分けるため（わからなければ本文だけ） */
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
  /** 長い投稿の下をぼかす色（地の色。吹き出しの中など、地が panel でないとき） */
  fade?: string;
  /** グループで動画の再生位置を引用してコメントする */
  onVideoTimecode?: (seconds: number, url: string) => void;
};

/** 投稿本文。文のかたまり・画像・動画・引用を順に並べる */
const PlainNoteContent = memo(function NoteContent({
  event,
  collapse,
  numberOfLines,
  depth = 0,
  selectable,
  size = depth > 0 ? "sm" : "md",
  fade,
  onVideoTimecode,
}: Props) {
  const { colors } = useTheme();
  // 開いた状態は投稿の id ごとに覚える（一覧の行が使い回されて画面の外へ出ても、戻ってきたときに閉じない）
  const noteId = (event as { id?: string }).id;
  const [expanded, setExpandedState] = useState(() => isExpanded(noteId));
  const setExpanded = (on: boolean) => {
    rememberExpanded(noteId, on);
    setExpandedState(on);
  };
  const revealTop = useRevealTop();
  const linkPreviews = usePrefs((st) => st.linkPreviews);
  const warning = useMemo(() => contentWarning(event.tags), [event.tags]);
  const [revealed, setRevealedState] = useState(() => isRevealed(noteId));
  // 閲覧注意を押して開いた・「もっと見る」で続きを開いたときだけ、出てきた中身をふわっと出す（Enter の fade）。
  // 開いたままスクロールで戻ってきた行（覚えていた開いた状態）は動かさない。from：続きを開いたときの、それまで出ていたかたまりの数
  const [opened, setOpened] = useState({ n: 0, active: false, cw: false, from: 0 });
  const setRevealed = (on: boolean) => {
    rememberRevealed(noteId, on);
    setRevealedState(on);
    setOpened((o) => (on ? { n: o.n + 1, active: true, cw: true, from: 0 } : { ...o, active: false }));
  };
  const kind = event.kind;
  // 写真・動画の投稿は、写真・動画を本文の上のカードに出す（本文に同じ URL があれば、そちらは出さない）
  const kindMedia = isPictureKind(kind) || isVideoKind(kind);
  // 解析した本文は投稿の id ごとに覚えておく（一覧の行が使い回されるたびに解析し直さない。lib/parseCache.ts）。覚えたかたまりは書き換えない
  const all = useMemo(() => (kindMedia ? withoutKindMedia(blocksOf(event), { kind, tags: event.tags }) : blocksOf(event)), [event, kind, kindMedia]);
  const { blocks, truncated } = useMemo(
    // 写真・動画の投稿は本文の上のカードと重ならないよう、カードに出した分を除いたものから切る（覚えたものは使わない）
    () => (collapse && !expanded ? (kindMedia ? truncateBlocks(all) : truncatedOf(event)) : { blocks: all, truncated: false }),
    [all, collapse, expanded, event, kindMedia],
  );

  // 閲覧注意（Misskey の CW と同じ形）：注意書きと「もっと見る（N 文字・画像）」。開いたあとは「隠す」
  const cwHead =
    warning !== null ? (
      <View className="gap-[6px]">
        <View className="flex-row items-center gap-[6px]">
          <Icon name="eye-off" size={15} tone="hot" />
          <Txt className="flex-1 text-[14px] leading-[21px]" numberOfLines={3}>
            {warning || t("閲覧注意")}
          </Txt>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={revealed ? t("閲覧注意の中身を隠す") : warning ? t("閲覧注意：{warning}。タップで表示", { warning }) : t("閲覧注意。タップで表示")}
          onPress={() => setRevealed(!revealed)}
          className="self-start rounded-[8px] bg-chip px-[12px] py-[5px]"
        >
          <Txt className="text-[12px] font-bold">{revealed ? t("隠す") : t("もっと見る（{summary}）", { summary: cwSummary(all) })}</Txt>
        </Pressable>
      </View>
    ) : null;
  if (cwHead && !revealed) return cwHead;

  // 川柳・俳句（短冊）と縦書き：一覧・スレッドの本文だけ（引用の中・通知の数行は、ふつうの横書き）
  const vertical = numberOfLines === undefined && depth === 0 ? verticalMode(event.tags) : null;
  if (vertical) {
    const texts = all.filter((b) => b.type === "text");
    const rest = all.filter((b) => b.type !== "text");
    return (
      <View className="gap-[8px]">
        {cwHead}
        {vertical === "verse" ? <Tanzaku blocks={texts} text={event.content} size={size === "lg" ? "lg" : "md"} /> : <VerticalBody blocks={texts} size={size} collapse={collapse} />}
        {rest.map((block, i) => (
          <BlockView key={i} block={block} depth={depth} selectable={selectable} size={size} onVideoTimecode={onVideoTimecode} />
        ))}
      </View>
    );
  }

  const shown = numberOfLines !== undefined ? blocks.filter((b) => b.type === "text") : blocks;
  // 画像や引用がない投稿だけ、最初のリンクのプレビューを出す（設定で止められる）
  const previewUrl =
    linkPreviews && !kindMedia && numberOfLines === undefined && depth === 0 && blocks.every((b) => b.type === "text")
      ? firstLink(all)
      : undefined;

  const pieces: ReactNode[] = [
    kindMedia && numberOfLines === undefined ? <KindMedia key="media" event={{ kind, tags: event.tags }} /> : null,
    ...shown.map((block, i) => (
      <BlockView
        key={`b${i}`}
        block={block}
        depth={depth}
        numberOfLines={numberOfLines}
        selectable={selectable}
        size={size}
        onVideoTimecode={onVideoTimecode}
      />
    )),
    previewUrl ? <LinkPreviewCard key="preview" url={previewUrl} /> : null,
    truncated && depth > 0 ? (
        // 引用の中では、カードを押すとスレッドが開くので、続きはそちらで読む
        <Txt key="more" tone="accent" className="text-[12px]">
          {t("… 続きはタップして読む")}
        </Txt>
      ) : truncated ? (
        // Misskey と同じ：文の下の方をうすくぼかし、幅いっぱいの「もっと見る」
        <View key="more">
          <View
            pointerEvents="none"
            className="absolute left-0 right-0"
            style={{ top: -44, height: 40, experimental_backgroundImage: `linear-gradient(to bottom, ${withAlpha(fade ?? colors.panel, 0)}, ${fade ?? colors.panel})` }}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("続きを読む")}
            hitSlop={4}
            onPress={() => {
              setOpened((o) => ({ n: o.n + 1, active: true, cw: false, from: blocks.length }));
              setExpanded(true);
            }}
            style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
            className="h-[32px] items-center justify-center rounded-[8px] bg-chip"
          >
            <Txt className="text-[12.5px] font-bold">{t("もっと見る")}</Txt>
          </Pressable>
        </View>
      ) : collapse && expanded && depth === 0 ? (
        <Pressable
          key="more"
          accessibilityRole="button"
          accessibilityLabel={t("たたむ")}
          hitSlop={4}
          onPress={() => {
            setOpened((o) => ({ ...o, active: false }));
            // 長い投稿の下のほうで押したときは、先に投稿の頭まで一覧を戻してから縮める（縮んだぶん下の投稿へ飛ばない）
            if (noteId && revealTop) {
              revealTop(noteId);
              requestAnimationFrame(() => setExpanded(false));
            } else setExpanded(false);
          }}
          className="h-[32px] items-center justify-center rounded-[8px] bg-chip"
        >
          <Txt className="text-[12.5px] font-bold">{t("閉じる")}</Txt>
        </Pressable>
      ) : null,
  ];
  // 開いて出てきたところ（閲覧注意は中身の全部、「もっと見る」はそれまでの続き）から下を、ふわっと出す
  const split = opened.active && (opened.cw ? !!cwHead : expanded) ? (opened.cw ? 0 : 1 + opened.from) : pieces.length;
  return (
    <View className="gap-[8px]">
      {cwHead}
      {pieces.slice(0, split)}
      {split < pieces.length ? (
        <Enter playKey={`open${opened.n}`} kind="fade" style={OPENED_BODY}>
          {pieces.slice(split)}
        </Enter>
      ) : null}
    </View>
  );
});

/** 開いて出てきた中身の並び（本文の gap-[8px] と同じ） */
const OPENED_BODY = { gap: 8 } as const;

// Amethyst・記事と予定：長い記事・ハイライト・話題・イベントの予定（kind 30023・9802・11・31922 / 31923）は、それぞれのカードで出す（KindCards.tsx）
const renderPlain: RenderBody = (body, opts) => <PlainNoteContent event={body} size="sm" {...opts} />;
export const NoteContent = memo(function NoteContent(props: Props) {
  const ev = props.event as Partial<NDKEvent>;
  if (!isCardKind(ev)) return <PlainNoteContent {...props} />;
  return <KindContent event={props.event as NDKEvent} numberOfLines={props.numberOfLines} depth={props.depth} renderBody={(body, opts) => (body === props.event ? <PlainNoteContent {...props} {...opts} /> : renderPlain(body, opts))} />;
});
