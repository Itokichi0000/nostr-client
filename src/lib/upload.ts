// 画像・動画のアップロード（Blossom、BUD-02）。写真を選ぶ部分（expo-image-picker）は、入っていない古いビルドでも
// 落ちないよう、使うときに読み込む。認可のイベント（kind 24242）の署名は NDK に任せ、ハッシュは @noble/hashes を使う
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { NDKEvent, type NDKSigner } from "@nostr-dev-kit/ndk";
import { Platform } from "react-native";

import { desktop } from "@/lib/desktop";
import { fetchNoRedirect, timeoutSignal } from "@/lib/safeFetch";
import { stripTrailingSlashes } from "@/lib/urlParts";
import { decryptFile, encryptFile } from "@/lib/fileCrypto";
import { MetadataStripError, sniffFormat, stripMetadata } from "@/lib/stripMeta";
import { ndk } from "@/nostr/ndk";
import { withSignerTimeout } from "@/nostr/signers";
import { myBlossomServers } from "@/nostr/blossomList";
import { t } from "@/i18n";
import { blossomServerTags } from "./nostrTags";

export type PickedMedia = {
  uri: string;
  mime: string;
  base64?: string;
  width?: number;
  height?: number;
  /** ファイルの大きさ（わかるときだけ） */
  size?: number;
  /** Web 版で選んだファイルそのもの（base64 にせずに読む） */
  file?: Blob;
  /** はじめの説明（alt）。アプリの中で作った絵（ドット絵など）が付ける。本人が書き直せる */
  alt?: string;
  /** 動画の長さ（秒。写真を選ぶ部品が教えてくれたときだけ） */
  duration?: number;
};
export type UploadedMedia = { url: string; sha256: string; mime: string; size: number; width?: number; height?: number; alt?: string };

type ImagePickerModule = typeof import("expo-image-picker");

function loadPicker(): ImagePickerModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require("expo-image-picker") as ImagePickerModule;
  } catch {
    return null;
  }
}

/**
 * 写真ライブラリから画像・動画を選ぶ（最大 4 つ）。やめたときは空の配列。
 * base64：画像の中身を一緒にもらう（DM は大きな動画を 2 重に持たないよう false にして、ファイルから読む）
 * crop：写真 1 枚だけを選び、その縦横の比で切り取る（プロフィールのアイコン・バナー）。iPhone・Android は選ぶ画面で切り取り
 * （iPhone の切り取りは正方形だけなので、ほかの比は切り取らずに選ぶ）、Web 版はあとで真ん中を切り取る（cropOnWeb）
 */
// iPhone・Android はファイルから読む（readBytes）。base64 でもらうと、写真 1 枚ごとに JavaScript で 1 文字ずつ戻すので、選んだあと画面が止まる
export async function pickMedia({ base64 = false, crop }: { base64?: boolean; crop?: [number, number] } = {}): Promise<PickedMedia[]> {
  const picker = loadPicker();
  if (!picker) throw new Error(t("このビルドには写真の選択が入っていません。新しいビルドに更新してください"));
  const edit = !!crop && Platform.OS !== "web" && (Platform.OS === "android" || crop[0] === crop[1]);
  const res = await picker
    .launchImageLibraryAsync({
      mediaTypes: crop ? ["images"] : ["images", "videos"],
      allowsMultipleSelection: !crop,
      selectionLimit: crop ? 1 : 4,
      ...(edit ? { allowsEditing: true, aspect: crop } : {}),
      orderedSelection: true,
      // 0.85 で JPEG に書き出し直す（位置情報などのメタデータも落ちる）
      quality: 0.85,
      base64,
      exif: false,
      // iCloud にだけある写真・動画（「iPhone のストレージを最適化」）も取りに行く。前は取りに行かず、選ぶと失敗していた
      shouldDownloadFromNetwork: true,
      // HEIC などは、ほかのアプリ・ブラウザでも見られる形（JPEG）でもらう
      preferredAssetRepresentationMode: picker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
      // 動画は 720p の H.264 に書き出し直す（そのままだと 1 分で 100MB を超え、送るのも読むのも重い）
      videoExportPreset: picker.VideoExportPreset.H264_1280x720,
    })
    .catch((e: unknown) => {
      throw new Error(t("写真を読み込めませんでした（{reason}）", { reason: e instanceof Error ? e.message : String(e) }));
    });
  if (res.canceled) return [];
  return res.assets.map((a) => ({
    uri: a.uri,
    mime: a.mimeType ?? (a.type === "video" ? "video/mp4" : "image/jpeg"),
    base64: a.base64 ?? undefined,
    width: a.width || undefined,
    height: a.height || undefined,
    size: a.fileSize || undefined,
    file: a.file ?? undefined,
    // expo-image-picker の duration はミリ秒
    duration: a.type === "video" && typeof a.duration === "number" && a.duration > 0 ? a.duration / 1000 : undefined,
  }));
}

