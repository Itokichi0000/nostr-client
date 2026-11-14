// nsite（Nostr に置かれた Web サイト）の一覧。「フォロー」の人のサイトと、つながっているリレーにある「みんな」のサイトを切り替え、言葉でしぼれる。
// /web の画面（パソコンの左のメニュー・スマホのメニューの「Web」）で使う
import { useFollows, useProfileValue, useUserProfilesStore } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { Image } from "expo-image";
import { memo, useEffect, useMemo, useState } from "react";
import { FlatList, Pressable, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { feedback } from "@/lib/feedback";
import { cleanName, displayName, relativeTime } from "@/lib/format";
import { isMediaUrl } from "@/lib/mediaUrl";
import { watchPreview, type LinkPreview } from "@/lib/ogp";
import { usePrefs } from "@/lib/prefs";
import { useAccount } from "@/nostr/account";
import { useMutedPubkeys } from "@/nostr/mute";
import { siteArt, siteId, siteMix, useNsites, type Site } from "@/nostr/nsite";
import { t } from "@/i18n";

export function siteName(site: Site, author: string): string {
  const title = site.title && !/^[0-9a-f]{32,}$/i.test(site.title) ? site.title : undefined;
  return title ?? (site.d ? site.d : t("{name} のサイト", { name: author }));
}

/** 名前から決まる色（表紙・アイコンのない サイトでも、見分けがつくように） */
function hueOf(key: string): number {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) % 360;
  return h;
}

const clean = (v: string | undefined, max: number) => {
  const t = v ? cleanName(v).replace(/\s+/g, " ").trim().slice(0, max) : "";
  // ハッシュ（16 進数の長い並び）だけの題は、題として読めないので使わない
  return t && !/^[0-9a-f]{32,}$/i.test(t) ? t : undefined;
};

/** 表紙の画像がないときの絵：名前から決まる色のグラデーションに、頭文字とドメイン */
function MadeCover({ name, hue }: { name: string; hue: number }) {
  return (
    <View
      className="flex-1 items-center justify-center"
      style={{ experimental_backgroundImage: `linear-gradient(135deg, hsl(${hue}, 72%, 64%), hsl(${(hue + 50) % 360}, 68%, 46%))`, backgroundColor: `hsl(${hue}, 70%, 55%)` }}
    >
      <Txt round className="text-[56px] leading-[64px]" style={{ color: "rgba(255,255,255,0.92)" }}>
        {[...name.trim()][0]?.toUpperCase() ?? "?"}
      </Txt>
    </View>
  );
}

/** サイトのアイコン（ファイルにあれば。なければ頭文字） */
function SiteIcon({ icon, name, hue }: { icon?: string; name: string; hue: number }) {
  const [failed, setFailed] = useState(false);
  return (
    <View className="h-[48px] w-[48px] items-center justify-center overflow-hidden rounded-[14px] border-[3px] border-panel bg-panel" style={{ boxShadow: "0 2px 8px rgba(30,20,50,0.12)" }}>
      {icon && !failed ? (
        <Image source={icon} style={{ width: 42, height: 42 }} contentFit="contain" transition={0} onError={() => setFailed(true)} />
      ) : (
        <View className="h-full w-full items-center justify-center" style={{ backgroundColor: `hsl(${hue}, 70%, 55%)` }}>
          <Txt round className="text-[20px]" style={{ color: "#fff" }}>
            {[...name.trim()][0]?.toUpperCase() ?? "?"}
          </Txt>
        </View>
      )}
    </View>
  );
}

/**
 * サイトのカード。表紙（サイトの og:image か、ファイルの中の表紙らしい画像。なければ色の絵）・アイコン・題・説明・作った人。
 * 題や画像のないサイトは、画面に出ているあいだだけサイトの <head> を読みに行く（設定の「リンクのプレビュー」がオンのとき）
 */
