// リレーの情報（NIP-11）：名前・説明・運営者・対応している NIP・制限・料金。設定のリレーの行を押すと開く。
// ここから「このリレーを使わない」（NIP-51 kind 10006）にもできる
import { normalizeRelayUrl } from "@nostr-dev-kit/ndk";
import * as Clipboard from "expo-clipboard";
import { Image } from "expo-image";
import { useLocalSearchParams } from "expo-router";
import { useEffect, useState, type ReactNode } from "react";
import { ScrollView, View } from "react-native";

import { Button } from "@/components/Button";
import { Loading } from "@/components/Cursor";
import { Icon, type IconName } from "@/components/icons/Icon";
import { explainReadonly } from "@/components/note/noteMenu";
import { toast } from "@/components/overlay/Toast";
import { PersonRow } from "@/components/PersonRow";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Group, Note, useIsConnected } from "@/components/settings/parts";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { goBack } from "@/lib/nav";
import { openUrl } from "@/lib/openUrl";
import { useCanSign } from "@/nostr/account";
import { setRelayBlocked, useBlockedRelays } from "@/nostr/blockedRelays";
import { feeText, fetchRelayInfo, type RelayInfo, type RelayInfoResult } from "@/nostr/relayInfo";

/** よく使う NIP の、短い説明（知らない番号は番号だけ） */
const NIP_NAMES: Record<number, string> = {
  1: "基本",
  2: "フォロー",
  4: "古い DM",
  9: "削除",
  11: "リレーの情報",
  17: "DM",
  22: "コメント",
  23: "長い記事",
  29: "グループ",
  40: "期限つき",
  42: "認証",
  44: "暗号化",
  45: "数を聞く（COUNT）",
  50: "検索",
  51: "リスト",
  56: "通報",
  57: "Zap",
  59: "封筒（DM）",
  62: "アカウントを消す依頼",
  65: "リレー一覧",
  70: "本人だけが送れる投稿",
  77: "まとめて同期",
  86: "リレーの管理",
};

const norm = (u: string) => {
  try {
    return normalizeRelayUrl(u);
  } catch {
    return u;
  }
};

function Row({ icon, label, children }: { icon: IconName; label: string; children: ReactNode }) {
  return (
    <View className="flex-row items-start gap-[10px]">
      <View className="h-[26px] w-[26px] items-center justify-center rounded-full bg-soft">
        <Icon name={icon} size={14} tone="accent" />
      </View>
      <View className="flex-1 gap-[2px]">
        <Txt tone="sub" className="text-[11.5px]">
          {label}
        </Txt>
        {typeof children === "string" ? (
          <Txt className="text-[13.5px] leading-[19px]" selectable>
            {children}
          </Txt>
        ) : (
          children
        )}
      </View>
    </View>
  );
}

/** 制限・決まりを、やさしい言葉の行にする */
function limits(info: RelayInfo): string[] {
  const l = info.limitation;
  const out: string[] = [];
  if (l.authRequired) out.push("読み書きの前に認証（ログインの確かめ）が要ります");
  if (l.paymentRequired) out.push("使うのにお金（入会金・会費）が要ります");
  if (l.restrictedWrites) out.push("書きこめる人が決まっています（会員だけなど）");
  if (l.minPowDifficulty) out.push(`投稿に計算の印（PoW）が ${l.minPowDifficulty} 以上要ります`);
  if (l.maxContentLength) out.push(`本文は ${l.maxContentLength.toLocaleString("ja-JP")} 文字まで`);
  if (l.maxMessageLength) out.push(`1 つの送りものは ${Math.round(l.maxMessageLength / 1024).toLocaleString("ja-JP")} KB まで`);
  if (l.maxSubscriptions) out.push(`同時に読める数は ${l.maxSubscriptions} まで`);
  if (l.maxLimit) out.push(`1 回に返すのは ${l.maxLimit.toLocaleString("ja-JP")} 件まで`);
  if (l.createdAtLowerLimit) out.push(`${Math.round(l.createdAtLowerLimit / 86400).toLocaleString("ja-JP")} 日より古い時刻のものは受け取りません`);
  return out;
}