/** Web 版で、貼り付け・落としたファイルを、選んだ写真と同じ形にする（写真・動画だけ。ほかの種類は捨てる） */
export function mediaFromFiles(files: ArrayLike<File>, limit = 10): PickedMedia[] {
  return Array.from(files)
    .filter((f) => /^(image|video)\//.test(f.type))
    .slice(0, limit)
    .map((f) => ({
      uri: URL.createObjectURL(f),
      mime: f.type,
      size: f.size,
      file: f,
    }));
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

type FileSystemModule = typeof import("expo-file-system");

function loadFileSystem(): FileSystemModule | null {
  if (Platform.OS === "web") return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require("expo-file-system") as FileSystemModule;
  } catch {
    return null;
  }
}

/** 選んだ写真・動画の中身。iPhone はファイルから直接読む（fetch で読むと、いったん base64 の文字にして 2 倍の大きさを持つ） */
export async function readBytes(media: PickedMedia): Promise<Uint8Array> {
  if (media.base64) return base64ToBytes(media.base64);
  if (media.file) return new Uint8Array(await media.file.arrayBuffer());
  const fs = loadFileSystem();
  if (fs && media.uri.startsWith("file:")) {
    try {
      return await new fs.File(media.uri).bytes();
    } catch {
      // 読めなければ fetch で試す
    }
  }
  const res = await fetch(media.uri);
  return new Uint8Array(await res.arrayBuffer());
}

/** サーバーが受け取らなかった・つながらなかった（署名の失敗とは分けて、別のサーバーで試せるように） */
export class UploadServerError extends Error {
  constructor(
    message: string,
    /** サーバーの返事の番号（つながらなかったときは 0） */
    readonly status = 0,
  ) {
    super(message);
  }
}

/** 長い辺をこれより大きくしない（写真をそのまま送ると数 MB になり、置くのに何秒もかかる。見る人も重い） */
const MAX_EDGE = 2048;

type ManipulatorModule = typeof import("expo-image-manipulator");

/** 写真を描き直す部品（iPhone・Android）。入っていない古いビルドでは null（縮めずに送る） */
function loadManipulator(): ManipulatorModule | null {
  if (Platform.OS === "web") return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require("expo-image-manipulator") as ManipulatorModule;
  } catch {
    return null;
  }
}

/** 縮める写真の種類（GIF は動くので、そのまま） */
const SHRINKABLE = /^image\/(jpeg|jpg|png|heic|heif|webp)$/;
/** これより軽くて、長い辺が MAX_EDGE までの写真は描き直さない（画質だけが落ちる） */
const LIGHT_ENOUGH = 1_200_000;

/** 写真を 1 枚ずつ描き直す（大きな写真をいくつも同時に開くと、iPhone のメモリが足りなくなる） */
let shrinkChain: Promise<unknown> = Promise.resolve();

/**
 * iPhone・Android の写真を、送る前に描き直す。長い辺を maxEdge まで縮め（iPhone の写真は 1,200 万〜4,800 万画素で 3〜8MB）、
 * JPEG にする（HEIC はほかのアプリで見られないことがある）。描き直すと写真の中の情報（EXIF の撮った場所など）も落ちる。
 * 部品のないビルド・読めない形のときは null（そのまま送る）
 */
function shrinkOnDevice(media: PickedMedia, maxEdge = MAX_EDGE, force = false): Promise<PickedMedia | null> {
  const m = loadManipulator();
  if (!m || !media.uri || (!force && !SHRINKABLE.test(media.mime))) return Promise.resolve(null);
  // 写真を選ぶ部品が大きさを教えてくれていて、小さくて軽いものは開かずにそのまま（開くだけでも時間がかかる）
  const heif = force || /heic|heif/.test(media.mime);
  if (!heif && media.width && media.height && Math.max(media.width, media.height) <= maxEdge && (media.size ?? Infinity) <= LIGHT_ENOUGH) return Promise.resolve(null);
  const job = shrinkChain.then(async () => {
    const png = media.mime === "image/png";
    const ctx = m.ImageManipulator.manipulate(media.uri);
    try {
      let img = await ctx.renderAsync();
      const { width, height } = img;
      const long = Math.max(width, height);
      if (!heif && long <= maxEdge && (media.size ?? Infinity) <= LIGHT_ENOUGH) {
        img.release();
        return null;
      }
      if (long > maxEdge) {
        img.release();
        ctx.resize(width >= height ? { width: maxEdge } : { height: maxEdge });
        img = await ctx.renderAsync();
      }
      const out = await img.saveAsync({ compress: png ? 1 : 0.82, format: png ? m.SaveFormat.PNG : m.SaveFormat.JPEG });
      img.release();
      return { uri: out.uri, mime: png ? "image/png" : "image/jpeg", width: out.width, height: out.height } satisfies PickedMedia;
    } finally {
      ctx.release();
    }
  });
  shrinkChain = job.catch(() => {});
  return job;
}

