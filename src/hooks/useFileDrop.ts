// パソコンで、Finder から写真を落とす・コピーした写真を貼るのを受け取る（Web 版と Mac 版）。
// 中身は base64 にして渡す（CSP の connect-src に blob: を入れていないので、blob の URL は読まない）
import { useEffect, useRef, useState } from "react";
import { Platform } from "react-native";

import type { PickedMedia } from "@/lib/upload";

/** 1 回に受け取る数・大きさの上限（写真ライブラリから選ぶときと同じ 4 つ） */
const MAX_FILES = 4;
const MAX_BYTES = 50 * 1024 * 1024;

function readFile(file: File): Promise<PickedMedia> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error("ファイルを読めませんでした"));
    reader.onload = () => {
      const url = String(reader.result ?? "");
      const base64 = url.slice(url.indexOf(",") + 1);
      resolve({ uri: file.name || "pasted", mime: file.type || "application/octet-stream", base64 });
    };
    reader.readAsDataURL(file);
  });
}

function mediaFiles(list: FileList | null | undefined): File[] {
  return [...(list ?? [])].filter((f) => /^(image|video)\//.test(f.type) && f.size <= MAX_BYTES).slice(0, MAX_FILES);
}

/**
 * 画面のどこに落としても受け取る。dragging は、写真を持って画面の上にいるあいだ true（「ここに落とす」を出す）。
 * 貼り付けは、写真のときだけ受け取る（文字の貼り付けはふつうに入力欄へ）
 */
export function useFileDrop(onFiles: (files: PickedMedia[]) => void, enabled = true): { dragging: boolean } {
  const [dragging, setDragging] = useState(false);
  const ref = useRef(onFiles);
  useEffect(() => {
    ref.current = onFiles;
  });
  useEffect(() => {
    if (Platform.OS !== "web" || !enabled) return;
    let depth = 0;
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes("Files");
    const take = (files: File[]) => {
      if (files.length === 0) return;
      Promise.all(files.map(readFile))
        .then((picked) => ref.current(picked))
        .catch(() => {});
    };
    const onEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth += 1;
      setDragging(true);
    };
    const onOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    };
    const onLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      take(mediaFiles(e.dataTransfer?.files));
    };
    const onPaste = (e: ClipboardEvent) => {
      const files = mediaFiles(e.clipboardData?.files);
      if (files.length === 0) return;
      e.preventDefault();
      take(files);
    };
    window.addEventListener("dragenter", onEnter);
    window.addEventListener("dragover", onOver);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("drop", onDrop);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("dragenter", onEnter);
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("drop", onDrop);
      window.removeEventListener("paste", onPaste);
    };
  }, [enabled]);
  return { dragging };
}
