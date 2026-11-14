// 投稿の「⋯」→「そのほか…」→「リレーと中身…」：どのリレーにあるか・ほかのリレーにも送る・中身（JSON）を見る。
// Amethyst の「ブロードキャスト」「イベントを調べる」にあたるもの
import { NDKRelaySet, normalizeRelayUrl, type NDKEvent } from "@nostr-dev-kit/ndk";
import { router } from "expo-router";

import { DEV_RELAY_URL } from "@/config/relays";
import { feedback } from "@/lib/feedback";
import { usePrefs } from "@/lib/prefs";
import { remember } from "@/nostr/eventCache";
import { ndk } from "@/nostr/ndk";
import { publishFast, type Delivery } from "@/nostr/publishFast";
import { verified } from "@/nostr/sigQueue";
import { useActiveRelays } from "@/nostr/userRelays";
import { openSheet, type SheetItem } from "../overlay/ActionSheet";
import { toast } from "../overlay/Toast";
import { t } from "@/i18n";

const norm = (u: string) => {
  try {
    return normalizeRelayUrl(u);
  } catch {
    return u;
  }
};

/** 送り直す先：自分の使うリレー（このアプリのリレーと、自分のリレー一覧 NIP-65）。開発のときはテスト用リレー */
export function rebroadcastTargets(): string[] {
  if (usePrefs.getState().relayMode === "dev") return [norm(DEV_RELAY_URL)];
  return [...new Set(useActiveRelays.getState().urls.map(norm))];
}

/**
 * 署名済みのイベントを、自分の使うリレーにも送る（中身はそのまま。署名し直さない）。
 * 署名を確かめられないもの（偽物かもしれないもの）は送らない
 */
export async function rebroadcast(event: NDKEvent): Promise<Delivery> {
  if (!event.sig) throw new Error(t("署名のないイベントは送れません"));
  if (!(await verified(event))) throw new Error(t("署名を確かめられないので送りませんでした（偽の投稿かもしれません）"));
  const urls = rebroadcastTargets();
  if (urls.length === 0) throw new Error(t("送り先のリレーがありません。設定でリレーを確かめてください"));
  const { settled } = await publishFast(event, { relaySet: NDKRelaySet.fromRelayUrls(urls, ndk, false) });
  return settled;
}

/** 調べる画面を開く（取り直さずに使えるよう、手元のイベントをおぼえておく） */
export function openInspect(event: NDKEvent, tab: "relays" | "json") {
  remember(event);
  router.push({ pathname: "/inspect/[id]", params: { id: event.id, tab } });
}

/** 「ほかのリレーにも送る」を押したとき */
export function rebroadcastWithToast(event: NDKEvent) {
  feedback.press();
  toast(t("ほかのリレーにも送っています…"));
  rebroadcast(event)
    .then((d) => {
      feedback.sent();
      toast(t("{ok} / {all} のリレーに届きました", { ok: d.ok.length, all: d.targets.length }));
    })
    .catch((e: unknown) => {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    });
}

/** 「そのほか…」に足す 1 行。押すと 3 つの道具を出す */
export function eventToolsItem(event: NDKEvent): SheetItem {
  return {
    label: t("リレーと中身…"),
    icon: "server",
    hint: t("どのリレーにあるか・ほかのリレーにも送る・中身（JSON）"),
    onPress: () =>
      openSheet({
        title: t("リレーと中身"),
        items: [
          { label: t("どのリレーにあるか"), icon: "server", onPress: () => openInspect(event, "relays") },
          {
            label: t("ほかのリレーにも送る"),
            icon: "send",
            hint: t("自分の使うリレーに、この投稿をそのまま送ります（署名し直しません）"),
            onPress: () => rebroadcastWithToast(event),
          },
          { label: t("中身を見る（JSON）"), icon: "article", onPress: () => openInspect(event, "json") },
        ],
      }),
  };
}