/** 描き直したファイルを消す（端末のキャッシュに残さない） */
function dropTemp(uri: string) {
  const fs = loadFileSystem();
  if (!fs || !uri.startsWith("file:")) return;
  try {
    new fs.File(uri).delete();
  } catch {
    // 消せなくても、端末がいずれキャッシュを片づける
  }
}

/**
 * 送る中身から、撮った場所（GPS）などの情報を取り除く（lib/stripMeta.ts）。描き直せなかった写真・動画も、ここを必ず通す。
 * 取り除けない形（ブラウザで開けない HEIC など）・壊れたファイルは送らない（撮った場所を公開のサーバーに出さない）
 */
function scrub(bytes: Uint8Array, mime: string): Uint8Array {
  try {
    return stripMetadata(bytes, mime);
  } catch (e) {
    if (!(e instanceof MetadataStripError)) throw e;
    throw new Error(
      e.kind === "unsupported"
        ? t("この形式（{mime}）は、撮った場所などの情報を取り除けないので送れません。JPEG か PNG にしてから選んでください", { mime: mime || "?" })
        : t("ファイルが壊れているため、撮った場所などの情報を取り除けず、送れませんでした"),
    );
  }
}

/** 送る準備ができた写真（縮めて、情報を取り除き、ハッシュを取ったもの） */
type Prepared = { bytes: Uint8Array; mime: string; dims: { width?: number; height?: number }; hash: string };

/** 送る前の準備：Web 版は切り取り・縮める、iPhone・Android は縮める。そのあと中身を読んでハッシュを取る */
async function prepareMedia(media: PickedMedia, crop?: { aspect: number; maxWidth: number }): Promise<Prepared> {
  const done = (raw: Uint8Array, mime: string, dims: { width?: number; height?: number }): Prepared => {
    const bytes = scrub(raw, mime);
    return { bytes, mime, dims, hash: bytesToHex(sha256(bytes)) };
  };
  const cut = crop ? await cropOnWeb(media, crop.aspect, crop.maxWidth).catch(() => null) : null;
  if (cut) return done(cut.bytes, cut.mime, cut);
  const small = await shrinkOnWeb(media).catch(() => null);
  if (small) return done(small.bytes, small.mime, small);
  // iPhone・Android：プロフィールのアイコンなど（crop）は、その大きさまで縮める（切り取りは写真を選ぶ画面で済んでいる）
  const device = await shrinkOnDevice(media, crop ? Math.min(MAX_EDGE, crop.maxWidth) : MAX_EDGE).catch(() => null);
  if (device) {
    try {
      return done(await readBytes(device), device.mime, device);
    } finally {
      dropTemp(device.uri);
    }
  }
  const raw = await readBytes(media);
  try {
    return done(raw, media.mime, media);
  } catch (e) {
    // 情報を取り除けない形（種類のわからない写真・AVIF・読み方の珍しい JPEG など）の写真は、端末で JPEG に描き直してから送る
    // （描き直すと撮った場所などの情報も落ちる）。描き直せなければ、わけを出して送らない
    const again = await reencodeOnDevice(media, raw, crop ? Math.min(MAX_EDGE, crop.maxWidth) : MAX_EDGE);
    if (!again) throw e;
    try {
      return done(await readBytes(again), again.mime, again);
    } finally {
      dropTemp(again.uri);
    }
  }
}

/** 取り除けなかった写真を、端末で描き直す（iPhone・Android だけ。動く GIF・動画は描き直さない） */
async function reencodeOnDevice(media: PickedMedia, raw: Uint8Array, maxEdge: number): Promise<PickedMedia | null> {
  if (Platform.OS === "web") return null;
  const kind = sniffFormat(raw);
  const image = media.mime.startsWith("image/") || kind === "isobmff" || kind === "jpeg" || kind === "png" || kind === "webp" || kind === "bmp";
  if (!image || kind === "gif" || media.mime === "image/gif" || media.mime.startsWith("video/")) return null;
  return shrinkOnDevice(media, maxEdge, true).catch(() => null);
}

/**
 * Web 版（ブラウザ・Mac アプリ）の写真を、送る前に描き直す。大きすぎる写真を縮め、撮った場所（GPS）などの
 * 写真の中の情報（EXIF）を落とす。GIF（動く）と、小さな PNG（透明な絵）は描き直さない
 * （描き直さなかった・描き直せなかったものも、送る前に scrub で情報を取り除く）
 */
