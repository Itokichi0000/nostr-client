// Expo Push Service（https://exp.host）に通知を送る。Expo が APNs へ中継する
const ENDPOINT = "https://exp.host/--/api/v2/push/send";

/**
 * @param {{ accessToken?: string, fetchImpl?: typeof fetch, onInvalidToken?: (token: string) => void, log?: (...a: unknown[]) => void }} opts
 */
export function createExpoSender({ accessToken, fetchImpl = fetch, onInvalidToken = () => {}, log = console.log } = {}) {
  /**
   * @param {string[]} tokens
   * @param {{ title: string, body: string, url: string, type: string }} message
   */
  return async function send(tokens, message) {
    if (tokens.length === 0) return;
    const payload = tokens.map((to) => ({
      to,
      title: message.title,
      body: message.body || undefined,
      sound: "default",
      data: { url: message.url, type: message.type },
      // DM は端末内で復号するまで中身がわからないので、ロック画面にもそれ以上は出さない
      priority: "high",
    }));
    for (let i = 0; i < payload.length; i += 100) {
      const chunk = payload.slice(i, i + 100);
      const res = await fetchImpl(ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
        body: JSON.stringify(chunk),
        // Expo が返事をしないときに、ほかの通知まで止めない
        signal: AbortSignal.timeout(10_000),
      }).catch((e) => {
        log(`[push] Expo に送れませんでした：${e.message}`);
        return null;
      });
      if (!res) continue;
      if (!res.ok) {
        log(`[push] Expo が ${res.status} を返しました`);
        continue;
      }
      const json = await res.json().catch(() => ({}));
      (json.data ?? []).forEach((ticket, j) => {
        if (ticket.status === "error" && ticket.details?.error === "DeviceNotRegistered") onInvalidToken(chunk[j].to);
      });
    }
  };
}
