// 写真の投稿（NIP-68 kind 20）・動画の投稿（NIP-71）の中身。投稿の本文（説明）の上に出す（NoteContent から）
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { useMemo } from "react";

import { Gallery } from "@/components/note/Gallery";
import { isPictureKind, isVideoKind, parseVideo, pictureImages } from "@/nostr/mediaPosts";
import { VideoCard } from "./VideoCard";

/** kind がわからない（本文だけの）ときは何も出さない */
export function KindMedia({ event, lead = false }: { event: Pick<NDKEvent, "tags"> & { kind?: number }; lead?: boolean }) {
  const kind = event.kind;
  const tags = event.tags;
  const images = useMemo(() => (isPictureKind(kind) ? pictureImages({ kind, tags }) : []), [kind, tags]);
  const video = useMemo(() => (isVideoKind(kind) ? parseVideo({ kind, tags }) : null), [kind, tags]);
  if (images.length > 0) return <Gallery images={images} />;
  if (video) return <VideoCard info={video} lead={lead} />;
  return null;
}
