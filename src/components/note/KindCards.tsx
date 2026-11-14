// 本文をそのまま読む種類でないイベントのカード（Amethyst・通知と投稿のまとまり）：
// - コードの断片（NIP-C0、kind 1337）：等幅の文字・言語の名前・コピー
// - ファイルの説明（NIP-94、kind 1063）：画像ならその画像、ほかはファイルの名前・種類・大きさ
// - Wiki（NIP-54、kind 30818）：題と頭の数行
// - そのほか知らない種類：alt タグ（NIP-31）の文、なければ「このアプリでは表示できない種類の投稿（kind N）」と、
//   その種類を扱えるアプリ（NIP-89）・njump.me で開く入り口
// NoteContent を読み込まない（NoteContent の引用のカードから使うため）
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import * as Clipboard from "expo-clipboard";
import { memo, useMemo } from "react";
import { Platform, Pressable, View } from "react-native";

import { Icon, type IconName } from "@/components/icons/Icon";
import { toast } from "@/components/overlay/Toast";
import { Txt } from "@/components/Txt";
import { feedback } from "@/lib/feedback";
import { cleanBlurhash } from "@/lib/content";
import { cleanName } from "@/lib/format";
import { isMediaUrl } from "@/lib/mediaUrl";
import { isHttpUrl, openUrl } from "@/lib/openUrl";
import { hostLabel } from "@/lib/urlParts";
import { handlerLink, njumpLink, useKindHandlers } from "@/nostr/kindHandlers";
import { BadgeAwardCard, BadgeDefCard } from "../badges/BadgeCards";
import { Gallery } from "./Gallery";
import { t } from "@/i18n";

export const CODE_KIND = 1337;
export const FILE_KIND = 1063;
export const WIKI_KIND = 30818;

/**
 * 本文をそのまま読める種類（NoteContent で出す）。ここにない種類は、下のカードで出す。
 * 新しく本文を読む種類の画面を足したら、ここにも足す（足さないと「表示できない種類」のカードになる）。
 * 記事・ハイライト・話題・予定のカードは RichKindCards.tsx（NoteContent が振り分ける）
 */
const TEXT_KINDS = new Set<number>([
  1, // 投稿
  1111, // コメント（NIP-22）
  1068, // 投票（NIP-88）
  20, // 写真（NIP-68）
  21, 22, 34235, 34236, // 動画（NIP-71）
  9802, // ハイライト（NIP-84）
  1311, // ライブ配信のチャット（NIP-53）
  9, 11, 42, // チャット・スレッド・公開チャンネル
  30023, 30024, // 長文の記事（NIP-23）
  1222, 1244, // 声の投稿（NIP-A0）
  31922, 31923, // イベントの予定（NIP-52。NoteContent が RichKindCards で予定のカードにする）
]);

/** 本文をそのまま読める種類か（kind がわからないものは、そのまま読む） */
export function isTextKind(kind: number | undefined): boolean {
  return kind === undefined || TEXT_KINDS.has(kind);
}

const MONO = Platform.select({ ios: "Menlo", default: "monospace" });

const tag = (e: NDKEvent, name: string) => e.tags.find((t) => t[0] === name && t[1])?.[1];
/** 他人が書いた短い文（見えない文字を取り、長さを切る） */
const short = (v: string | undefined, n: number) => (v ? cleanName(v).slice(0, n) : "");

function Head({ icon, label, sub }: { icon: IconName; label: string; sub?: string }) {
  return (
    <View className="flex-row items-center gap-[6px]">
      <Icon name={icon} size={15} tone="accent" />
      <Txt className="shrink text-[13px] font-bold" numberOfLines={1}>
        {label}
      </Txt>
      {sub ? (
        <View className="rounded-full bg-chip px-[8px] py-[1px]">
          <Txt tone="sub" className="text-[11px]" numberOfLines={1}>
            {sub}
          </Txt>
        </View>
      ) : null}
    </View>
  );
}

