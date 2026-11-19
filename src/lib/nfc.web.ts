// Web 版・Mac アプリでは NFC のカードを読み書きしない（lib/nfc.ts と同じ形で「使えない」と答える）
export type NfcResult = { ok: true } | { ok: false; cancelled: boolean; message?: string };
export type NfcRead = { ok: true; npub: string } | { ok: false; cancelled: boolean; message?: string };

export const nfcAvailable = (): Promise<boolean> => Promise.resolve(false);
export const writeMeetCard = async (_npub: string): Promise<NfcResult> => ({ ok: false, cancelled: false });
export const readMeetCard = async (): Promise<NfcRead> => ({ ok: false, cancelled: false });
