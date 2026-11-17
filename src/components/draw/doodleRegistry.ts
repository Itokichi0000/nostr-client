// 描いた絵（PNG）と、その線のデータの組を覚えておく（このあいだだけ。端末には残さない）。
// 落書きを添付して投稿するとき、置き終わった画像のハッシュから線のデータを引いて、描き順のイベントを作る（nostr/doodle.ts）
import type { DoodleDoc } from "@/lib/doodleCodec";
import type { PickedMedia, UploadedMedia } from "@/lib/upload";

const byMedia = new WeakMap<PickedMedia, DoodleDoc>();
/** 置き終わった画像のハッシュ → 線のデータ（新しいものから 24 枚まで） */
const bySha = new Map<string, DoodleDoc>();
const MAX_KEPT = 24;

/** 書き出した絵に、線のデータを結びつける */
export function attachDoodle(media: PickedMedia, doc: DoodleDoc) {
  byMedia.set(media, doc);
}

export const doodleOfMedia = (media: PickedMedia | undefined): DoodleDoc | undefined => (media ? byMedia.get(media) : undefined);

/** 置き終わった絵のハッシュで、線のデータを引けるようにする（置く仕事の約束に挟む） */
export function trackDoodleUpload(media: PickedMedia | undefined, flight: Promise<UploadedMedia>): Promise<UploadedMedia> {
  const doc = doodleOfMedia(media);
  if (!doc) return flight;
  return flight.then((up) => {
    bySha.delete(up.sha256);
    bySha.set(up.sha256, doc);
    while (bySha.size > MAX_KEPT) bySha.delete(bySha.keys().next().value as string);
    return up;
  });
}

export const doodleForSha = (sha256: string): DoodleDoc | undefined => bySha.get(sha256);