async function shrinkOnWeb(media: PickedMedia): Promise<{ bytes: Uint8Array; mime: string; width: number; height: number } | null> {
  if (Platform.OS !== "web" || typeof document === "undefined" || typeof createImageBitmap === "undefined") return null;
  if (!/^image\/(jpeg|jpg|png|webp|heic|heif|avif)$/.test(media.mime)) return null;
  const raw = await readBytes(media);
  const blob = new Blob([raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer], { type: media.mime });
  const bmp = await createImageBitmap(blob).catch(() => null);
  if (!bmp) return null;
  const scale = Math.min(1, MAX_EDGE / Math.max(bmp.width, bmp.height));
  const png = media.mime === "image/png";
  if (png && scale === 1 && raw.length < 1_500_000) return null;
  const width = Math.max(1, Math.round(bmp.width * scale));
  const height = Math.max(1, Math.round(bmp.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d")?.drawImage(bmp, 0, 0, width, height);
  bmp.close?.();
  const mime = png ? "image/png" : "image/jpeg";
  const out = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, 0.86));
  if (!out) return null;
  return { bytes: new Uint8Array(await out.arrayBuffer()), mime, width, height };
}

/**
 * Web 版で、写真の真ん中を縦横の比 aspect（幅 / 高さ）で切り取り、長い辺を maxWidth までに縮める（プロフィールのアイコン・バナー）。
 * Web 版でないとき・読めない形のときは null（そのまま上げる）
 */
async function cropOnWeb(media: PickedMedia, aspect: number, maxWidth: number): Promise<{ bytes: Uint8Array; mime: string; width: number; height: number } | null> {
  if (Platform.OS !== "web" || typeof document === "undefined" || typeof createImageBitmap === "undefined") return null;
  if (!/^image\/(jpeg|jpg|png|webp|heic|heif|avif)$/.test(media.mime)) return null;
  const raw = await readBytes(media);
  const blob = new Blob([raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer], { type: media.mime });
  const bmp = await createImageBitmap(blob).catch(() => null);
  if (!bmp) return null;
  // 切り取る範囲（元の写真の中の、真ん中の aspect の四角）
  const sw = Math.min(bmp.width, bmp.height * aspect);
  const sh = sw / aspect;
  const sx = (bmp.width - sw) / 2;
  const sy = (bmp.height - sh) / 2;
  const width = Math.max(1, Math.round(Math.min(sw, maxWidth)));
  const height = Math.max(1, Math.round(width / aspect));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d")?.drawImage(bmp, sx, sy, sw, sh, 0, 0, width, height);
  bmp.close?.();
  const out = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.88));
  if (!out) return null;
  return { bytes: new Uint8Array(await out.arrayBuffer()), mime: "image/jpeg", width, height };
}

/**
 * Blossom サーバーへ 1 つ送る。返ってきた URL と、imeta タグに使う情報を返す。
 * crop：Web 版で、真ん中を縦横の比（幅 / 高さ）で切り取ってから送る（maxWidth まで縮める）。
 * signer：認可（kind 24242）に署名するアカウント（ほかのアカウントで投稿するときは、そのアカウント。既定は使用中のアカウント。
 * サーバーには、だれが置いたかが残り、一覧（/list）で見られることもあるので、投稿するアカウントとそろえる）
 */
export async function uploadMedia(
  media: PickedMedia,
  server: string,
  crop?: { aspect: number; maxWidth: number },
  signer?: NDKSigner,
  /** fallback: false で、ほかのサーバーを試さない（呼ぶ側が自分でサーバーを順に試すとき） */
  opts?: { fallback?: boolean },
): Promise<UploadedMedia> {
  const p = await prepareMedia(media, crop);
  return uploadWithFallback(p.bytes, p.mime, server, p.dims, p.hash, undefined, signer, opts?.fallback !== false);
}

/**
 * 設定のサーバーに送り、受け取らなかったら（403・つながらない など）、自分の Blossom サーバーの一覧とよく使われるサーバーで試す。
 * Tor を通すと、出口のアドレスを断るサーバーがある（2026-12-16 本人の報告：blossom.band が 403 Access denied）。
 * 設定のサーバーへは、そのサーバーだけの認可で送る（ふだんは署名が 1 回で済む）。ほかのサーバーへは、受け取らなかったときだけ、
 * 残りのサーバーをまとめた認可を 1 回だけ署名して使い回す。署名できなかった（やめた・署名アプリが返事をしない）ときは試さない
 */
async function uploadWithFallback(
  bytes: Uint8Array,
  mime: string,
  preferred: string,
  dims: { width?: number; height?: number },
  hash: string,
  firstSigned: { auth: string; hash: string } | undefined,
  signer: NDKSigner | undefined,
  fallback: boolean,
): Promise<UploadedMedia> {
  const first = stripTrailingSlashes(preferred);
  let firstError: UploadServerError;
  try {
    return await uploadBytes(bytes, mime, first, dims, firstSigned, signer);
  } catch (e) {
    if (!fallback || !(e instanceof UploadServerError)) throw e;
    firstError = e;
  }
  return uploadElsewhere(bytes, mime, first, dims, hash, signer, firstError);
}

