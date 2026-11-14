// プロフィールの編集：GitHub のアカウントとのつながり（NIP-39、kind 10011）。
// gist に証明の文を書いてもらい、その gist を読んで確かめてから公開する（確かめられないものは公開しない）
import * as Clipboard from "expo-clipboard";
import { useState } from "react";
import { View } from "react-native";

import { feedback } from "@/lib/feedback";
import { openUrl } from "@/lib/openUrl";
import { gistIdFrom, proofText, saveIdentity, useIdentities, verifyIdentity } from "@/nostr/identities";
import { Button } from "../Button";
import { toast } from "../overlay/Toast";
import { Txt } from "../Txt";
import { Field } from "./Field";
import { t } from "@/i18n";

export function IdentityEditor({ pubkey }: { pubkey: string }) {
  const list = useIdentities(pubkey);
  const current = list?.find((i) => i.platform === "github");
  const [user, setUser] = useState<string | null>(null);
  const [gist, setGist] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // 読み込み終わるまでは、いま公開しているものを出す（打ち始めたら打ったもの）
  const userVal = user ?? current?.identity ?? "";
  const gistVal = gist ?? current?.proof ?? "";
  const gistId = gistIdFrom(gistVal);
  const changed = userVal.trim() !== (current?.identity ?? "") || (gistId ?? "") !== (current?.proof ?? "");

  const save = async () => {
    const name = userVal.trim().replace(/^@/, "");
    setBusy(true);
    try {
      if (!name) {
        await saveIdentity(pubkey, "github", "", "");
        toast(t("GitHub とのつながりを外しました"));
      } else {
        if (!/^[A-Za-z0-9-]{1,39}$/.test(name)) throw new Error(t("GitHub のユーザー名を確かめてください"));
        if (!gistId) throw new Error(t("gist の URL を入れてください"));
        const ok = await verifyIdentity({ platform: "github", identity: name, proof: gistId }, pubkey);
        if (ok === null) throw new Error(t("GitHub に聞けませんでした。少し待ってからもう一度お試しください"));
        if (!ok) throw new Error(t("gist に証明の文が見つかりませんでした（gist の持ち主と、本文の npub を確かめてください）"));
        await saveIdentity(pubkey, "github", name, gistId);
        toast(t("GitHub とのつながりを確かめて、公開しました"));
      }
      feedback.sent();
      setUser(null);
      setGist(null);
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <View className="gap-[12px]">
      <Txt tone="sub" className="text-[12px] leading-[18px]">
        {t("GitHub の gist に、次の文を書いて公開してください。gist を読んで本人だと確かめられると、プロフィールに ✓ 付きで出ます（ほかの Nostr アプリにも伝わります）")}
      </Txt>
      <View className="gap-[8px] rounded-[12px] bg-chip px-[12px] py-[10px]">
        <Txt className="text-[12px] leading-[18px]" selectable>
          {proofText(pubkey)}
        </Txt>
        <View className="flex-row gap-[8px]">
          <Button size="sm" icon="copy" label={t("文をコピー")} onPress={() => void Clipboard.setStringAsync(proofText(pubkey)).then(() => toast(t("コピーしました")))} />
          <Button size="sm" icon="external" label={t("gist を開く")} onPress={() => openUrl("https://gist.github.com/")} />
        </View>
      </View>
      <Field label={t("GitHub のユーザー名")} value={userVal} onChange={setUser} initial={current?.identity} placeholder="octocat" autoCapitalize="none" />
      <Field
        label={t("gist の URL")}
        value={gistVal}
        onChange={setGist}
        initial={current?.proof}
        placeholder="https://gist.github.com/…"
        autoCapitalize="none"
        keyboardType="url"
        status={gistVal.trim() && !gistId ? { tone: "hot", text: t("gist の URL か id を入れてください") } : null}
      />
      <View className="flex-row justify-end">
        <Button
          size="sm"
          variant="primary"
          icon="check"
          label={busy ? t("確かめています…") : userVal.trim() ? t("確かめて公開") : t("つながりを外す")}
          disabled={busy || !changed || list === null}
          onPress={() => void save()}
        />
      </View>
    </View>
  );
}
