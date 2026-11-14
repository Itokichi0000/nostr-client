// ホームの空の「N/M リレー」を押したときのメニュー：リレーごとの状態と、つなぎ直す・設定へ
import { NDKRelayStatus, normalizeRelayUrl } from "@nostr-dev-kit/ndk";
import { router } from "expo-router";

import { ndk } from "@/nostr/ndk";
import { reviveRelays } from "@/nostr/relayHealth";
import { useActiveRelays } from "@/nostr/userRelays";
import { openSheet } from "./overlay/ActionSheet";
import { toast } from "./overlay/Toast";
import { t } from "@/i18n";

const norm = (url: string) => {
  try {
    return normalizeRelayUrl(url);
  } catch {
    return url;
  }
};
const hostOf = (url: string) => url.replace(/^wss?:\/\//, "").replace(/\/$/, "");

type State = "ok" | "trying" | "off";
function stateOf(url: string): State {
  const status = ndk.pool.relays.get(norm(url))?.status;
  if (status === undefined) return "off";
  if (status >= NDKRelayStatus.CONNECTED) return "ok";
  if (status === NDKRelayStatus.CONNECTING || status === NDKRelayStatus.RECONNECTING) return "trying";
  return "off";
}

// 出すときに t(HINT[…]) で訳す
// i18n-ignore
const HINT: Record<State, string> = { ok: "つながっています", trying: "つないでいます…", off: "つながっていません" };

export function openRelayStatus() {
  const active = useActiveRelays.getState().urls;
  const urls = active.length > 0 ? active : (ndk.explicitRelayUrls ?? []);
  const states = urls.map((u) => ({ url: u, state: stateOf(u) }));
  const off = states.filter((s) => s.state !== "ok").length;
  const ok = states.length - off;
  openSheet({
    title: t("リレー {ok} / {all} につながっています", { ok, all: states.length }),
    items: [
      ...(off > 0
        ? [
            {
              label: t("切れているリレーをつなぎ直す"),
              icon: "repost" as const,
              tone: "accent" as const,
              hint: t("つながらないリレーは、そのリレーが止まっているか、この回線から届かないのかもしれません"),
              onPress: () => {
                reviveRelays(true);
                toast(t("つなぎ直しています…"));
              },
            },
          ]
        : []),
      ...states.map((s) => ({
        label: hostOf(s.url),
        icon: s.state === "ok" ? ("check" as const) : s.state === "trying" ? ("repost" as const) : ("close" as const),
        tone: s.state === "ok" ? ("accent" as const) : ("sub" as const),
        hint: t(HINT[s.state]),
        onPress: () => {
          if (s.state === "ok") return;
          reviveRelays(true);
          toast(t("{relay} につなぎ直しています…", { relay: hostOf(s.url) }));
        },
      })),
      { label: t("リレーの設定"), icon: "gear" as const, onPress: () => router.push({ pathname: "/settings", params: { section: "relays" } }) },
    ],
  });
}
