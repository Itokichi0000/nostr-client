// DM の吹き出しまわりの操作：送れなかったメッセージのメニュー・ひとこと・探す・画像のコピーと共有・長押しのスタンプの並び
import * as Clipboard from "expo-clipboard";
import { Image } from "expo-image";
import { useMemo } from "react";
import { ScrollView, View } from "react-native";

import { Squish } from "@/components/motion";
import type { EmojiChoice } from "@/components/EmojiPicker";
import { toast } from "@/components/overlay/Toast";
import { openSheet } from "@/components/overlay/ActionSheet";
import { Txt } from "@/components/Txt";
import { readableRefs } from "@/lib/content";
import { feedback } from "@/lib/feedback";
import { usePrefs } from "@/lib/prefs";
import { discardDm, resendDm } from "@/nostr/dm/store";
import type { DmMessage } from "@/nostr/dm/types";
import { CHARACTER_STAMPS, MOJI_STAMPS, stampByShortcode, stampName } from "@/nostr/stamps";
import { copyImage } from "@/lib/clipboardImage";
import { shareFile } from "@/lib/share";
import { cachedDmMedia, loadDmMedia } from "@/lib/dmMedia";
import { t } from "@/i18n";

/** 届かなかったメッセージを押したとき：送り直す・コピー・消す */
export function openFailedMenu(m: DmMessage) {
  openSheet({
    title: t("送れなかったメッセージ"),
    header: m.error ? (
      <Txt tone="sub" className="px-[12px] pb-[6px] text-[12.5px] leading-[19px]">
        {m.error}
      </Txt>
    ) : undefined,
    items: [
      { label: t("もう一度送る"), icon: "send", tone: "accent", onPress: () => {
          feedback.send();
          void resendDm(m.peer, m.id).catch(() => feedback.error());
        } },
      { label: t("文をコピー"), icon: "copy", onPress: () => void Clipboard.setStringAsync(m.content).then(() => toast(t("コピーしました"))) },
      { label: t("消す"), icon: "trash", tone: "hot", onPress: () => discardDm(m.peer, m.id) },
    ],
  });
}

/** メッセージのひとこと（返信先・検索・転送に出す） */
export function previewText(m: DmMessage): string {
  const mime = m.file?.mime ?? m.local?.mime;
  if (mime) return mime.startsWith("video/") ? t("動画") : mime.startsWith("image/") ? t("写真") : t("ファイル");
  return readableRefs(m.content);
}

/** 文に言葉を含むメッセージ（新しい順。写真・動画は除く） */
export function searchMessages(messages: DmMessage[], query: string): DmMessage[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return messages.filter((m) => !m.file && !m.local && m.content.toLowerCase().includes(q)).reverse();
}

/**
 * メッセージの emoji タグから、その名前の画像の URL。名前は送った人が書いたものなので、自分の持ちものだけを引く
 * （「:constructor:」のような名前で引くと、URL の代わりに関数が返り、画像の部品に渡って会話を開くたびに落ちていた）
 */
export function ownEmojiUrl(emojis: Record<string, string> | undefined, code: string): string | undefined {
  if (!emojis || !Object.hasOwn(emojis, code)) return undefined;
  const url = emojis[code];
  return typeof url === "string" ? url : undefined;
}

/** スタンプだけのメッセージなら、その画像（同梱ののろしスタンプか、中の emoji タグ） */
export function stampOf(m: DmMessage): string | undefined {
  if (m.file || m.local) return undefined;
  const code = m.content.trim().match(/^:([a-zA-Z0-9_+-]+):$/)?.[1];
  if (!code) return undefined;
  return stampByShortcode(code)?.uri ?? ownEmojiUrl(m.emojis, code);
}

/** コピーできる画像（暗号化した写真・送っている途中の写真・スタンプ）があるか */
export function imageOf(m: DmMessage): boolean {
  const mime = m.file?.mime ?? m.local?.mime;
  if (mime) return mime.startsWith("image/");
  return !!stampOf(m);
}

/** 画像をコピーする。暗号化した写真は、この端末で復号したものを使う */
export async function copyMessageImage(m: DmMessage) {
  try {
    const uri = m.local?.uri ?? (m.file ? (cachedDmMedia(m.file) ?? (await loadDmMedia(m.file))) : stampOf(m));
    if (!uri) throw new Error(t("画像が見つかりません"));
    await copyImage(uri);
    toast(t("画像をコピーしました"));
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), "error");
  }
}

/** 写真・動画・ファイルを共有シートに渡す（iPhone：写真に保存・「ファイル」に保存・ほかのアプリで開く） */
export async function shareMessageMedia(m: DmMessage) {
  try {
    const uri = m.local?.uri ?? (m.file ? (cachedDmMedia(m.file) ?? (await loadDmMedia(m.file))) : null);
    if (!uri) throw new Error(t("ファイルが見つかりません"));
    shareFile(uri);
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), "error");
  }
}

/** 長押しのメニューに並べるスタンプ（最近使ったもの → のろしスタンプ → 文字スタンプ）。押すとリアクションとして付ける */
export function StampStrip({ onPick }: { onPick: (c: EmojiChoice) => void }) {
  const recents = usePrefs((p) => p.recentEmojis);
  const list = useMemo(() => {
    const seen = new Set<string>();
    const out: EmojiChoice[] = [];
    for (const r of recents) {
      const code = r.label.match(/^:([a-zA-Z0-9_+-]+):$/)?.[1];
      if (!code) continue;
      const stamp = stampByShortcode(code);
      const choice: EmojiChoice | null = stamp ? { label: r.label, stamp } : r.url ? { label: r.label, custom: { shortcode: code, url: r.url } } : null;
      if (choice && !seen.has(r.label)) {
        seen.add(r.label);
        out.push(choice);
      }
    }
    for (const s of [...CHARACTER_STAMPS, ...MOJI_STAMPS]) {
      const label = `:${s.shortcode}:`;
      if (!seen.has(label)) {
        seen.add(label);
        out.push({ label, stamp: s });
      }
    }
    return out.slice(0, 24);
  }, [recents]);
  return (
    <ScrollView scrollsToTop={false} horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 0 }} contentContainerStyle={{ gap: 6, paddingHorizontal: 6 }}>
      {list.map((c) => (
        // 押すと少しふくらみ、離すとばねで戻る（付けるものを選んでいる手ごたえ）
        <Squish
          key={c.label}
          accessibilityRole="button"
          accessibilityLabel={t("{name} を付ける", { name: c.stamp ? stampName(c.stamp) : c.label })}
          onPress={() => onPick(c)}
          to={TAPBACK_GROW}
        >
          <View className="h-[52px] w-[52px] items-center justify-center rounded-[14px] bg-chip">
            <Image source={c.stamp?.uri ?? c.custom?.url} style={{ width: 42, height: 42 }} contentFit="contain" transition={0} />
          </View>
        </Squish>
      ))}
    </ScrollView>
  );
}

/** メッセージを押したまま選ぶ、すぐのリアクション（ふつうのメッセージアプリと同じ並び） */
export const QUICK_REACTIONS = ["❤️", "👍", "😂", "😮", "😢", "🙏"];

/** すぐのリアクション・スタンプを押したときにふくらむ大きさ（iMessage のタップバックのように、選ぶものは沈まずにふくらむ） */
export const TAPBACK_GROW = 1.12;
