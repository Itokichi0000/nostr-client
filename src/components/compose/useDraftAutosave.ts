// 投稿画面の書きかけを端末に保存する（打つのが 0.4 秒止まったら・閉じたときはすぐ）。
// 下書きは投稿するアカウントのもの。送り終わったら保存し直さない（sentRef）
import { useEffect, useRef, type RefObject } from "react";

import { saveDraft } from "@/lib/drafts";
import type { UploadedMedia } from "@/lib/upload";

/** 返信・引用・コミュニティの印（下書きに一緒に残す） */
type DraftMeta = { reply?: string; quote?: string; community?: string };

export function useDraftAutosave({
  key,
  text,
  media,
  owner,
  draftMeta,
  sentRef,
  mentionsRef,
  latestRef,
}: {
  key: string;
  text: string;
  media: UploadedMedia[];
  owner: string | undefined;
  draftMeta: DraftMeta;
  sentRef: RefObject<boolean>;
  mentionsRef: RefObject<Map<string, string>>;
  latestRef: RefObject<string>;
}) {
  const latestMedia = useRef(media);
  // 下書きは投稿するアカウントのもの（アカウントを変えたら、変えた先のアカウントの下書きにする）
  const draftOwner = owner;
  const latestOwner = useRef(draftOwner);
  useEffect(() => {
    latestMedia.current = media;
    latestOwner.current = draftOwner;
  });
  // latestRef・sentRef・mentionsRef は投稿画面の useRef（変わらないので、依存に入れても作り直されない）
  useEffect(() => {
    latestRef.current = text;
    const id = setTimeout(() => {
      if (!sentRef.current)
        saveDraft({
          id: key,
          owner: draftOwner,
          text,
          mentions: [...mentionsRef.current],
          media: latestMedia.current,
          ...draftMeta,
        });
    }, 400);
    return () => clearTimeout(id);
  }, [text, key, draftMeta, media.length, draftOwner, latestRef, sentRef, mentionsRef]);
  // 閉じたときは待たずにすぐ保存する（閉じる直前に打った文も残す）
  useEffect(() => {
    const draftMentions = mentionsRef.current;
    return () => {
      // 閉じたときの値（送り終わったか）を読みたいので、写さずにそのまま読む（sentRef は投稿画面の useRef）
      // eslint-disable-next-line react-hooks/exhaustive-deps
      if (!sentRef.current)
        saveDraft({
          id: key,
          owner: latestOwner.current,
          text: latestRef.current,
          mentions: [...draftMentions],
          media: latestMedia.current,
          ...draftMeta,
        });
    };
  }, [key, draftMeta, latestRef, sentRef, mentionsRef]);
}
