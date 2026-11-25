// 選んだ動画の長さ（秒）。iPhone・Android は写真を選ぶ部品が教えてくれる（PickedMedia の duration）。
// Web 版は教えてくれないことがあるので、動画の部品に読ませて測る（中身は読まず、長さだけ。5 秒で打ち切る）
import { Platform } from "react-native";

import type { PickedMedia } from "./upload";

export async function videoDuration(m: PickedMedia): Promise<number | undefined> {
  if (typeof m.duration === "number" && m.duration > 0) return m.duration;
  if (Platform.OS !== "web" || typeof document === "undefined") return undefined;
  return new Promise((resolve) => {
    const v = document.createElement("video");
    let settled = false;
    const end = (n: number | undefined) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      v.removeAttribute("src");
      resolve(n !== undefined && Number.isFinite(n) && n > 0 ? n : undefined);
    };
    const timer = setTimeout(() => end(undefined), 5000);
    v.preload = "metadata";
    v.muted = true;
    v.onloadedmetadata = () => end(v.duration);
    v.onerror = () => end(undefined);
    v.src = m.uri;
  });
}
