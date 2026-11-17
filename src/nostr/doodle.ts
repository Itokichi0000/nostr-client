// 落書きの描き順（ストローク）のイベント：署名する・上げる・取り寄せる。決まり（kind・タグ）は doodleSpec.ts、形は lib/doodleCodec.ts、
// まとめは docs/doodle.md。投稿（kind 1）とは別のイベントにして、kind 1 からは noroshi-doodle タグで指す
// （ほかのクライアントは知らないタグを読み飛ばし、ふつうの画像つき投稿として出す）
import { NDKEvent, type NDKSigner } from "@nostr-dev-kit/ndk";

import { decodeDoodle, encodeDoodle, type DoodleDoc } from "@/lib/doodleCodec";
import { onMemoryPressure } from "@/lib/memoryTrim";
import { safeNevent } from "@/lib/nip19Safe";
import { DOODLE_STROKES_KIND, strokesEventMatches, strokesEventTags, type DoodleRef } from "./doodleSpec";
import { loadEvent } from "./eventLoader";
import { ndk } from "./ndk";
import { publishFast } from "./publishFast";
import { AccountChangedError, withSignerTimeout } from "./signers";

/** kind 1 のタグに書く、リレーの手がかり（描き順のイベントを上げる先のひとつ） */
export const strokesRelayHint = (): string | undefined => (ndk.explicitRelayUrls ?? [])[0];

/**
 * 描き順のイベント（kind 2773）を作って署名する（送らない）。image：できあがった画像（置き終わったもの）。
 * 線のデータが大きすぎるときは null（画像だけを投稿する）。署名できなかったときも null（投稿は続ける）。
 * 書き手が押したときのアカウントと違うときだけは投げる（投稿も出さない）
 */
export async function signStrokes(doc: DoodleDoc, image: { sha256: string; width?: number; height?: number }, as?: NDKSigner, author?: string): Promise<NDKEvent | null> {
  const content = encodeDoodle(doc);
  if (!content) return null;
  const signer = as ?? ndk.signer;
  if (!signer) return null;
  const me = (await withSignerTimeout(signer.user())).pubkey;
  if (author && me !== author) throw new AccountChangedError();
  const event = new NDKEvent(ndk, { kind: DOODLE_STROKES_KIND, content, tags: strokesEventTags(image) });
  event.pubkey = me;
  try {
    // 中身（JSON）から p・t タグを作らせない（カードの文に # や nostr: が入っていることがある）
    await withSignerTimeout(event.sign(signer, { skipContentTagging: true }));
    return event;
  } catch (e) {
    if (e instanceof AccountChangedError) throw e;
    return null;
  }
}

/** 描き順のイベントを上げる（届かなくても投稿は続ける。見る側は、取れなければふつうの画像として出す） */
export async function publishStrokes(events: NDKEvent[]): Promise<void> {
  await Promise.all(events.map((e) => publishFast(e).catch(() => {})));
}

/** 読んだ描き順（イベントの id → 線のデータ。読めなかったものは null）。新しいものから 40 件まで */
const loaded = new Map<string, DoodleDoc | null>();
const MAX_LOADED = 40;
onMemoryPressure(() => loaded.clear());

/**
 * 投稿が指している描き順を取り寄せる。署名を確かめ（eventLoader）、書いた人が投稿と同じ・id と画像のハッシュが参照と同じものだけを使う。
 * 取れない・合わない・読めない形なら null（ふつうの画像のまま）
 */
export async function loadStrokes(ref: DoodleRef, author: string, fresh = false): Promise<DoodleDoc | null> {
  if (!fresh && loaded.has(ref.id)) return loaded.get(ref.id) ?? null;
  const target = safeNevent(ref.id, [ref.relay], author) ?? ref.id;
  const event = await loadEvent(target, fresh).catch(() => null);
  let doc: DoodleDoc | null = null;
  if (event && strokesEventMatches(event, ref, author)) doc = decodeDoodle(event.content);
  // 見つからなかったときは覚えない（あとで届くことがある）。読めない形だったときは覚える
  if (event) {
    loaded.delete(ref.id);
    loaded.set(ref.id, doc);
    while (loaded.size > MAX_LOADED) loaded.delete(loaded.keys().next().value as string);
  }
  return doc;
}
