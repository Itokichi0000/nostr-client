// 投稿を 1 枚の画像（カード）にして共有する（遊び機能 noteCard）。投稿の「⋯」→「共有・コピー」→「画像にして共有」から開く。
// カードは、名前・日付・本文と Noroshi の印（components/draw/shareCard.ts）。着せ替えによらず白い地。長い本文は切る。
// 出すのは、署名を確かめた本物の投稿だけ（useNote）。画像にするのは落書きと同じ道（Web は canvas、iPhone・Android は SVG の書き出し）。
// 出し方：Web は保存（ダウンロード）と、できるブラウザでは共有。iPhone は共有シート。どの端末でも画像のコピー
import { useProfileValue } from "@nostr-dev-kit/react";
import { useLocalSearchParams } from "expo-router";
import { useMemo, useRef, useState } from "react";
import { ScrollView, useWindowDimensions, View } from "react-native";
import Svg from "react-native-svg";

import { Button } from "@/components/Button";
import { exportDrawing } from "@/components/draw/exportDrawing";
import { CardLayer } from "@/components/draw/InkLayers";
import { EXPORT_PX } from "@/components/draw/ink";
import { layoutShareCard, shareCardFileName } from "@/components/draw/shareCard";
import { toast } from "@/components/overlay/Toast";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { t } from "@/i18n";
import { canCopyImage, copyImage } from "@/lib/clipboardImage";
import { parseContent } from "@/lib/content";
import { feedback } from "@/lib/feedback";
import { displayName, fullTime, readable } from "@/lib/format";
import { canSaveImage, canShareImage, saveImage, shareImage } from "@/lib/imageOut";
import { goBack } from "@/lib/nav";
import { isHex64 } from "@/lib/nip19Safe";
import { usePlay } from "@/lib/play/flags";
import type { PickedMedia } from "@/lib/upload";
import { useNote } from "@/nostr/eventCache";
import { pictureImages } from "@/nostr/mediaPosts";
import { personColor } from "@/theme/postLook";

/** カードに出す文：画像・動画の URL は外し、nostr: の参照は読める言葉にする（改行は残す） */
function cardText(content: string, tags: string[][], hasPictures: boolean): string {
  let body = content;
  let media = hasPictures;
  for (const seg of parseContent(content, tags)) {
    if (seg.type !== "image" && seg.type !== "video") continue;
    media = true;
    body = body.split(seg.url).join("");
  }
  const text = readable(body).trim();
  return text || (media ? t("（画像の投稿）") : "");
}

export default function NoteCardScreen() {
  const params = useLocalSearchParams<{ id?: string }>();
  const id = isHex64(params.id) ? params.id : undefined;
  const on = usePlay("noteCard");
  // 確かめた本物だけが返る（未取得は undefined、見つからなければ null）
  const note = useNote(on ? id : undefined);
  const profile = useProfileValue(note?.pubkey);
  const { width } = useWindowDimensions();
  const svgRef = useRef<Svg>(null);
  const [busy, setBusy] = useState<"save" | "share" | "copy" | null>(null);

  const card = useMemo(() => {
    if (!note) return null;
    return layoutShareCard({
      name: displayName(profile, note.pubkey),
      text: cardText(note.content, note.tags, pictureImages(note).length > 0),
      date: fullTime(note.created_at),
      tint: personColor(note.pubkey),
    });
  }, [note, profile]);

  // 書き出した絵は、カードが変わるまで使い回す（保存のあとに共有、など）
  const made = useRef<{ card: typeof card; media: PickedMedia } | null>(null);
  const render = async (): Promise<PickedMedia> => {
    if (!card) throw new Error(t("絵を書き出せませんでした"));
    if (made.current?.card === card) return made.current.media;
    const media = await exportDrawing(svgRef.current, { strokes: [], paper: null, sheet: card.sheet, long: EXPORT_PX, card: card.items });
    made.current = { card, media };
    return media;
  };
  const run = async (what: "save" | "share" | "copy") => {
    if (busy || !card || !id) return;
    setBusy(what);
    try {
      const media = await render();
      const name = shareCardFileName(id);
      if (what === "save") {
        await saveImage(media, name);
        toast(t("画像を保存しました"));
      } else if (what === "share") await shareImage(media, name);
      else {
        await copyImage(media.uri);
        toast(t("画像をコピーしました"));
      }
      feedback.tap();
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(null);
    }
  };

  const dispW = Math.min(width - 28, 460);
  const dispH = card ? Math.round((dispW * card.sheet.h) / card.sheet.w) : 0;
  const share = canShareImage();
  const copy = canCopyImage();

  return (
    <ScreenFrame>
      <Window title={t("画像にして共有")} onClose={goBack}>
        {!on ? (
          <EmptyState title={t("「画像にして共有」はオフになっています")} body={t("設定 →「遊び機能」でオンにすると、投稿を 1 枚の画像にできます")} />
        ) : !id || note === null ? (
          <EmptyState title={t("この投稿は見つかりませんでした")} />
        ) : !note || !card ? (
          <SkeletonRows count={2} />
        ) : (
          <ScrollView contentContainerStyle={{ padding: 14, gap: 14, alignItems: "center" }}>
            <View className="overflow-hidden rounded-[16px] border border-line" style={{ width: dispW, height: dispH }} accessibilityLabel={t("共有する画像の見本")} testID="note-card-preview">
              <Svg ref={svgRef} width={dispW} height={dispH} viewBox={`0 0 ${card.sheet.w} ${card.sheet.h}`}>
                <CardLayer items={card.items} />
              </Svg>
            </View>
            <View className="w-full flex-row flex-wrap justify-center gap-[8px]" style={{ maxWidth: 460 }}>
              {canSaveImage ? <Button variant="primary" icon="image" label={busy === "save" ? t("書き出しています…") : t("画像を保存")} disabled={!!busy} onPress={() => void run("save")} /> : null}
              {share ? <Button variant={canSaveImage ? "outline" : "primary"} icon="share" label={busy === "share" ? t("書き出しています…") : t("共有…")} disabled={!!busy} onPress={() => void run("share")} /> : null}
              {copy ? <Button icon="copy" label={busy === "copy" ? t("書き出しています…") : t("画像をコピー")} disabled={!!busy} onPress={() => void run("copy")} /> : null}
            </View>
            <Txt tone="sub" className="text-center text-[12.5px] leading-[18px]" style={{ maxWidth: 420 }}>
              {t("名前・日時・本文を 1 枚の画像にします。長い本文は途中までです。画像・動画は入りません")}
            </Txt>
          </ScrollView>
        )}
      </Window>
    </ScreenFrame>
  );
}
