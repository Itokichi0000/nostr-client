// 投稿画面の道具の段に足す、描く系の遊び機能（落書きのボタンのとなり）：
// - ドット絵（遊び機能 pixelArt）：マス目のエディタを開き、できた PNG を添付に足す
// - 写真をかざる（遊び機能 photoFrame）：写真に枠とステッカーを重ねて、1 枚の画像にして添付に足す。
//   もう添付した写真（この画面で選んだもの）があれば、それをかざって入れ替えることもできる
// オフの機能のボタンは出さない。投稿画面（app/compose.tsx）は、この部品を道具の段と設定の札の段に 1 つずつ置く：
// 道具の段に入りきる幅（下の rowFits）なら道具の段に丸いボタンで、入らない幅（375 の iPhone など）なら、
// 横にすべらせる設定の札の段に札で出す（送るボタンが画面の外にはみ出さないように）。出さないほうは何も描かない
import { useRef, useState, type ComponentType } from "react";
import { Platform, useWindowDimensions } from "react-native";

import { FramePad } from "@/components/draw/frame/FramePad";
import { PixelPad } from "@/components/draw/pixel/PixelPad";
import type { IconName } from "@/components/icons/Icon";
import { openSheet } from "@/components/overlay/ActionSheet";
import { toast } from "@/components/overlay/Toast";
import { t } from "@/i18n";
import { usePlay } from "@/lib/play/flags";
import { pickMedia, type PickedMedia } from "@/lib/upload";
import type { Attachments } from "./Attachments";

type ToolProps = { icon: IconName; label: string; text: string; active: boolean; onPress: () => void };

/** 道具の段（落書きまでの 3 つ・文字数の輪・送るボタン）に、n 個の丸いボタン（38＋あいだ 8）を足しても入る幅か。390 の幅で 1 つまで */
const rowFits = (width: number, n: number) => width >= 344 + 46 * n;

/** かざれる写真か（動く GIF・動画は、1 枚の絵にすると止まってしまうので外す） */
const decoratable = (mime: string) => mime.startsWith("image/") && mime !== "image/gif";

export function DrawPlayTools({ att, owner, Tool, place }: { att: Attachments; owner?: string | null; Tool: ComponentType<ToolProps>; place: "row" | "chips" }) {
  const pixelOn = usePlay("pixelArt");
  const frameOn = usePlay("photoFrame");
  const { width } = useWindowDimensions();
  const fits = rowFits(width, (pixelOn ? 1 : 0) + (frameOn ? 1 : 0));
  const mine = place === "row" ? fits : !fits;
  const [pixel, setPixel] = useState(false);
  const [photo, setPhoto] = useState<PickedMedia | null>(null);
  // もう添付した写真をかざるとき、できた絵と入れ替える添付
  const replacing = useRef<string | null>(null);

  const pickNew = async () => {
    try {
      const picked = await pickMedia();
      const first = picked.find((m) => decoratable(m.mime));
      if (!first) {
        // 動画・GIF だけを選んだときは、そのまま添付する
        if (picked.length > 0) att.add(picked);
        return;
      }
      // いっしょに選んだほかの写真・動画は、そのまま添付する
      const rest = picked.filter((m) => m !== first);
      if (rest.length > 0) att.add(rest);
      replacing.current = null;
      // iPhone：写真を選ぶ画面が閉じ終わってから開く（閉じる途中に重ねると出ない）
      setTimeout(() => setPhoto(first), Platform.OS === "ios" ? 450 : 0);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
    }
  };
  const decorate = () => {
    const attached = att.items.flatMap((a, i) => (a.picked && a.status !== "failed" && decoratable(a.mime) ? [{ a, n: i + 1 }] : []));
    if (attached.length === 0) return void pickNew();
    openSheet({
      title: t("写真をかざる"),
      items: [
        { label: t("新しい写真を選ぶ"), icon: "image-plus", onPress: () => void pickNew() },
        ...attached.map(({ a, n }) => ({
          label: t("添付 {n} をかざる", { n }),
          icon: "image" as const,
          hint: t("できた絵と入れ替えます"),
          onPress: () => {
            replacing.current = a.key;
            setPhoto(a.picked ?? null);
          },
        })),
      ],
    });
  };

  if (!mine) return null;
  return (
    <>
      {pixelOn ? <Tool icon="grid" label={t("ドット絵")} text={t("ドット絵")} active={place === "row" && pixel} onPress={() => setPixel(true)} /> : null}
      {frameOn ? <Tool icon="layers" label={t("写真をかざる")} text={t("写真をかざる")} active={place === "row" && !!photo} onPress={decorate} /> : null}
      {/* ドット絵：描き終えたら PNG にして添付に足す（置き場所に上げるのは添付の道筋） */}
      {pixelOn ? (
        <PixelPad
          visible={pixel}
          owner={owner}
          onClose={() => setPixel(false)}
          onDone={(m) => {
            setPixel(false);
            att.add([m]);
          }}
        />
      ) : null}
      {frameOn ? (
        <FramePad
          photo={photo}
          onClose={() => setPhoto(null)}
          onDone={(m) => {
            setPhoto(null);
            // もう添付した写真をかざったときは、もとの写真を外して入れ替える
            if (replacing.current) att.remove(replacing.current);
            replacing.current = null;
            att.add([m]);
          }}
        />
      ) : null}
    </>
  );
}