const SiteCard = memo(function SiteCard({ site, visible }: { site: Site; visible: boolean }) {
  const profile = useProfileValue(site.pubkey);
  const author = displayName(profile, site.pubkey);
  const previews = usePrefs((p) => p.linkPreviews);
  const [meta, setMeta] = useState<LinkPreview | null>(null);
  const [coverFailed, setCoverFailed] = useState(false);
  const art = useMemo(() => siteArt(site), [site]);
  const mix = useMemo(() => siteMix(site), [site]);
  const wantMeta = previews && visible && (!clean(site.title, 80) || !art.cover);
  useEffect(() => {
    if (!wantMeta) return;
    return watchPreview(site.url, (p) => setMeta(p));
  }, [wantMeta, site.url]);
  const hue = hueOf(site.key);
  const name = clean(site.title, 80) ?? clean(meta?.title, 80) ?? siteName(site, author);
  const description = site.description ?? clean(meta?.description, 200);
  const metaImage = meta?.image && isMediaUrl(meta.image) ? meta.image : undefined;
  const cover = previews && !coverFailed ? (metaImage ?? art.cover) : undefined;
  const host = site.url.replace(/^https:\/\//, "").replace(/\/$/, "");
  const tags = [mix.app ? t("アプリ") : null, mix.pages > 1 ? t("{n} ページ", { n: mix.pages }) : null, mix.images > 0 ? t("画像 {n}", { n: mix.images }) : null].filter(Boolean);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={t("サイト：{name}（{author}）", { name, author }) + (description ? t("。{text}", { text: description }) : "")}
      onPress={() => {
        feedback.tap();
        router.push(`/site/${encodeURIComponent(siteId(site))}`);
      }}
      style={({ pressed }) => ({ opacity: pressed ? 0.8 : 1, transform: [{ scale: pressed ? 0.99 : 1 }], boxShadow: "0 2px 12px rgba(30,20,50,0.06)" })}
      className="flex-1 overflow-hidden rounded-[20px] border border-line bg-panel"
    >
      <View style={{ aspectRatio: 1.91 }} className="bg-chip">
        {cover ? (
          <Image source={cover} style={{ width: "100%", height: "100%" }} contentFit="cover" transition={150} onError={() => setCoverFailed(true)} />
        ) : (
          <MadeCover name={name} hue={hue} />
        )}
        <View className="absolute left-[10px] top-[10px] max-w-[80%] flex-row items-center gap-[4px] rounded-full px-[9px] py-[3px]" style={{ backgroundColor: "rgba(0,0,0,0.45)" }}>
          <Icon name="globe" size={11} color="#fff" />
          <Txt className="shrink text-[11px] font-bold" style={{ color: "#fff" }} numberOfLines={1}>
            {site.d ? `${site.d} · ` : ""}
            {author}
          </Txt>
        </View>
      </View>
      <View className="flex-row gap-[10px] px-[12px] pb-[12px]">
        <View style={{ marginTop: -24 }}>
          <SiteIcon icon={previews ? art.icon : undefined} name={name} hue={hue} />
        </View>
        <View className="flex-1 gap-[3px] pt-[8px]" style={{ minWidth: 0 }}>
          <View className="flex-row items-center gap-[6px]">
            <Txt round className="shrink text-[16px] leading-[21px]" numberOfLines={2}>
              {name}
            </Txt>
            <Icon name="external" size={14} tone="sub" />
          </View>
          {description ? (
            <Txt tone="sub" className="text-[13px] leading-[19px]" numberOfLines={2}>
              {description}
            </Txt>
          ) : null}
          {tags.length > 0 ? (
            <View className="flex-row flex-wrap gap-[4px] pt-[2px]">
              {tags.map((t) => (
                <View key={t} className="rounded-full bg-chip px-[7px] py-[1px]">
                  <Txt tone="sub" className="text-[10.5px] font-bold">
                    {t}
                  </Txt>
                </View>
              ))}
            </View>
          ) : null}
          <View className="flex-row items-center gap-[5px] pt-[3px]">
            <Avatar pubkey={site.pubkey} size={16} />
            <Txt tone="sub" className="flex-1 text-[11px]" numberOfLines={1}>
              {`${author} · ${t("{time}に更新", { time: relativeTime(site.updatedAt) })} · ${host.length > 40 ? `${host.slice(0, 18)}…${host.slice(-14)}` : host}`}
            </Txt>
          </View>
        </View>
      </View>
    </Pressable>
  );
});