/** コードの断片（NIP-C0） */
function CodeCard({ event, compact }: { event: NDKEvent; compact?: boolean }) {
  const lang = short(tag(event, "l"), 24);
  const name = short(tag(event, "name"), 60);
  const desc = short(tag(event, "description"), 200);
  const code = event.content;
  const lines = code.split("\n").length;
  const max = compact ? 12 : 60;
  return (
    <View className="gap-[6px] rounded-[14px] border border-line bg-panel px-[12px] py-[10px]" accessibilityLabel={`${name ? t("コードの断片「{name}」", { name }) : t("コードの断片")}${lang ? t("、{lang}", { lang }) : ""}`}>
      <View className="flex-row items-center gap-[6px]">
        <View className="flex-1">
          <Head icon="list" label={name || t("コードの断片")} sub={lang || undefined} />
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("コードをコピー")}
          hitSlop={8}
          onPress={() => {
            feedback.tap();
            void Clipboard.setStringAsync(code).then(() => toast(t("コードをコピーしました")));
          }}
          className="flex-row items-center gap-[4px] rounded-full bg-chip px-[10px] py-[4px]"
        >
          <Icon name="copy" size={13} tone="sub" />
          <Txt tone="sub" className="text-[11.5px] font-bold">
            {t("コピー")}
          </Txt>
        </Pressable>
      </View>
      {desc ? (
        <Txt tone="sub" className="text-[12.5px]" numberOfLines={3}>
          {desc}
        </Txt>
      ) : null}
      <View className="rounded-[10px] bg-chip px-[10px] py-[8px]">
        <Txt className="text-[12.5px] leading-[18px]" style={{ fontFamily: MONO }} numberOfLines={max} selectable={!compact}>
          {code}
        </Txt>
      </View>
      {lines > max ? (
        <Txt tone="sub" className="text-[11.5px]">
          {t("ほか {n} 行（コピーすると全部）", { n: lines - max })}
        </Txt>
      ) : null}
    </View>
  );
}

function formatSize(n: number): string {
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}

/** ファイルの説明（NIP-94） */
function FileCard({ event }: { event: NDKEvent }) {
  const url = tag(event, "url");
  const mime = short(tag(event, "m"), 60);
  const size = Number(tag(event, "size"));
  const alt = short(tag(event, "alt") ?? tag(event, "summary"), 200);
  const desc = event.content.trim();
  const [w, h] = (tag(event, "dim") ?? "").split("x").map(Number);
  const isImage = mime.startsWith("image/") && isMediaUrl(url);
  const images = useMemo(
    () => (isImage && url ? [{ url, meta: { width: w > 0 ? w : undefined, height: h > 0 ? h : undefined, alt: alt || undefined, mime, blurhash: cleanBlurhash(tag(event, "blurhash")) } }] : []),
    [isImage, url, w, h, alt, mime, event],
  );
  const fileName = url ? decodeName(url) : "";
  return (
    <View className="gap-[6px]">
      {desc ? (
        <Txt className="text-[15px] leading-[23px]" numberOfLines={6}>
          {desc}
        </Txt>
      ) : null}
      {isImage ? (
        <Gallery images={images} />
      ) : (
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={t("ファイル {name} を開く", { name: fileName || mime || "" })}
          disabled={!isHttpUrl(url)}
          onPress={() => url && openUrl(url)}
          className="flex-row items-center gap-[10px] rounded-[14px] border border-line bg-panel px-[12px] py-[10px]"
        >
          <Icon name={mime.startsWith("image/") ? "image" : "link"} size={20} tone="accent" />
          <View className="flex-1 gap-[2px]">
            <Txt className="text-[14px]" numberOfLines={1}>
              {fileName || t("ファイル")}
            </Txt>
            <Txt tone="sub" className="text-[11.5px]" numberOfLines={1}>
              {[mime, Number.isFinite(size) && size > 0 ? formatSize(size) : ""].filter(Boolean).join(" · ") || t("ファイルの説明（NIP-94）")}
            </Txt>
          </View>
          {isHttpUrl(url) ? <Icon name="external" size={16} tone="sub" /> : null}
        </Pressable>
      )}
      {alt && !isImage ? (
        <Txt tone="sub" className="text-[12px]" numberOfLines={2}>
          {alt}
        </Txt>
      ) : null}
    </View>
  );
}

