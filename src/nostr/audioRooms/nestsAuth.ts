// 声のサーバー（Nests の moq-auth）に入る札（JWT）をもらう。NIP-98（kind 27235、u と method）で、いまの署名者が署名する。
// 札をもらうのは「入る」を押したときだけ（開いただけではもらわない）。部屋の auth が受け付けるホスト（model.ts の ALLOWED_AUDIO_HOSTS）の
// https のときだけ送る（知らないホストに、署名したイベントと公開鍵を送らない）
import { NDKEvent } from "@nostr-dev-kit/ndk";

import { t } from "@/i18n";
import { fetchNoRedirect, readTextUpTo, timeoutSignal } from "@/lib/safeFetch";

import { NotSignedInError } from "../actions";
import { ndk } from "../ndk";
import { signEvent } from "../signers";
import { authBody, authEndpoint, isAllowedAudioUrl, nip98Template, parseAuthResponse, roomNamespace, type AudioRoom } from "./model";

/** base64（NIP-98 の Authorization。中身は JSON） */
function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

/** 部屋の声に入る札をもらう。publish：話す人として（マイクを使う） */
export async function fetchNestsToken(room: AudioRoom, publish: boolean): Promise<{ token: string; namespace: string }> {
  if (!ndk.signer) throw new NotSignedInError();
  if (!room.auth || !isAllowedAudioUrl(room.auth)) throw new Error(t("この部屋の声のサーバーは使えません"));
  const namespace = roomNamespace(room);
  if (!namespace) throw new Error(t("この部屋の声のサーバーは使えません"));
  const url = authEndpoint(room.auth);
  const ev = new NDKEvent(ndk, nip98Template(url, "POST", Math.floor(Date.now() / 1000)) as never);
  await signEvent(ev);
  let res: Response;
  try {
    res = await fetchNoRedirect(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Nostr ${toBase64(JSON.stringify(ev.rawEvent()))}` },
      body: authBody(namespace, publish),
      signal: timeoutSignal(15_000),
    });
  } catch {
    throw new Error(t("声のサーバーにつながりませんでした"));
  }
  const { text } = await readTextUpTo(res, 16_384);
  if (!res.ok) throw new Error(t("声のサーバーが {status} を返しました", { status: res.status }));
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  const token = parseAuthResponse(json);
  if (!token) throw new Error(t("声のサーバーの返事が読めませんでした"));
  return { token, namespace };
}