/** 設定のサーバー（first）が受け取らなかったあと、ほかのサーバーで試す */
async function uploadElsewhere(
  bytes: Uint8Array,
  mime: string,
  first: string,
  dims: { width?: number; height?: number },
  hash: string,
  signer: NDKSigner | undefined,
  firstError: UploadServerError,
): Promise<UploadedMedia> {
  const listed = myBlossomServers().filter((s) => s !== first);
  const others = [...listed, ...KNOWN_BLOSSOM_SERVERS.filter((s) => s !== first && !listed.includes(s))];
  if (others.length === 0) throw firstError;
  const auth = await signUploadAuth(hash, others, signer);
  const reasons = [firstError.message];
  for (const s of others) {
    try {
      return await uploadBytes(bytes, mime, s, dims, { auth, hash });
    } catch (e) {
      if (!(e instanceof UploadServerError)) throw e;
      reasons.push(e.message);
    }
  }
  throw new UploadServerError(
    t("どのサーバーにも置けませんでした（設定 →「画像・動画のアップロード（Blossom）」で、ほかのサーバーを選べます）。{reasons}", { reasons: reasons.join(t("、")) }),
    firstError.status,
  );
}

/**
 * いくつかの写真・動画をまとめて置く（投稿画面で何枚か選んだとき）。返すのは 1 つずつの約束（終わった順に使える）。
 * 写真は、置くための認可（kind 24242）を 1 回の署名にまとめる（x タグを並べる。BUD-11）。リモート署名・ブラウザ拡張では、
 * 写真の数だけ署名アプリに頼んで待っていた。まとめた認可を受け取らないサーバー（x タグを 1 つしか見ないもの）には、
 * その写真だけの認可で送り直す。動画は中身が大きく、ハッシュを取るのに時間がかかるので、まとめずに 1 つずつ
 */
export function uploadMediaMany(list: PickedMedia[], server: string, signer?: NDKSigner): Promise<UploadedMedia>[] {
  const photos = list.filter((m) => m.mime.startsWith("image/"));
  if (photos.length <= 1) return list.map((m) => uploadMedia(m, server, undefined, signer));
  const prepared = new Map(photos.map((m) => [m, prepareMedia(m)] as const));
  const auth = Promise.allSettled([...prepared.values()]).then((rs) => {
    const hashes = [...new Set(rs.flatMap((r) => (r.status === "fulfilled" ? [r.value.hash] : [])))];
    if (hashes.length === 0) throw new Error(t("写真を読み込めませんでした"));
    return signUploadAuth(hashes, [server], signer);
  });
  // 署名を断られたときも、写真ごとの約束がそれぞれ受け取る（受け取られない失敗を残さない）
  auth.catch(() => {});
  return list.map((m) => {
    const ready = prepared.get(m);
    if (!ready) return uploadMedia(m, server, undefined, signer);
    return (async () => {
      const p = await ready;
      const signed = { auth: await auth, hash: p.hash };
      try {
        return await uploadBytes(p.bytes, p.mime, server, p.dims, signed);
      } catch (e) {
        if (!(e instanceof UploadServerError)) throw e;
        // 401・403 は、まとめた認可を受け取らないサーバーのことがあるので、その写真だけの認可で送り直す。
        // それでもだめなら（Tor の出口を断るサーバーなど）、ほかのサーバーで試す
        if (e.status === 401 || e.status === 403) return uploadWithFallback(p.bytes, p.mime, server, p.dims, p.hash, undefined, signer, true);
        return uploadElsewhere(p.bytes, p.mime, stripTrailingSlashes(server), p.dims, p.hash, signer, e);
      }
    })();
  });
}

/**
 * よく使われる Blossom サーバー。自分のサーバー（設定）が受け取らないときに、順に試す
 */
export const KNOWN_BLOSSOM_SERVERS = [
  "https://blossom.primal.net",
  "https://nostr.download",
  "https://cdn.nostrcheck.me",
  "https://blossom.yakihonne.com",
  "https://files.sovbit.host",
  "https://blossom.band",
  "https://cdn.satellite.earth",
];

/**
 * 自分のサーバー（設定）に送り、受け取らなければほかのよく使われるサーバーで試す。
 * 署名できなかった（やめた・署名アプリが返事をしない）ときは、ほかのサーバーでも同じなのでやめる
 */
