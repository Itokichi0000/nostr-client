// ホームの空の「N/M リレー」を押したときのメニュー：リレーごとの状態と、つなぎ直す・設定へ
import { NDKRelayStatus, normalizeRelayUrl } from "@nostr-dev-kit/ndk";
import { router } from "expo-router";

import { ndk } from "@/nostr/ndk";
import { reviveRelays } from "@/nostr/relayHealth";
import { useActiveRelays } from "@/nostr/userRelays";
import { useTorStore } from "@/nostr/tor";
import { relayViaNow, torEnabledNow } from "@/nostr/tor/view";
import type { RelayVia } from "@/nostr/tor/torMath";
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

// リレーごとの道（#115）。出すときに t(VIA[…]) で訳す
// i18n-ignore
const VIA: Record<RelayVia, string> = { onion: ".onion（Tor の中）", tor: "Tor 経由", direct: "ふつうの接続", blocked: "Tor を待っています" };

/** Tor をオンにしているときだけ、道を書き添える。オンなのにふつうの接続なら注意の色 */
function viaOf(url: string, state: State): { text: string | null; warn: boolean } {
  if (!torEnabledNow()) return { text: null, warn: false };
  const via = relayViaNow(url);
  // つながっていないリレーは、Tor を待っているか・まだつながらないだけ
  if (state !== "ok") return { text: via === "blocked" ? t(VIA.blocked) : null, warn: false };
  return { text: t(VIA[via]), warn: via === "direct" };
}

export function openRelayStatus() {
  const active = useActiveRelays.getState().urls;
  const urls = active.length > 0 ? active : (ndk.explicitRelayUrls ?? []);
  const states = urls.map((u) => ({ url: u, state: stateOf(u) }));
  const off = states.filter((s) => s.state !== "ok").length;
  const ok = states.length - off;
  const tor = useTorStore.getState().status;
  const torLine = !tor.enabled
    ? []
    : [
        {
          label: tor.phase === "connected" ? t("Tor でつながっています") : tor.phase === "failed" ? t("Tor につながりません") : t("Tor につないでいます…（{n}%）", { n: tor.progress }),
          icon: "onion" as const,
          tone: tor.phase === "failed" || useTorStore.getState().leak ? ("hot" as const) : ("accent" as const),
          hint: tor.phase === "connected" ? t("リレーとの通信は、すべて Tor を通っています") : t("Tor につながるまで、リレーにはつなぎません"),
          onPress: () => router.push({ pathname: "/settings", params: { section: "tor" } }),
        },
      ];
  openSheet({
    title: t("リレー {ok} / {all} につながっています", { ok, all: states.length }),
    items: [
      ...torLine,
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
      ...states.map((s) => {
        const via = viaOf(s.url, s.state);
        return {
        label: hostOf(s.url),
        icon: s.state === "ok" ? ("check" as const) : s.state === "trying" ? ("repost" as const) : ("close" as const),
        tone: via.warn ? ("hot" as const) : s.state === "ok" ? ("accent" as const) : ("sub" as const),
        hint: via.text ? `${t(HINT[s.state])} · ${via.text}` : t(HINT[s.state]),
        onPress: () => {
          if (s.state === "ok") return;
          reviveRelays(true);
          toast(t("{relay} につなぎ直しています…", { relay: hostOf(s.url) }));
        },
        };
      }),
      { label: t("リレーの設定"), icon: "gear" as const, onPress: () => router.push({ pathname: "/settings", params: { section: "relays" } }) },
    ],
  });
}
