// 絵しりとり（遊び機能 drawShiritori。初期オフ）：落書きの返信（CLAUDE.md 10-94 章）をつないだスレッドを、1 本の絵の列として読む。
// 並べ方はリレー小説と同じ（いちばん長く続く 1 本。lib/play/replyChain.ts）。絵のない投稿は文だけ出す。
// 描き足すのは「落書きで続ける」（本筋のいちばん最後の投稿に、落書きで返信。投稿画面の落書きの入り口）
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { Image } from "expo-image";
import { router, useLocalSearchParams } from "expo-router";
import { Pressable, ScrollView, View } from "react-native";

import { Button } from "@/components/Button";
import { Loading } from "@/components/Cursor";
import { Icon } from "@/components/icons/Icon";
import { LiveOff, PersonLine } from "@/components/live/LiveParts";
import { useReplyChain } from "@/components/live/useReplyChain";
import { doodleReply, explainReadonly } from "@/components/note/noteMenu";
import { EmptyState } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { BodyText, Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { t } from "@/i18n";
import { imageMetaFromTags, readableRefs } from "@/lib/content";
import { isMediaUrl } from "@/lib/mediaUrl";
import { goBack } from "@/lib/nav";
import { usePlay } from "@/lib/play/flags";
import { useCanSign } from "@/nostr/account";
import { useTheme } from "@/theme/ThemeProvider";

const IMAGE_EXT = /\.(png|jpe?g|gif|webp)$/i;
/** 1 枚の絵の幅の上限 */
const MAX_W = 420;

/** 投稿の絵（imeta の最初の 1 枚。なければ本文の画像の URL）と、URL を除いた文 */
function drawingOf(event: NDKEvent): { url: string | null; ratio: number; text: string } {
  const meta = imageMetaFromTags(event.tags);
  const words = event.content.split(/\s+/).slice(0, 200);
  let url: string | null = null;
  let ratio = 1;
  for (const [u, m] of meta) {
    if (!isMediaUrl(u)) continue;
    url = u;
    if (m.width && m.height) ratio = Math.min(3, Math.max(1 / 3, m.width / m.height));
    break;
  }
  if (!url) url = words.find((w) => w.length < 2000 && IMAGE_EXT.test(w) && isMediaUrl(w)) ?? null;
  const text = readableRefs(words.filter((w) => w !== url && !meta.has(w)).join(" ")).trim();
  return { url, ratio, text };
}

function Step({ event, n }: { event: NDKEvent; n: number }) {
  const { colors } = useTheme();
  const d = drawingOf(event);
  return (
    <View testID="shiritori-step" className="gap-[8px]">
      <View className="flex-row items-center gap-[8px]">
        <View className="h-[24px] min-w-[24px] items-center justify-center rounded-full bg-accent px-[6px]">
          <Txt tone="panel" className="text-[12px] font-bold" round maxFontSizeMultiplier={1.2}>
            {n + 1}
          </Txt>
        </View>
        <View style={{ flexShrink: 1 }}>
          <PersonLine pubkey={event.pubkey} size={18} />
        </View>
      </View>
      <Pressable accessibilityRole="link" accessibilityHint={t("この投稿を開く")} onPress={() => router.push(`/thread/${event.id}`)} className="gap-[6px]">
        {d.url ? (
          <Image
            testID="shiritori-image"
            source={{ uri: d.url }}
            accessibilityLabel={t("{n} 番目の絵", { n: n + 1 })}
            contentFit="contain"
            style={{ width: "100%", maxWidth: MAX_W, aspectRatio: d.ratio, alignSelf: "center", borderRadius: 14, backgroundColor: colors.chip }}
          />
        ) : null}
        {d.text ? <BodyText>{d.text}</BodyText> : null}
      </Pressable>
    </View>
  );
}

export default function ShiritoriScreen() {
  const on = usePlay("drawShiritori");
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <ScreenFrame>
      <Window title={t("絵しりとり")} onClose={goBack}>
        {on ? <Shiritori param={id} /> : <LiveOff title={t("絵しりとり")} />}
      </Window>
    </ScreenFrame>
  );
}

function Shiritori({ param }: { param: string | undefined }) {
  const canSign = useCanSign();
  const { main, branches, ready, missing } = useReplyChain(param);
  if (missing) return <EmptyState title={t("投稿が見つかりませんでした")} />;
  if (main.length === 0) return <Loading />;
  const last = main[main.length - 1];
  const drawings = main.filter((e) => drawingOf(e).url).length;
  return (
    <ScrollView contentContainerStyle={{ padding: 18, gap: 18, maxWidth: 560, width: "100%", alignSelf: "center", paddingBottom: 48 }}>
      <Txt tone="sub" className="text-[12px]">
        {t("いちばん長く続く 1 本を、はじめから順に並べています（絵 {n} 枚）", { n: drawings })}
      </Txt>
      {main.map((e, i) => (
        <View key={e.id} className="gap-[18px]">
          {i > 0 ? (
            <View accessibilityElementsHidden importantForAccessibility="no" className="items-center">
              <Icon name="chevron-down" size={18} tone="sub" />
            </View>
          ) : null}
          <Step event={e} n={i} />
        </View>
      ))}
      {!ready ? <Loading /> : null}
      <Button icon="pencil" label={t("落書きで続ける")} variant="primary" onPress={canSign ? () => doodleReply(last) : explainReadonly} />
      {branches.length > 0 ? (
        <View className="gap-[8px]">
          <Txt className="text-[15px] font-bold" round>
            {t("ほかの続き")}
          </Txt>
          {branches.map((b) => (
            <Pressable
              key={b.event.id}
              accessibilityRole="link"
              onPress={() => router.push(`/shiritori/${b.event.id}`)}
              className="flex-row items-center gap-[8px] rounded-[14px] border border-line bg-panel px-[12px] py-[10px]"
            >
              <Txt tone="sub" className="text-[11.5px]">
                {t("{n} 枚目から分かれた", { n: b.from + 1 })}
              </Txt>
              <View style={{ flexShrink: 1 }}>
                <PersonLine pubkey={b.event.pubkey} size={16} />
              </View>
            </Pressable>
          ))}
        </View>
      ) : null}
    </ScrollView>
  );
}
