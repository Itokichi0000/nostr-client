// 組み立てた PNG のバイト列を、添付と同じ形（選んだ写真）にする。置くとき（lib/upload.ts）に描き直されないよう、
// 幅・高さ・大きさ（バイト）を付ける（小さくて軽い PNG は、そのままのバイト列で置かれる）。
// Web 版は Blob、iPhone・Android は base64（data: の URI。手元の絵としてそのまま出せる）
import { Platform } from "react-native";

import { bytesToBase64 } from "@/lib/pngEncode";
import type { PickedMedia } from "@/lib/upload";

export function pngBytesMedia(bytes: Uint8Array, width: number, height: number, alt?: string): PickedMedia {
  const base = { mime: "image/png", width, height, size: bytes.length, ...(alt ? { alt } : {}) };
  if (Platform.OS === "web" && typeof Blob !== "undefined" && typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
    const file = new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], { type: "image/png" });
    return { ...base, uri: URL.createObjectURL(file), file };
  }
  const base64 = bytesToBase64(bytes);
  return { ...base, uri: `data:image/png;base64,${base64}`, base64 };
}