async function uploadBytesAnywhere(
  bytes: Uint8Array,
  mime: string,
  preferred: string,
  dims: { width?: number; height?: number },
  /** 415（その種類は受け付けない）と言われたときに、同じサーバーへもう 1 回送るときの種類（暗号化した写真なら元の写真の種類） */
  retryMime?: string,
): Promise<UploadedMedia> {
  const first = stripTrailingSlashes(preferred);
  // 設定のサーバーのあと、自分の Blossom サーバーの一覧（kind 10063。ほかのクライアントとそろえたもの）の順、そのあとよく使われるサーバー
  const listed = myBlossomServers().filter((s) => s !== first);
  const servers = [first, ...listed, ...KNOWN_BLOSSOM_SERVERS.filter((s) => s !== first && !listed.includes(s))];
  const hash = bytesToHex(sha256(bytes));
  // 認可（kind 24242）の署名は 1 回だけにして、試すサーバーで使い回す（Touch ID・署名アプリの確認が何度も出ないように）。
  // 使えるサーバーは、試すサーバーだけに限る（server タグ。BUD-11）
  const auth = await signUploadAuth(hash, servers);
  const reasons: string[] = [];
  for (const s of servers) {
    try {
      return await uploadBytes(bytes, mime, s, dims, { auth, hash });
    } catch (e) {
      if (!(e instanceof UploadServerError)) throw e;
      if (e.status === 415 && retryMime && retryMime !== mime) {
        try {
          return await uploadBytes(bytes, retryMime, s, dims, { auth, hash });
        } catch (e2) {
          if (!(e2 instanceof UploadServerError)) throw e2;
        }
      }
      reasons.push(e.message);
    }
  }
  throw new UploadServerError(t("どのサーバーにも置けませんでした（設定 →「画像・動画のアップロード（Blossom）」で、ほかのサーバーを選べます）。{reasons}", { reasons: reasons.join(t("、")) }));
}

/** DM で送れるファイルの大きさの上限（暗号化・アップロードのあいだ、これより大きいと待ちすぎる） */
export const MAX_DM_FILE_BYTES = 50 * 1024 * 1024;