/** URL の最後の名前（読めなければ空） */
function decodeName(url: string): string {
  const last = url.split(/[?#]/)[0].split("/").filter(Boolean).at(-1) ?? "";
  try {
    return short(decodeURIComponent(last), 60);
  } catch {
    return short(last, 60);
  }
}

/** Wiki の本文の頭（見出し・強調の記号を落とした数行。題と同じ見出しは除く） */
function wikiLead(text: string, title: string): string {
  return text
    .slice(0, 1200)
    .split("\n")
    .map((l) => l.replace(/^[=#]{1,6}\s*/, "").replace(/\[\[([^[\]|]{0,80})(?:\|([^[\]]{0,80}))?\]\]/g, (_m, a: string, b?: string) => b || a).replace(/[*_`]{1,3}/g, ""))
    .filter((l) => l.trim() && l.trim() !== title)
    .slice(0, 4)
    .join("\n");
}

/** ほかのアプリで開く入り口（その種類を扱えるアプリ、なければ njump.me） */
function OpenElsewhere({ event }: { event: NDKEvent }) {
  const handlers = useKindHandlers(event.kind);
  const links = useMemo(
    () => (handlers ?? []).map((h) => ({ name: h.name, url: handlerLink(h, event) })).filter((l): l is { name: string; url: string } => !!l.url).slice(0, 2),
    [handlers, event],
  );
  const fallback = njumpLink(event);
  const items = links.length > 0 ? links : fallback ? [{ name: "njump.me", url: fallback }] : [];
  return (
    <View className="flex-row flex-wrap gap-[6px]">
      {items.map((l) => {
        // アプリの名前は他人が書いたもの（有名なアプリの名前で別のサイトへ誘える）。開く先のホスト名も出す
        const host = hostLabel(l.url);
        const where = host && host !== l.name ? t("（{text}）", { text: host }) : "";
        return (
          <Pressable
            key={l.url}
            accessibilityRole="link"
            accessibilityLabel={`${t("{name} で開く", { name: l.name })}${where}`}
            onPress={() => openUrl(l.url)}
            hitSlop={4}
            className="max-w-full flex-row items-center gap-[4px] rounded-full bg-soft px-[10px] py-[5px]"
          >
            <Icon name="external" size={13} tone="accent" />
            <Txt tone="accent" className="shrink text-[12px] font-bold" numberOfLines={1}>
              {t("{name} で開く", { name: l.name })}
              {where ? (
                <Txt tone="sub" inherit className="font-normal">
                  {where}
                </Txt>
              ) : null}
            </Txt>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Wiki（NIP-54） */
function WikiCard({ event, compact }: { event: NDKEvent; compact?: boolean }) {
  const title = short(tag(event, "title") ?? tag(event, "d"), 100) || t("（題名なし）");
  const lead = useMemo(() => wikiLead(event.content, title), [event.content, title]);
  return (
    <View className="gap-[6px] rounded-[14px] border border-line bg-panel px-[12px] py-[10px]">
      <Head icon="article" label="Wiki" />
      <Txt className="text-[16px] font-bold" numberOfLines={2}>
        {title}
      </Txt>
      {lead ? (
        <Txt tone="sub" className="text-[13px] leading-[19px]" numberOfLines={compact ? 3 : 6}>
          {lead}
        </Txt>
      ) : null}
      <OpenElsewhere event={event} />
    </View>
  );
}

/** 知らない種類：alt の文（NIP-31）と、ほかのアプリで開く入り口 */
function UnknownCard({ event }: { event: NDKEvent }) {
  const alt = short(tag(event, "alt"), 300);
  const title = short(tag(event, "title") ?? tag(event, "name"), 100);
  const image = tag(event, "image");
  return (
    <View className="gap-[6px] rounded-[14px] border border-line bg-chip px-[12px] py-[10px]" accessibilityLabel={alt || t("このアプリでは表示できない種類の投稿（kind {kind}）", { kind: event.kind ?? 0 })}>
      {title ? (
        <Txt className="text-[15px] font-bold" numberOfLines={2}>
          {title}
        </Txt>
      ) : null}
      {isMediaUrl(image) ? <Gallery images={[{ url: image }]} /> : null}
      <View className="flex-row items-start gap-[6px]">
        <Icon name="layers" size={15} tone="sub" />
        <Txt tone={alt ? "fg" : "sub"} className="flex-1 text-[13.5px] leading-[20px]" numberOfLines={6}>
          {alt || t("このアプリでは表示できない種類の投稿（kind {kind}）", { kind: event.kind ?? 0 })}
        </Txt>
      </View>
      <OpenElsewhere event={event} />
    </View>
  );
}

/** 本文をそのまま読まない種類のカード。compact は引用・一覧（コードを短くする） */
export const KindCard = memo(function KindCard({ event, compact }: { event: NDKEvent; compact?: boolean }) {
  if (event.kind === CODE_KIND) return <CodeCard event={event} compact={compact} />;
  if (event.kind === FILE_KIND) return <FileCard event={event} />;
  if (event.kind === WIKI_KIND) return <WikiCard event={event} compact={compact} />;
  // バッジ（NIP-58）：定義（kind 30009）と、証（kind 8）
  if (event.kind === 30009) return <BadgeDefCard event={event} />;
  if (event.kind === 8) return <BadgeAwardCard event={event} />;
  return <UnknownCard event={event} />;
});

/** naddr のカード（AddressCard）を、ここで出す種類か（記事・コミュニティ・ライブ・予定など、ほかで出すものは除く） */
const ADDRESS_ELSEWHERE = new Set<number>([30023, 30024, 34550, 30311, 31922, 31923]);
export function wantsKindCard(kind: number | undefined): boolean {
  return kind !== undefined && !ADDRESS_ELSEWHERE.has(kind) && !TEXT_KINDS.has(kind);
}
