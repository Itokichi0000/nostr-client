// 投稿・リアクション・DM で見かけたカスタム絵文字（emoji タグ）を、自分の一覧（kind 10030）に 1 つずつ足す。
// 絵文字に元のパック（emoji タグの 4 つ目）が書いてあれば、そのパックも開ける
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { Image } from "expo-image";
import { router } from "expo-router";
import { Pressable, ScrollView, View } from "react-native";

import { feedback } from "@/lib/feedback";
import { isMediaUrl } from "@/lib/mediaUrl";
import { addEmojiToMyList, emojisFromTags, packNaddr, parseCoord, SHORTCODE, usePackStore, type PackEmoji } from "@/nostr/emojiPacks";
import { ndk } from "@/nostr/ndk";
import { stampByShortcode } from "@/nostr/stamps";
import { useStatsStore } from "@/nostr/stats";
import { Icon } from "../icons/Icon";
import { closeSheet, openSheet, type SheetItem } from "../overlay/ActionSheet";
import { toast } from "../overlay/Toast";
import { Txt } from "../Txt";
import { t } from "@/i18n";

/** 同じ名前・同じ絵は 1 つ。のろしスタンプ（アプリに入っているもの）は除く */
function uniq(list: PackEmoji[]): PackEmoji[] {
  const seen = new Set<string>();
  return list.filter((e) => {
    const key = `${e.shortcode} ${e.url}`;
    if (seen.has(key) || stampByShortcode(e.shortcode) || !SHORTCODE.test(e.shortcode) || !isMediaUrl(e.url)) return false;
    seen.add(key);
    return true;
  });
}

/** 投稿の本文の絵文字と、その投稿に付いたリアクションの絵文字 */
export function emojisOfNote(event: NDKEvent): PackEmoji[] {
  const body = emojisFromTags(event.tags);
  const urls = useStatsStore.getState().byId[event.id]?.emojiUrls ?? {};
  const reacted: PackEmoji[] = [];
  for (const [label, url] of Object.entries(urls)) {
    const code = label.match(/^:([A-Za-z0-9_-]{1,64}):$/)?.[1];
    if (code) reacted.push({ shortcode: code, url });
  }
  return uniq([...body, ...reacted]).slice(0, 40);
}

async function add(e: PackEmoji) {
  if (!ndk.signer) {
    feedback.error();
    toast(t("署名方式でログインすると、絵文字を自分の一覧に足せます"), "error");
    return;
  }
  feedback.pop();
  try {
    const r = await addEmojiToMyList(e);
    toast(r.already ? t(":{code}: はもう入っています", { code: r.shortcode }) : r.shortcode === e.shortcode ? t(":{code}: を自分のスタンプに足しました", { code: r.shortcode }) : t(":{code}: という名前で足しました（同じ名前があったため）", { code: r.shortcode }));
  } catch (err) {
    feedback.error();
    toast(err instanceof Error ? err.message : String(err), "error");
  }
}

function Tile({ e }: { e: PackEmoji }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t(":{code}: を自分のスタンプに足す", { code: e.shortcode })}
      onPress={() => closeSheet(() => void add(e))}
      className="w-[84px] items-center gap-[4px] rounded-[16px] border border-line bg-panel px-[6px] py-[10px]"
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <Image source={e.url} style={{ width: 44, height: 44 }} contentFit="contain" transition={0} />
      <Txt tone="sub" className="text-[10.5px]" numberOfLines={1}>
        :{e.shortcode}:
      </Txt>
      <View className="flex-row items-center gap-[2px]">
        <Icon name="plus" size={12} tone="accent" weight={2.4} />
        <Txt tone="accent" className="text-[11px] font-bold">
          {t("足す")}
        </Txt>
      </View>
    </Pressable>
  );
}

/** 絵文字を選んで、自分のスタンプに足すメニュー */
export function openAddEmojiSheet(emojis: PackEmoji[]) {
  const list = uniq(emojis);
  if (list.length === 0) {
    toast(t("足せる絵文字がありません"));
    return;
  }
  // 元のパックがわかるものは、そのパックを開く入り口も出す（3 つまで）
  const sets = [...new Set(list.map((e) => e.set).filter((s): s is string => !!s && !!parseCoord(s)))].slice(0, 3);
  const items: SheetItem[] = sets.map((coord) => {
    const p = parseCoord(coord);
    const title = usePackStore.getState().packs[coord]?.title;
    return {
      label: title ? t("パック「{title}」を見る", { title }) : t("元の絵文字パックを見る"),
      icon: "layers" as const,
      onPress: () => p && router.push(`/emoji-pack/${packNaddr(p)}`),
    };
  });
  openSheet({
    title: t("絵文字を自分のスタンプに足す"),
    header: (
      <View className="gap-[8px] pb-[6px]">
        <Txt tone="sub" className="px-[14px] text-[12px] leading-[18px]">
          {t("押した絵文字を、自分の絵文字の一覧（kind 10030）に足します。リアクションや DM で使えます")}
        </Txt>
        <ScrollView horizontal scrollsToTop={false} showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 0 }} contentContainerStyle={{ gap: 8, paddingHorizontal: 14 }}>
          {list.map((e) => (
            <Tile key={`${e.shortcode} ${e.url}`} e={e} />
          ))}
        </ScrollView>
      </View>
    ),
    items,
  });
}

/** メニューの 1 行（絵文字がなければ null） */
export function emojiAddItem(emojis: PackEmoji[]): SheetItem | null {
  const list = uniq(emojis);
  if (list.length === 0) return null;
  return { label: list.length === 1 ? t(":{code}: を自分のスタンプに足す", { code: list[0].shortcode }) : t("絵文字を自分のスタンプに足す（{n}）", { n: list.length }), icon: "smile", onPress: () => openAddEmojiSheet(list) };
}
