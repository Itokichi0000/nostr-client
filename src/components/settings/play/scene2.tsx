// 遊び機能「タイムラインの景色・投稿」の 2（scene2）の細かい設定：壁紙の模様・起動音の音・季節フレームを付ける人。
// 値は lib/play/opts.ts（端末ごと）
import { t } from "@/i18n";
import { playSound } from "@/lib/feedback";
import { setPlayOpt, usePlayOpt } from "@/lib/play/opts";
import { BOOT_SOUNDS, useBootSoundChoice } from "@/components/scene2/BootSound";
import { useWallpaperChoice, WALLPAPERS } from "@/components/scene2/Wallpaper";
import { ChoiceRow } from "../parts";
import { registerPlayDetail } from "./registry";

function WallpaperDetail() {
  const value = useWallpaperChoice();
  return <ChoiceRow label={t("模様")} title={t("壁紙")} options={WALLPAPERS.map((w) => ({ id: w.id, label: t(w.label) }))} value={value} onChange={(v) => setPlayOpt("wallpaper", "pattern", v)} />;
}

function BootSoundDetail() {
  const value = useBootSoundChoice();
  return (
    <ChoiceRow
      label={t("音")}
      title={t("起動音")}
      options={BOOT_SOUNDS.map((s) => ({ id: s.id, label: t(s.label) }))}
      value={value}
      onChange={(v) => {
        setPlayOpt("bootSound", "sound", v);
        // 選んだら 1 回鳴らして聞かせる（効果音がオフなら鳴らない）
        playSound(v);
      }}
    />
  );
}

function SeasonFrameDetail() {
  const who = usePlayOpt<string>("seasonFrame", "who", "me");
  return (
    <ChoiceRow
      label={t("付ける人")}
      title={t("季節フレーム")}
      options={[
        { id: "me", label: t("自分だけ") },
        { id: "all", label: t("みんな") },
      ]}
      value={who === "all" ? "all" : "me"}
      onChange={(v) => setPlayOpt("seasonFrame", "who", v)}
    />
  );
}

registerPlayDetail("wallpaper", WallpaperDetail);
registerPlayDetail("bootSound", BootSoundDetail);
registerPlayDetail("seasonFrame", SeasonFrameDetail);
