// 長い記事（NIP-23）の本文を Markdown として描く。記事を読む画面と、書く画面の見本で同じものを使う。
// ハイライト（NIP-84）された段落には薄い印と数を付ける。iPhone・Android は段落の長押しでハイライトのメニュー、
// Web は文を選ぶとハイライトのボタン（記事を読む画面の useWebSelection）
import { NDKKind, nip19 } from "@nostr-dev-kit/ndk";
import { router } from "expo-router";
import { memo, useMemo } from "react";
import { Platform, Pressable, ScrollView, View } from "react-native";

import { DashedLine } from "@/components/DashedLine";
import { Icon } from "@/components/icons/Icon";
import { Gallery } from "@/components/note/Gallery";
import { Inline } from "@/components/note/NoteContent";
import { BodyText, Txt } from "@/components/Txt";
import { parseContent } from "@/lib/content";
import { isMediaUrl } from "@/lib/mediaUrl";
import { openUrl } from "@/lib/openUrl";
import { blockPlainText, parseInline, parseMarkdown, type MdBlock } from "@/lib/markdown";
import { useTheme } from "@/theme/ThemeProvider";
import { t } from "@/i18n";

type Tags = string[][];

/** nostr: の参照や URL を開く（記事の中のリンク用） */
export function openRef(url: string) {
  const bare = url.replace(/^nostr:/i, "");
  if (/^(npub1|nprofile1|note1|nevent1|naddr1)/i.test(bare)) {
    try {
      const d = nip19.decode(bare);
      if (d.type === "npub") return router.push(`/user/${d.data}`);
      if (d.type === "nprofile") return router.push(`/user/${d.data.pubkey}`);
      if (d.type === "note") return router.push(`/thread/${d.data}`);
      if (d.type === "nevent") return router.push(`/thread/${d.data.id}`);
      if (d.type === "naddr" && d.data.kind === NDKKind.Article) return router.push(`/article/${bare}`);
      return openUrl(`https://njump.me/${bare}`);
    } catch {
      return;
    }
  }
  openUrl(url);
}

/** 文中の Markdown（リンク・太字・斜体・取り消し線・コード）と、Nostr の参照・URL・ハッシュタグ・絵文字をまとめて並べる */
function RichText({ text, tags }: { text: string; tags: Tags }) {
  const { colors } = useTheme();
  return (
    <>
      {parseInline(text).map((part, i) => {
        switch (part.type) {
          case "link":
            return (
              <Txt key={i} inherit tone="accent" accessibilityRole="link" onPress={() => openRef(part.url)}>
                {part.text}
              </Txt>
            );
          case "bold":
            return (
              <Txt key={i} inherit tone="accent" className="font-bold">
                {part.text}
              </Txt>
            );
          case "italic":
            return (
              <Txt key={i} inherit style={{ fontStyle: "italic" }}>
                {part.text}
              </Txt>
            );
          case "strike":
            return (
              <Txt key={i} inherit tone="sub" style={{ textDecorationLine: "line-through" }}>
                {part.text}
              </Txt>
            );
          case "code":
            return (
              <Txt key={i} inherit style={{ backgroundColor: colors.chip }}>
                {` ${part.text} `}
              </Txt>
            );
          case "text":
            return parseContent(part.text, tags).map((seg, j) => {
              const key = `${i}-${j}`;
              switch (seg.type) {
                case "text":
                case "link":
                case "mention":
                case "hashtag":
                case "emoji":
                  return <Inline key={key} seg={seg} />;
                case "image":
                case "video":
                  return <Inline key={key} seg={{ type: "link", url: seg.url }} />;
                case "note":
                case "address":
                  return (
                    <Txt key={key} inherit tone="accent" onPress={() => openRef(seg.raw)}>
                      {seg.type === "note" ? t("[投稿]") : t("[記事]")}
                    </Txt>
                  );
                case "invoice":
                  return `${seg.pr.slice(0, 16)}…`;
              }
            });
        }
      })}
    </>
  );
}

const BULLETS = ["■", "●", "○", "・"]; // i18n-ignore（箇条書きの印）

/** ハイライトされた段落の印（左の線と、件数の札） */
export type HighlightMark = { count: number; mine: boolean };

function Marked({ mark, onPress, children }: { mark?: HighlightMark; onPress?: () => void; children: React.ReactNode }) {
  if (!mark) return <>{children}</>;
  return (
    <View className="overflow-hidden rounded-[10px] bg-soft py-[4px] pl-[12px] pr-[6px]" accessibilityLabel={t("ハイライト {n} 件の段落", { n: mark.count })}>
      <View className="absolute bottom-0 left-0 top-0 w-[3px] rounded-l-[10px] bg-accent" />
      {children}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("この段落のハイライト {n} 件を見る", { n: mark.count })}
        onPress={onPress}
        hitSlop={8}
        className="mt-[4px] flex-row items-center gap-[4px] self-start rounded-full bg-panel px-[8px] py-[2px]"
      >
        <Icon name="pencil" size={11} tone="accent" />
        <Txt tone="accent" className="text-[11px] font-bold">
          {t("ハイライト {n}", { n: mark.count })}
          {mark.mine ? t("（あなたも）") : ""}
        </Txt>
      </Pressable>
    </View>
  );
}