export const sizeText = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.ceil(bytes / 1024))}KB`);

/**
 * DM の写真・動画（NIP-17 の kind 15）：AES-GCM で暗号化してから Blossom サーバーへ送る。
 * サーバーには暗号文しか置かれず、鍵は DM の中（暗号化された封筒）でだけ相手に渡る。
 * 暗号化は lib/fileCrypto.ts（ブラウザは WebCrypto、iPhone は @noble/ciphers）。鍵 32 バイト・nonce 16 バイト（Amethyst と同じ）。
 * onStage：暗号化が終わってアップロードを始めたとき
 */
export async function uploadEncrypted(media: PickedMedia, server: string, onStage?: (stage: "upload") => void) {
  const small = await shrinkOnWeb(media).catch(() => null);
  if (small) media = { ...media, mime: small.mime, width: small.width, height: small.height };
  // iPhone・Android の写真も縮めてから暗号化する（そのままだと数 MB を暗号化して置くので、送るまでに何秒もかかる）
  const device = small ? null : await shrinkOnDevice(media).catch(() => null);
  if (device) media = { ...device };
  if (!small && !device && media.size && media.size > MAX_DM_FILE_BYTES) throw new Error(t("大きすぎて送れません（{size}。{max} まで）", { size: sizeText(media.size), max: sizeText(MAX_DM_FILE_BYTES) }));
  let plain: Uint8Array;
  try {
    plain = small?.bytes ?? (await readBytes(media));
  } finally {
    if (device) dropTemp(device.uri);
  }
  // 相手にだけ渡る DM でも、撮った場所は取り除く
  plain = scrub(plain, media.mime);
  if (plain.length > MAX_DM_FILE_BYTES) throw new Error(t("大きすぎて送れません（{size}。{max} まで）", { size: sizeText(plain.length), max: sizeText(MAX_DM_FILE_BYTES) }));
  const enc = await encryptFile(plain);
  onStage?.("upload");
  const up = await uploadBytesAnywhere(enc.data, "application/octet-stream", server, {}, media.mime);
  return {
    url: up.url,
    mime: media.mime,
    key: enc.key,
    nonce: enc.nonce,
    hash: up.sha256,
    size: enc.data.length,
    dim: media.width && media.height ? `${media.width}x${media.height}` : undefined,
  };
}

/** 同じ暗号文の認可（kind 24242）を使い回す（グループの写真は、決められたサーバーを順に試すので、そのたびに署名しない） */
const blobAuths = new Map<string, { auth: string; at: number }>();
const BLOB_AUTH_REUSE_MS = 8 * 60_000;

/**
 * 暗号化済みのファイルを、決められた 1 つのサーバーへ置き、URL を返す（Marmot のグループの写真。暗号化は marmot-ts が行う）。
 * retryMime：415（その種類は受け付けない）と言われたときに、同じサーバーへもう 1 回送るときの種類。
 * servers：順に試すサーバー（認可をこれらのサーバーだけで使えるようにして、1 回の署名で使い回す）
 */
export async function putEncryptedBlob(server: string, bytes: Uint8Array, retryMime?: string, servers: readonly string[] = []): Promise<string> {
  const hash = bytesToHex(sha256(bytes));
  const scope = servers.includes(server) ? [...servers] : [server, ...servers];
  const key = [hash, ...scope].join(" ");
  let saved = blobAuths.get(key);
  if (!saved || Date.now() - saved.at > BLOB_AUTH_REUSE_MS) {
    saved = { auth: await signUploadAuth(hash, scope), at: Date.now() };
    blobAuths.set(key, saved);
    if (blobAuths.size > 24) blobAuths.delete(blobAuths.keys().next().value!);
  }
  const signed = { auth: saved.auth, hash };
  try {
    return (await uploadBytes(bytes, "application/octet-stream", server, {}, signed)).url;
  } catch (e) {
    if (e instanceof UploadServerError && e.status === 415 && retryMime && retryMime !== "application/octet-stream") {
      return (await uploadBytes(bytes, retryMime, server, {}, signed)).url;
    }
    throw e;
  }
}

/** 他人が書いた URL の暗号文を、転送を受けずに、上限までだけ取ってくる（Marmot のグループの写真） */
export async function fetchBlobUpTo(url: string, maxBytes: number, signal?: AbortSignal): Promise<Uint8Array> {
  const res = await fetchNoRedirect(url, signal ? { signal } : {});
  if (!res.ok) throw new Error(t("読み込めませんでした（{status}）", { status: res.status }));
  if (Number(res.headers.get("content-length") ?? 0) > maxBytes) throw new Error(t("大きすぎます"));
  return readUpTo(res, maxBytes);
}

/** 写真を送る前に縮めて中身を読む（Marmot のグループの写真。暗号化は呼ぶ側） */
export async function preparePlainMedia(media: PickedMedia): Promise<{ bytes: Uint8Array; mime: string; width?: number; height?: number }> {
  const p = await prepareMedia(media);
  return { bytes: p.bytes, mime: p.mime, width: p.dims.width, height: p.dims.height };
}

/** 暗号化した画像として読む大きさの上限（けむりの画像。自動で読むので大きすぎるものは断る） */
const MAX_ENCRYPTED_BYTES = 25 * 1024 * 1024;

/**
 * 暗号化した画像・動画を取ってきて復号する。中身の確かめは AES-GCM の認証タグに任せる（置き場所で差し替えられても、鍵で開けない）。
 * x（ハッシュ）は、ちがうものを書くアプリもあるので、合わなくても復号を試す
 */
export async function fetchDecrypted(file: { url: string; key: string; nonce: string; hash?: string }, maxBytes = MAX_ENCRYPTED_BYTES): Promise<Uint8Array> {
  // 他人が書いた URL なので、転送（redirect）は受けない（家の中の機械へ回されないように）。
  // 時間にも上限を付ける（大きさに合わせて 45 秒〜3 分）。少しずつ返し続けるサーバーを書かれると、読み込みの順番待ち（同時に 2 つ）が
  // ふさがったままになり、ほかの人の DM の写真まで出なくなっていた。iPhone・Android は読みながら大きさを数えられないので、ここが上限になる
  const mb = maxBytes / (1024 * 1024);
  const res = await fetchNoRedirect(file.url, { signal: timeoutSignal(Math.min(180_000, 30_000 + mb * 1500)) });
  if (!res.ok) throw new Error(t("読み込めませんでした（{status}）", { status: res.status }));
  if (Number(res.headers.get("content-length") ?? 0) > maxBytes) throw new Error(t("大きすぎます"));
  const cipher = await readUpTo(res, maxBytes);
  return decryptFile(cipher, file.key, file.nonce);
}

/** 上限までだけ読む（大きさを書かない返事でも、上限を超えたらそこでやめる。読みながら数えられないときは読んでから数える） */
async function readUpTo(res: Response, maxBytes: number): Promise<Uint8Array> {
  const reader = res.body && typeof res.body.getReader === "function" ? res.body.getReader() : null;
  if (!reader) {
    const all = new Uint8Array(await res.arrayBuffer());
    if (all.length > maxBytes) throw new Error(t("大きすぎます"));
    return all;
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) {
      void reader.cancel().catch(() => {});
      throw new Error(t("大きすぎます"));
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/** バイト列を画像として出せる形（data: の URI）にする */
export function bytesToDataUri(bytes: Uint8Array, mime: string): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${mime};base64,${btoa(bin)}`;
}

/** 1 つのサーバーへの送信を待つ上限 */
const UPLOAD_TIMEOUT_MS = 120_000;

/**
 * Blossom のアップロードの認可（kind 24242）。NDK で署名し、Authorization ヘッダーの形にして返す。signer の既定は使用中のアカウント。
 * hashes：置いてよいファイル（x タグ）。いくつか並べると、1 回の署名でまとめて置ける（BUD-11）。
 * servers：この認可を使ってよいサーバー（server タグ。BUD-11）。受け取ったサーバーが、ほかのサーバーで使い回せないようにする
 */