function InfoBody({ url, info }: { url: string; info: RelayInfo }) {
  const lines = limits(info);
  const fees = [
    ...info.fees.admission.map((f) => `入会：${feeText(f)}`),
    ...info.fees.subscription.map((f) => `会費：${feeText(f)}`),
    ...info.fees.publication.map((f) => `投稿：${feeText(f)}`),
  ];
  const links: { label: string; url: string }[] = [
    ...(info.paymentsUrl ? [{ label: "支払いのページ", url: info.paymentsUrl }] : []),
    ...(info.termsOfService ? [{ label: "利用規約", url: info.termsOfService }] : []),
    ...(info.privacyPolicy ? [{ label: "プライバシーポリシー", url: info.privacyPolicy }] : []),
    ...(info.postingPolicy ? [{ label: "投稿の決まり", url: info.postingPolicy }] : []),
  ];
  return (
    <>
      <Group title="このリレーについて" icon="server">
        <View className="flex-row items-center gap-[12px]">
          {info.icon ? (
            <Image source={{ uri: info.icon }} style={{ width: 48, height: 48, borderRadius: 14 }} contentFit="cover" accessibilityLabel="リレーのアイコン" />
          ) : (
            <View className="h-[48px] w-[48px] items-center justify-center rounded-[14px] bg-soft">
              <Icon name="server" size={22} tone="accent" />
            </View>
          )}
          <View className="flex-1 gap-[2px]">
            <Txt round className="text-[17px]" numberOfLines={2}>
              {info.name ?? url.replace(/^wss?:\/\//, "").replace(/\/$/, "")}
            </Txt>
            <Txt tone="sub" className="text-[12px]" numberOfLines={1} selectable>
              {url}
            </Txt>
          </View>
        </View>
        {info.description ? (
          <Txt className="text-[13.5px] leading-[20px]" selectable>
            {info.description}
          </Txt>
        ) : null}
        {info.software ? <Row icon="gear" label="ソフト">{`${info.software}${info.version ? `（${info.version}）` : ""}`}</Row> : null}
        {info.contact ? <Row icon="mail" label="連絡先">{info.contact}</Row> : null}
        {info.countries.length > 0 ? <Row icon="globe" label="置いている国">{info.countries.join("・")}</Row> : null}
        {info.languages.length > 0 ? <Row icon="translate" label="ことば">{info.languages.join("・")}</Row> : null}
      </Group>

      {info.pubkey ? (
        <Group title="運営している人" icon="user">
          <View className="-mx-[12px] overflow-hidden rounded-[14px]">
            <PersonRow pubkey={info.pubkey} />
          </View>
        </Group>
      ) : null}

      <Group title="決まり・制限" icon="sliders">
        {lines.length > 0 ? lines.map((l) => <Note key={l}>{`・${l}`}</Note>) : <Note>書いてある制限はありません。</Note>}
        {fees.length > 0 ? (
          <View className="gap-[4px] pt-[4px]">
            <Txt className="text-[13.5px] font-bold">料金</Txt>
            {fees.map((f) => (
              <Note key={f}>{`・${f}`}</Note>
            ))}
          </View>
        ) : null}
        {links.length > 0 ? (
          <View className="flex-row flex-wrap gap-[6px] pt-[4px]">
            {links.map((l) => (
              <Button key={l.label} size="sm" icon="external" label={l.label} onPress={() => openUrl(l.url)} />
            ))}
          </View>
        ) : null}
      </Group>

      <Group title={`対応している NIP（${info.supportedNips.length}）`} icon="list">
        {info.supportedNips.length > 0 ? (
          <View className="flex-row flex-wrap gap-[6px]" accessibilityLabel={`対応している NIP：${info.supportedNips.join("、")}`}>
            {info.supportedNips.map((n) => (
              <View key={n} className="rounded-full bg-chip px-[10px] py-[4px]">
                <Txt className="text-[12px]">
                  {`${String(n).padStart(2, "0")}${NIP_NAMES[n] ? ` ${NIP_NAMES[n]}` : ""}`}
                </Txt>
              </View>
            ))}
          </View>
        ) : (
          <Note>書いてありません。</Note>
        )}
      </Group>
    </>
  );
}

export default function RelayInfoScreen() {
  const params = useLocalSearchParams<{ url?: string }>();
  const raw = typeof params.url === "string" ? params.url.trim() : "";
  const url = /^wss?:\/\/[^\s]{1,500}$/i.test(raw) ? norm(raw) : "";
  const [result, setResult] = useState<{ url: string; r: RelayInfoResult } | null>(null);
  const isConnected = useIsConnected();
  const canSign = useCanSign();
  const blocked = useBlockedRelays((s) => s.urls.includes(url));
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!url) return;
    let alive = true;
    void fetchRelayInfo(url).then((r) => alive && setResult({ url, r }));
    return () => {
      alive = false;
    };
  }, [url]);

  const current = result && result.url === url ? result.r : null;

  const toggleBlock = () => {
    if (!canSign) return explainReadonly();
    const run = async () => {
      setBusy(true);
      try {
        await setRelayBlocked(url, !blocked);
        feedback.sent();
        toast(blocked ? "使わないリレーから外しました" : "このリレーにはこれから新しくつなぎません");
      } catch (e) {
        feedback.error();
        toast(e instanceof Error ? e.message : String(e), "error");
      } finally {
        setBusy(false);
      }
    };
    if (blocked) return void run();
    Alert.alert("このリレーを使わないようにしますか？", "使わないリレーの一覧（NIP-51）に入れて公開します。これから新しくはつながず、このアプリのリレーに入っていれば外します。いまつながっているものは、開き直すと外れます。", [
      { text: "やめる", style: "cancel" },
      { text: "使わない", style: "destructive", onPress: () => void run() },
    ]);
  };

  return (
    <ScreenFrame>
      <Window title="リレーの情報" onClose={goBack}>
        <ScrollView className="bg-page" contentContainerStyle={{ paddingTop: 12, paddingBottom: 28 }}>
          {!url ? (
            <View className="px-[16px]">
              <Note>リレーの URL（wss://…）が読み取れませんでした。</Note>
            </View>
          ) : (
            <>
              <Group title="つながり" icon="link">
                <View className="flex-row items-center gap-[8px]">
                  <View className={`h-[9px] w-[9px] rounded-full ${isConnected(url) ? "bg-[#3fb27f]" : "border border-sub"}`} />
                  <Txt className="flex-1 text-[13.5px]" numberOfLines={1} selectable>
                    {url}
                  </Txt>
                  <Txt tone="sub" className="text-[12px]">
                    {isConnected(url) ? "接続中" : "未接続"}
                  </Txt>
                </View>
                {blocked ? <Note tone="hot">使わないリレーに入っています（これから新しくはつなぎません）。</Note> : null}
                <View className="flex-row flex-wrap gap-[6px]">
                  <Button
                    size="sm"
                    icon="copy"
                    label="URL をコピー"
                    onPress={() => void Clipboard.setStringAsync(url).then(() => toast("コピーしました"))}
                  />
                  <Button
                    size="sm"
                    icon={blocked ? "check" : "close"}
                    label={busy ? "公開しています…" : blocked ? "使わないリレーから外す" : "このリレーを使わない"}
                    disabled={busy}
                    onPress={toggleBlock}
                  />
                </View>
              </Group>
              {!current ? (
                <Loading />
              ) : "info" in current ? (
                <InfoBody url={url} info={current.info} />
              ) : (
                <View className="px-[16px]">
                  <Note>
                    {current.error === "local"
                      ? "家の中・このパソコンのリレー（または wss:// でないもの）なので、情報を読みません。"
                      : "このリレーは情報（NIP-11）を返しませんでした。止まっているか、情報を出していないリレーです。"}
                  </Note>
                </View>
              )}
            </>
          )}
        </ScrollView>
      </Window>
    </ScreenFrame>
  );
}