function BlockView({ block, tags, selectable }: { block: MdBlock; tags: Tags; selectable: boolean }) {
  const { colors } = useTheme();
  switch (block.type) {
    case "heading": {
      const size =
        block.level === 1
          ? "text-[22px] leading-[30px]"
          : block.level === 2
            ? "text-[19px] leading-[27px]"
            : "text-[16px] leading-[24px]";
      return (
        <View className="gap-[4px] pt-[10px]">
          <Txt tone="accent" accessibilityRole="header" className={`${size} font-bold`} selectable={selectable}>
            <RichText text={block.text} tags={tags} />
          </Txt>
          {block.level <= 2 ? <DashedLine /> : null}
        </View>
      );
    }
    case "para":
      return (
        <BodyText selectable={selectable}>
          <RichText text={block.text} tags={tags} />
        </BodyText>
      );
    case "quote":
      return (
        <View className="border-l-[3px] border-line pl-[10px]">
          <BodyText selectable={selectable} tone="sub">
            <RichText text={block.text} tags={tags} />
          </BodyText>
        </View>
      );
    case "list":
      return (
        <View className="gap-[4px]">
          {block.items.map((item, i) => (
            <View key={i} className="flex-row gap-[8px]" style={{ marginLeft: item.level * 18 }}>
              {item.checked !== undefined ? (
                <View
                  accessibilityLabel={item.checked ? t("済み") : t("まだ")}
                  className={`mt-[4px] h-[16px] w-[16px] items-center justify-center rounded-[4px] border-[1.5px] ${item.checked ? "border-accent bg-accent" : "border-line"}`}
                >
                  {item.checked ? <Icon name="check" size={11} tone="panel" weight={3} /> : null}
                </View>
              ) : (
                <Txt tone="accent" className="text-[14px] leading-[24px]">
                  {/* i18n-ignore（箇条書きの印） */}
                  {block.ordered ? `${item.num ?? i + 1}.` : BULLETS[item.level] ?? "・"}
                </Txt>
              )}
              <BodyText selectable={selectable} className="flex-1" style={item.checked ? { textDecorationLine: "line-through" } : undefined}>
                <RichText text={item.text} tags={tags} />
              </BodyText>
            </View>
          ))}
        </View>
      );
    case "table":
      return (
        <ScrollView scrollsToTop={false} horizontal className="rounded-[12px] border border-line" accessibilityLabel={t("表（{n} 行）", { n: block.rows.length })}>
          <View>
            {[block.head, ...block.rows].map((row, r) => (
              <View key={r} className={`flex-row ${r === 0 ? "bg-chip" : r % 2 === 0 ? "bg-page" : ""}`} style={r > 0 ? { borderTopWidth: 1, borderTopColor: colors.line } : undefined}>
                {block.head.map((_, c) => (
                  <View key={c} className="min-w-[90px] max-w-[260px] px-[10px] py-[7px]" style={c > 0 ? { borderLeftWidth: 1, borderLeftColor: colors.line } : undefined}>
                    <Txt selectable={selectable} className={`text-[13.5px] leading-[20px] ${r === 0 ? "font-bold" : ""}`} style={{ textAlign: block.align[c] ?? "left" }}>
                      <RichText text={row[c] ?? ""} tags={tags} />
                    </Txt>
                  </View>
                ))}
              </View>
            ))}
          </View>
        </ScrollView>
      );
    case "code":
      return (
        <ScrollView scrollsToTop={false} horizontal className="rounded-[12px]" style={{ backgroundColor: colors.chip }}>
          <Txt selectable className="p-[10px] text-[12px] leading-[18px]" style={{ fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace" }}>
            {block.text}
          </Txt>
        </ScrollView>
      );
    case "image":
      return isMediaUrl(block.url) ? (
        <Gallery images={[{ url: block.url, meta: block.alt ? { alt: block.alt } : undefined }]} />
      ) : (
        <Txt tone="accent" onPress={() => openUrl(block.url)}>
          {block.alt || t("画像")}
        </Txt>
      );
    case "hr":
      return <DashedLine />;
  }
}

/** 段落を長押しできる形（iPhone・Android でハイライトのメニューを出す） */
const longPressable = (b: MdBlock) => b.type === "para" || b.type === "quote" || b.type === "list";

type Props = {
  content: string;
  tags: Tags;
  /** 段落ごとの、ハイライトの印（段落の番号 → 印） */
  marks?: Map<number, HighlightMark>;
  /** 印の札を押した（その段落のハイライトを見る） */
  onShowMarks?: (block: number) => void;
  /** iPhone・Android：段落を長押しした（段落の画面に出る文を渡す） */
  onLongPressBlock?: (plain: string) => void;
  /** Web 版：選んだ文を探すときの目印（記事を読む画面だけ "article-body"） */
  nativeID?: string;
};

/** 記事の本文。Web 版は文を選べる。iPhone・Android は、onLongPressBlock があれば段落の長押しでメニューを出す（そのときは文を選ばない） */
export const ArticleBody = memo(function ArticleBody({ content, tags, marks, onShowMarks, onLongPressBlock, nativeID }: Props) {
  const blocks = useMemo(() => parseMarkdown(content), [content]);
  const native = Platform.OS !== "web";
  return (
    <View className="gap-[14px]" nativeID={nativeID}>
      {blocks.map((b, i) => {
        const pressable = native && !!onLongPressBlock && longPressable(b);
        const body = <BlockView block={b} tags={tags} selectable={!pressable} />;
        const marked = (
          <Marked mark={marks?.get(i)} onPress={onShowMarks ? () => onShowMarks(i) : undefined}>
            {body}
          </Marked>
        );
        if (!pressable) return <View key={i}>{marked}</View>;
        return (
          <Pressable key={i} delayLongPress={380} onLongPress={() => onLongPressBlock?.(blockPlainText(b))} accessibilityHint={t("長押しで、この段落をハイライト")}>
            {marked}
          </Pressable>
        );
      })}
    </View>
  );
});

/** 段落ごとの、画面に出る文（ハイライトと照らし合わせる） */
export function blockTexts(content: string): string[] {
  return parseMarkdown(content).map(blockPlainText);
}
