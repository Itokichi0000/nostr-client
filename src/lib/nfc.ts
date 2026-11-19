// 名刺の交換を NFC のカード・シールで（2026-11-19、iPhone・Android）。
// 自分の名刺（satsosnostr://meet/<npub>）を NFC のカード・シールに書き込み、相手がスマホをかざすと Noroshi の「名刺を交換」が開く。
// iPhone どうしをくっつけて交換する形（NameDrop）は Apple だけの機能なので、ほかのアプリでは作れない。カード・シールをはさむ
// NFC の部品（react-native-nfc-manager）は、使うときに require する（入っていない前のビルドでは「使えない」と答える）。
// 書くもの・読んだものの形は lib/nfcPayload.ts。Web 版は lib/nfc.web.ts（使えない）
import { Platform } from "react-native";

import { t } from "@/i18n";
import { isCardNpub, meetCardUri, npubFromCardUri } from "./nfcPayload";

type NfcLib = typeof import("react-native-nfc-manager");

let mod: NfcLib | null | undefined;
function lib(): NfcLib | null {
  if (mod !== undefined) return mod;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    mod = require("react-native-nfc-manager") as NfcLib;
  } catch {
    mod = null;
  }
  return mod;
}

let started: Promise<boolean> | null = null;

/** この端末で NFC のカードを読み書きできるか（NFC のない端末・前のビルドでは false） */
export function nfcAvailable(): Promise<boolean> {
  if (Platform.OS === "web") return Promise.resolve(false);
  if (!started) {
    started = (async () => {
      const m = lib();
      if (!m) return false;
      try {
        const ok = await m.default.isSupported();
        if (!ok) return false;
        await m.default.start();
        return true;
      } catch {
        return false;
      }
    })();
  }
  return started;
}

/** NFC が切ってあるか（Android の設定）。わからないときは false */
async function nfcOff(m: NfcLib): Promise<boolean> {
  if (Platform.OS !== "android") return false;
  try {
    return !(await m.default.isEnabled());
  } catch {
    return false;
  }
}

/** 自分で止めた（iPhone の「キャンセル」・Android で画面を閉じた）か */
function cancelled(e: unknown): boolean {
  const name = e && typeof e === "object" ? String((e as { constructor?: { name?: string } }).constructor?.name ?? "") : "";
  const msg = e instanceof Error ? e.message : String(e ?? "");
  return name === "UserCancel" || /cancel/i.test(msg);
}

export type NfcResult = { ok: true } | { ok: false; cancelled: boolean; message?: string };

/**
 * 自分の名刺を NFC のカード・シールに書き込む。iPhone はシステムの「スキャンの準備ができました」が出る。
 * カードの前の中身は上書きされる（書き込みを禁止したカードには書けない）
 */
export async function writeMeetCard(npub: string): Promise<NfcResult> {
  const m = lib();
  if (!m || !isCardNpub(npub) || !(await nfcAvailable())) return { ok: false, cancelled: false, message: t("この端末では NFC を使えません") };
  if (await nfcOff(m)) return { ok: false, cancelled: false, message: t("端末の設定で NFC をオンにしてください") };
  const nfc = m.default;
  try {
    await nfc.requestTechnology(m.NfcTech.Ndef, { alertMessage: t("書き込む NFC のカード・シールに、スマホの上のほうを近づけてください") });
    const bytes = m.Ndef.encodeMessage([m.Ndef.uriRecord(meetCardUri(npub))]);
    if (!bytes) throw new Error(t("書き込むものを作れませんでした"));
    await nfc.ndefHandler.writeNdefMessage(bytes);
    if (Platform.OS === "ios") await nfc.setAlertMessageIOS(t("書き込みました")).catch(() => {});
    return { ok: true };
  } catch (e) {
    if (cancelled(e)) return { ok: false, cancelled: true };
    return { ok: false, cancelled: false, message: t("書き込めませんでした。書き込みのできる NFC のカード・シール（NTAG など）か確かめて、もう一度かざしてください") };
  } finally {
    await nfc.cancelTechnologyRequest().catch(() => {});
  }
}

export type NfcRead = { ok: true; npub: string } | { ok: false; cancelled: boolean; message?: string };

/** 相手の NFC のカード・シールを読んで、名刺の npub を取り出す（形の合わないカードは「名刺ではありません」） */
export async function readMeetCard(): Promise<NfcRead> {
  const m = lib();
  if (!m || !(await nfcAvailable())) return { ok: false, cancelled: false, message: t("この端末では NFC を使えません") };
  if (await nfcOff(m)) return { ok: false, cancelled: false, message: t("端末の設定で NFC をオンにしてください") };
  const nfc = m.default;
  try {
    await nfc.requestTechnology(m.NfcTech.Ndef, { alertMessage: t("相手の名刺のカード・シールに、スマホの上のほうを近づけてください") });
    const tag = await nfc.getTag();
    for (const rec of tag?.ndefMessage ?? []) {
      // URI の記録だけ（type は iPhone では [0x55]、Android では "U" か 16 進数の "55" で届く）
      const uriType = typeof rec.type === "string" ? rec.type === "U" || rec.type.toLowerCase() === "55" : rec.type?.length === 1 && rec.type[0] === 0x55;
      if (rec.tnf !== m.Ndef.TNF_WELL_KNOWN || !uriType) continue;
      const npub = npubFromCardUri(m.Ndef.uri.decodePayload(Uint8Array.from(rec.payload ?? [])));
      if (npub) {
        if (Platform.OS === "ios") await nfc.setAlertMessageIOS(t("読み取りました")).catch(() => {});
        return { ok: true, npub };
      }
    }
    return { ok: false, cancelled: false, message: t("Noroshi の名刺のカードではありませんでした") };
  } catch (e) {
    if (cancelled(e)) return { ok: false, cancelled: true };
    return { ok: false, cancelled: false, message: t("読み取れませんでした。もう一度かざしてください") };
  } finally {
    await nfc.cancelTechnologyRequest().catch(() => {});
  }
}