async function signUploadAuth(hashes: string | string[], servers: readonly string[], signer: NDKSigner | undefined = ndk.signer): Promise<string> {
  if (!signer) throw new Error(t("署名方式でログインすると使えます"));
  const auth = new NDKEvent(ndk, {
    kind: 24242,
    content: "Upload media",
    tags: [
      ["t", "upload"],
      ...(typeof hashes === "string" ? [hashes] : hashes).map((h) => ["x", h]),
      ...blossomServerTags(servers),
      // いくつかのサーバーで試すあいだ使い回すので、少し長めに
      ["expiration", String(Math.floor(Date.now() / 1000) + 600)],
    ],
  });
  await withSignerTimeout(auth.sign(signer));
  return utf8ToBase64(JSON.stringify(auth.rawEvent()));
}

type PutResult = { status: number; reason: string; body: string };

/**
 * PUT /upload を送る。Mac アプリはアプリ本体（main プロセス）から送る：画面から送ると、サーバーがブラウザ向けの許可（CORS）を
 * 出していないときに「つながりませんでした」になる（2026-10-27 本人の報告、blossom.primal.net）
 */
async function putBlob(base: string, auth: string, mime: string, hash: string, bytes: Uint8Array): Promise<PutResult> {
  const bridge = desktop()?.blossomUpload;
  if (bridge) return bridge({ base, auth, mime, hash, bytes });
  // 大きな動画もあるので長めに待つ。返事がなければ、ほかのサーバーで試せるようにする
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), UPLOAD_TIMEOUT_MS);
  try {
    const res = await fetch(`${base}/upload`, {
      method: "PUT",
      headers: { Authorization: `Nostr ${auth}`, "Content-Type": mime, "X-SHA-256": hash },
      body: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
      signal: abort.signal,
    });
    return { status: res.status, reason: res.headers.get("x-reason") ?? "", body: await res.text().catch(() => "") };
  } catch (e) {
    return { status: 0, reason: abort.signal.aborted ? "timeout" : e instanceof Error ? e.message : String(e), body: "" };
  } finally {
    clearTimeout(timer);
  }
}

async function uploadBytes(
  bytes: Uint8Array,
  mime: string,
  server: string,
  dims: { width?: number; height?: number },
  signed?: { auth: string; hash: string },
  signer?: NDKSigner,
): Promise<UploadedMedia> {
  if (!signed && !(signer ?? ndk.signer)) throw new Error(t("署名方式でログインすると使えます"));
  const hash = signed?.hash ?? bytesToHex(sha256(bytes));
  const base = stripTrailingSlashes(server);
  const auth = signed?.auth ?? (await signUploadAuth(hash, [base], signer ?? ndk.signer));
  const host = base.replace(/^https?:\/\//, "");
  const res = await putBlob(base, auth, mime, hash, bytes);
  if (res.status === 0) {
    throw new UploadServerError(res.reason === "timeout" ? t("{host} が時間内に受け取りませんでした", { host }) : t("{host} につながりませんでした（{reason}）", { host, reason: res.reason }), 0);
  }
  if (res.status < 200 || res.status >= 300) {
    throw new UploadServerError(t("{host} が受け取りませんでした（{detail}）", { host, detail: `${res.status}${res.reason ? `: ${res.reason.slice(0, 120)}` : ""}` }), res.status);
  }
  let json: { url?: string; sha256?: string; type?: string; size?: number } = {};
  try {
    json = JSON.parse(res.body) as typeof json;
  } catch {
    // 返事が JSON でなくても、Blossom の決まりの形で URL を組み立てる
  }
  // 置いたものが、送ったものと同じか（写真を描き直すサーバーだと、暗号化したファイルが壊れる）
  if (typeof json.sha256 === "string" && json.sha256.toLowerCase() !== hash) {
    throw new UploadServerError(t("{host} がファイルを書き換えました", { host }), res.status);
  }
  // サーバーの返事の URL は、https で、このファイルのハッシュが入っているものだけ信じる
  // （差し替えられた URL を、署名した投稿に入れてしまわないように）。そうでなければ Blossom の決まりの形で組み立てる
  // 空白・改行の入ったものは URL として受け取らない（投稿の本文に足すので、改行のあとに好きな文を書かれると、
  // それごと署名して公開してしまう）
  const returned = typeof json.url === "string" && /^https:\/\/[^\s"'<>\\]{1,500}$/.test(json.url) && json.url.includes(hash) ? json.url : null;
  const ext = mime === "application/octet-stream" ? "" : mime.split("/")[1]?.replace("jpeg", "jpg");
  return {
    url: returned ?? `${base}/${hash}${ext ? `.${ext}` : ""}`,
    sha256: hash,
    // 種類は imeta タグに書くので、形の合うものだけ受け取る
    mime: typeof json.type === "string" && /^[a-z0-9.+-]{1,60}\/[a-z0-9.+-]{1,60}$/i.test(json.type) ? json.type : mime,
    size: typeof json.size === "number" ? json.size : bytes.length,
    width: dims.width,
    height: dims.height,
  };
}

// imeta タグ（NIP-92）の組み立ては lib/nostrTags.ts（Node のテストからも読めるように、部品を持たないファイルに置く）
export { imetaTag } from "./nostrTags";
