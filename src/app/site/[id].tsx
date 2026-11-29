// nsite（Nostr に置かれた Web サイト）を 1 つ開く。Web 版はこの画面の中に開き、iPhone 版はブラウザで開く。
// Web 版でも、リンクを開いただけでは読み込まない（押してから。だれでもサイトを置けるので、
// アプリの画面のふりをした「鍵を入れて」というページを、いきなり出さないように）。開いているあいだは、ほかの人のサイトだと出し続ける
// id は「kind:公開鍵:名前」（名前はいちばん上のサイトなら空）
import { useProfileValue } from "@nostr-dev-kit/react";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { canEmbedSite, SiteFrame } from "@/components/web/SiteFrame";
import { siteName } from "@/components/web/SiteList";
import { Window } from "@/components/Window";
import { displayName, relativeTime } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { openUrl } from "@/lib/openUrl";
import { shareText } from "@/lib/share";
import { resolveUrl } from "@/lib/urlParts";
import { NSITE_NAMED, NSITE_ROOT, useSite } from "@/nostr/nsite";
import { t } from "@/i18n";

function safeDecode(v: string): string {
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
}

export default function SiteScreen() {
  const { id = "" } = useLocalSearchParams<{ id: string }>();
  // expo-router が読み終えた値。壊れた %XX が残っていても落ちないよう、読めなければそのまま使う
  const [k, pubkey = "", d = ""] = safeDecode(id).split(":");
  const kind = Number(k) === NSITE_NAMED ? NSITE_NAMED : NSITE_ROOT;
  const { site, loading } = useSite(kind, pubkey, d);
  const profile = useProfileValue(pubkey);
  const author = displayName(profile, pubkey);
  const [showFiles, setShowFiles] = useState(!canEmbedSite);
  /** 押して開いたサイトの URL（ほかのサイトに変わったら、また押してから開く） */
  const [allowedUrl, setAllowedUrl] = useState<string | null>(null);
  const title = site ? siteName(site, author) : "Web";

  return (
    <ScreenFrame>
      <Window title={title} onClose={goBack}>
        {!site ? (
          loading ? (
            <SkeletonRows count={3} />
          ) : (
            <EmptyState title={t("サイトが見つかりませんでした")} body={t("消されたか、つながっているリレーにありません")} />
          )
        ) : (
          <View className="flex-1">
            <View className="gap-[8px] border-b border-line px-[14px] py-[10px]">
              <View className="flex-row items-center gap-[10px]">
                <Pressable accessibilityRole="link" accessibilityLabel={t("{name} のプロフィール", { name: author })} onPress={() => router.push(`/user/${pubkey}`)} className="flex-1 flex-row items-center gap-[8px]">
                  <Avatar pubkey={pubkey} size={28} />
                  <View className="flex-1">
                    <Txt className="text-[13px] font-bold" numberOfLines={1}>
                      {author}
                    </Txt>
                    <Txt tone="sub" className="text-[11px]" numberOfLines={1}>
                      {t("{time}に更新", { time: relativeTime(site.updatedAt) }) + (site.files > 0 ? t(" · {n} ファイル", { n: site.files }) : "")}
                    </Txt>
                  </View>
                </Pressable>
                <Button size="sm" icon="external" label={t("ブラウザで開く")} onPress={() => openUrl(site.url)} />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("サイトの URL を共有")}
                  hitSlop={8}
                  onPress={() => void shareText(title, site.url)}
                  className="h-[32px] w-[32px] items-center justify-center rounded-full bg-chip"
                >
                  <Icon name="share" size={16} tone="fg" />
                </Pressable>
              </View>
              {site.description ? (
                <Txt className="text-[13px] leading-[19px]" numberOfLines={showFiles ? undefined : 2}>
                  {site.description}
                </Txt>
              ) : null}
              {site.paths.length > 0 && canEmbedSite ? (
                <Pressable accessibilityRole="button" accessibilityState={{ expanded: showFiles }} onPress={() => setShowFiles((v) => !v)}>
                  <Txt tone="accent" className="text-[12px] font-bold">
                    {showFiles ? t("ファイルの一覧を閉じる") : t("ファイルの一覧（{n}）", { n: site.files })}
                  </Txt>
                </Pressable>
              ) : null}
            </View>
            {showFiles && site.paths.length > 0 ? (
              <ScrollView style={canEmbedSite ? { maxHeight: 180 } : undefined} contentContainerStyle={{ paddingHorizontal: 14, paddingVertical: 8, gap: 4 }} className="border-b border-line">
                {site.paths.map((p) => (
                  <Pressable key={p} accessibilityRole="link" onPress={() => {
                      const to = resolveUrl(p.replace(/^\//, ""), site.url);
                      if (to) openUrl(to);
                    }}>
                    <Txt tone="sub" className="text-[12px]" numberOfLines={1}>
                      {p}
                    </Txt>
                  </Pressable>
                ))}
              </ScrollView>
            ) : null}
            {canEmbedSite && allowedUrl === site.url ? (
              <View className="flex-1">
                <View accessibilityRole="alert" className="flex-row items-center gap-[8px] border-b border-line bg-chip px-[14px] py-[6px]">
                  <Icon name="globe" size={14} tone="sub" />
                  <Txt tone="hot" className="flex-1 text-[12px] font-bold leading-[17px]">
                    {t("ほかの人のサイト（{host}）です。ここに秘密鍵（nsec）やパスワードを入れないでください", { host: site.url.replace(/^https:\/\//, "").replace(/\/.*$/, "") })}
                  </Txt>
                  <Pressable accessibilityRole="button" hitSlop={8} onPress={() => setAllowedUrl(null)}>
                    <Txt tone="accent" className="text-[12px] font-bold">
                      {t("閉じる")}
                    </Txt>
                  </Pressable>
                </View>
                <SiteFrame url={site.url} title={title} />
              </View>
            ) : canEmbedSite ? (
              <View className="items-center gap-[10px] p-[24px]">
                <Txt tone="sub" className="text-center text-[13px] leading-[20px]">
                  {site.url.replace(/^https:\/\//, "")}
                </Txt>
                <Txt tone="hot" className="text-center text-[12px] leading-[18px]">
                  {t("ほかの人が作ったサイトです。Noroshi の画面ではないので、秘密鍵（nsec）やパスワードを入れないでください")}
                </Txt>
                <Button variant="primary" icon="globe" label={t("ここでサイトを表示")} onPress={() => setAllowedUrl(site.url)} />
              </View>
            ) : (
              <View className="items-center gap-[10px] p-[24px]">
                <Txt tone="sub" className="text-center text-[13px] leading-[20px]">
                  {site.url.replace(/^https:\/\//, "")}
                </Txt>
                <Button variant="primary" icon="globe" label={t("サイトを開く")} onPress={() => openUrl(site.url)} />
              </View>
            )}
          </View>
        )}
      </Window>
    </ScreenFrame>
  );
}