type Scope = "follow" | "all";

const VIEWABILITY = { itemVisiblePercentThreshold: 10, minimumViewTime: 250 };

export function SiteList({ header }: { header?: React.ReactElement }) {
  const me = useAccount((s) => s.pubkey);
  const follows = useFollows();
  const [scope, setScope] = useState<Scope>("follow");
  const [query, setQuery] = useState("");
  const authors = useMemo(() => [...new Set([...(me ? [me] : []), ...follows])], [me, follows]);
  const { sites, loading } = useNsites(scope === "all" ? { kind: "all" } : { kind: "follow", authors });
  const muted = useMutedPubkeys();
  const profiles = useUserProfilesStore((s) => s.profiles);
  const q = query.trim().toLowerCase();
  // 広い列では 2 つずつ並べる
  const [width, setWidth] = useState(0);
  const cols = width >= 520 ? 2 : 1;
  // 画面に出ているカードだけが、サイトの題・画像を読みに行く
  const [visible, setVisible] = useState<Set<string>>(() => new Set());
  const [onViewable] = useState(() => ({ viewableItems }: { viewableItems: { item: Site }[] }) => {
    setVisible(new Set(viewableItems.map((v) => v.item.key)));
  });
  const shown = useMemo(
    () =>
      sites.filter((s) => {
        if (muted.has(s.pubkey)) return false;
        if (!q) return true;
        const hay = [s.title, s.description, s.d, displayName(profiles.get(s.pubkey), s.pubkey)].join(" ").toLowerCase();
        return hay.includes(q);
      }),
    [sites, muted, q, profiles],
  );

  const top = (
    <View>
      {header}
      <View className="gap-[10px] px-[12px] pb-[10px] pt-[4px]">
        <View className="flex-row gap-[6px]">
          {(
            [
              ["follow", t("フォローの人")],
              ["all", t("みんな")],
            ] as const
          ).map(([id, label]) => (
            <Button
              key={id}
              size="sm"
              label={label}
              variant={scope === id ? "selected" : "outline"}
              accessibilityState={{ selected: scope === id }}
              onPress={() => {
                if (scope !== id) feedback.tap();
                setScope(id);
              }}
            />
          ))}
        </View>
        <TextField value={query} onChangeText={setQuery} placeholder={t("サイトを探す（名前・説明・作った人）")} accessibilityLabel={t("サイトを探す")} returnKeyType="search" />
        <Txt tone="sub" className="text-[11.5px] leading-[17px]">
          {t("nsite は Nostr に置かれた Web サイトです。押すと開きます")}
        </Txt>
      </View>
    </View>
  );

  return (
    <FlatList
      key={`cols-${cols}`}
      data={shown}
      numColumns={cols}
      keyExtractor={(s) => s.key}
      ListHeaderComponent={top}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      contentContainerStyle={{ gap: 12, paddingBottom: 24 }}
      columnWrapperStyle={cols > 1 ? { gap: 12, paddingHorizontal: 12 } : undefined}
      keyboardShouldPersistTaps="handled"
      onViewableItemsChanged={onViewable}
      viewabilityConfig={VIEWABILITY}
      renderItem={({ item }) =>
        cols > 1 ? (
          <SiteCard site={item} visible={visible.has(item.key)} />
        ) : (
          <View className="px-[12px]">
            <SiteCard site={item} visible={visible.has(item.key)} />
          </View>
        )
      }
      ListEmptyComponent={
        loading ? (
          <SkeletonRows count={3} />
        ) : q ? (
          <EmptyState title={t("見つかりませんでした")} body={t("「{q}」に合うサイトはありません", { q: query.trim() })} />
        ) : scope === "follow" ? (
          <EmptyState
            title={t("フォローの人のサイトはまだありません")}
            body={t("nsite を公開している人をフォローすると、ここに並びます")}
            action={{ label: t("みんなのサイトを見る"), icon: "globe", onPress: () => setScope("all") }}
          />
        ) : (
          <EmptyState title={t("サイトが見つかりませんでした")} body={t("つながっているリレーに、nsite のサイトがありません")} />
        )
      }
    />
  );
}
