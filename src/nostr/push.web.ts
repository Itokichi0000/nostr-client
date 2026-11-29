// Web 版はプッシュ通知なし
export type PushStatus = "unconfigured" | "simulator" | "denied" | "registered" | "error";

export function pushConfigured(): boolean {
  return false;
}
export async function registerPush(_pubkey: string, _relays: string[]): Promise<PushStatus> {
  return "unconfigured";
}
export async function unregisterPush(): Promise<boolean> {
  return true;
}
export function listenForTaps(): () => void {
  return () => {};
}
