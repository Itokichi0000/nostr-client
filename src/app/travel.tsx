// 旅のモード：街を選ぶと、その街の位置つきの投稿・Bitcoin で払えるお店（BTC Map）・イベントの予定をまとめて出す
import { NDKKind } from "@nostr-dev-kit/ndk";
import { router } from "expo-router";
import { useEffect, useMemo, useState, type ReactElement } from "react";
import { FlatList, Pressable, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Icon } from "@/components/icons/Icon";
import { CalendarCard } from "@/components/note/AddressableCards";
import { NoteList } from "@/components/NoteList";
import { toast } from "@/components/overlay/Toast";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { CITIES, type City } from "@/config/cities";
import { useNow } from "@/lib/clock";
import { feedback } from "@/lib/feedback";
import { distanceKm } from "@/lib/geohash";
import { canLocate, currentPosition } from "@/lib/location";
import { goBack } from "@/lib/nav";
import { openUrl } from "@/lib/openUrl";
import { useAccount, useCanSign } from "@/nostr/account";
import { useAddressables } from "@/nostr/addressable";
import { DATE_EVENT, parseCalendar, TIME_EVENT } from "@/nostr/calendar";
import { setStatus } from "@/nostr/status";
import { cityGeohashes, cityNear, fetchMerchants, inCity, merchantUrl, setTravelCity, useTravel, type Merchant } from "@/nostr/travel";
import { useNoteFeed } from "@/nostr/useNoteFeed";

type Tab = "notes" | "shops" | "events";
const TABS: { id: Tab; label: string; icon: "flame" | "bitcoin" | "calendar" }[] = [
  { id: "notes", label: "投稿", icon: "flame" },
  { id: "shops", label: "お店", icon: "bitcoin" },
  { id: "events", label: "イベント", icon: "calendar" },
];

function CityPicker({ current, onPick }: { current: City | null; onPick: (c: City) => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <View className="gap-[8px]">
      <View className="flex-row flex-wrap gap-[6px]">
        {canLocate() ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="いまの場所を使う"
            disabled={busy}
            onPress={async () => {
              setBusy(true);
              try {
                const p = await currentPosition();
                onPick(cityNear(p.lat, p.lon));
              } catch (e) {
                toast(e instanceof Error ? e.message : String(e), "error");
              } finally {
                setBusy(false);
              }
            }}
            className="flex-row items-center gap-[4px] rounded-full bg-accent px-[12px] py-[6px]"
            style={{ opacity: busy ? 0.6 : 1 }}
          >
            <Icon name="pin" size={13} tone="panel" />
            <Txt tone="panel" className="text-[12.5px] font-bold">
              {busy ? "さがしています…" : "いまの場所"}
            </Txt>
          </Pressable>
        ) : null}
        {CITIES.map((c) => (
          <Pressable
            key={c.id}
            accessibilityRole="button"
            accessibilityState={{ selected: current?.id === c.id }}
            accessibilityLabel={`${c.name}（${c.country}）`}
            onPress={() => onPick(c)}
            className={`rounded-full px-[11px] py-[6px] ${current?.id === c.id ? "bg-soft" : "bg-chip"}`}
          >
            <Txt tone={current?.id === c.id ? "accent" : "fg"} className="text-[12.5px] font-bold">
              {c.name}
            </Txt>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

function MerchantRow({ m, from }: { m: Merchant; from: City }) {
  const km = distanceKm(from, m);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${m.name}。BTC Map で開く`}
      onPress={() => openUrl(merchantUrl(m))}
      className="flex-row items-center gap-[10px] rounded-[16px] border border-line bg-panel px-[12px] py-[10px]"
      style={({ pressed }) => ({ opacity: pressed ? 0.8 : 1 })}
    >
      <View className="h-[36px] w-[36px] items-center justify-center rounded-full bg-soft">
        <Icon name="bitcoin" size={18} tone="accent" />
      </View>
      <View className="flex-1 gap-[2px]">
        <Txt className="text-[14.5px] font-bold" numberOfLines={1}>
          {m.name}
        </Txt>
        <Txt tone="sub" className="text-[12px]" numberOfLines={1}>
          {km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`}
          {m.address ? ` · ${m.address}` : ""}
        </Txt>
      </View>
      {m.pubkey ? (
        <Pressable accessibilityRole="link" accessibilityLabel={`${m.name} の Nostr を開く`} hitSlop={6} onPress={() => router.push(`/user/${m.pubkey}`)}>
          <Avatar pubkey={m.pubkey} size={30} border="accent" />
        </Pressable>
      ) : (
        <Icon name="external" size={14} tone="sub" />
      )}
    </Pressable>
  );
}

function Shops({ city, header }: { city: City; header: ReactElement }) {
  const [st, setSt] = useState<{ key: string; list?: Merchant[]; error?: string }>({ key: "" });
  const key = `${city.lat},${city.lon}`;
  useEffect(() => {
    let alive = true;
    fetchMerchants(city)
      .then((list) => alive && setSt({ key, list: list.sort((a, b) => distanceKm(city, a) - distanceKm(city, b)).slice(0, 200) }))
      .catch((e) => alive && setSt({ key, error: e instanceof Error ? e.message : String(e) }));
    return () => {
      alive = false;
    };
  }, [city, key]);
  const cur = st.key === key ? st : { key };
  // Nostr のアカウントがあるお店を先に
  const list = useMemo(() => (cur.list ? [...cur.list.filter((m) => m.pubkey), ...cur.list.filter((m) => !m.pubkey)] : []), [cur.list]);
  return (
    <FlatList
      data={list}
      keyExtractor={(m) => m.id}
      contentContainerStyle={{ padding: 14, gap: 8 }}
      ListHeaderComponent={header}
      renderItem={({ item }) => <MerchantRow m={item} from={city} />}
      ListEmptyComponent={
        cur.error ? (
          <EmptyState title="お店を読めませんでした" body={cur.error} action={{ label: "BTC Map で見る", icon: "external", onPress: () => openUrl(`https://btcmap.org/map#13/${city.lat}/${city.lon}`) }} />
        ) : cur.list ? (
          <EmptyState title="近くに Bitcoin で払えるお店が見つかりません" body="BTC Map にまだ載っていないのかもしれません" />
        ) : (
          <SkeletonRows count={4} />
        )
      }
    />
  );
}

function Events({ city, hashes, header }: { city: City; hashes: string[]; header: ReactElement }) {
  const filters = useMemo(() => [{ kinds: [DATE_EVENT, TIME_EVENT], "#g": hashes, limit: 100 }], [hashes]);
  const { events, loading } = useAddressables(filters, `travel-events:${hashes.join(",")}`);
  const now = useNow();
  const list = useMemo(
    () =>
      events
        .map((e) => ({ e, info: parseCalendar(e) }))
        .filter((x) => x.info && (x.info.end ?? x.info.start + 86400) > now)
        .sort((a, b) => a.info!.start - b.info!.start)
        .map((x) => x.e),
    [events, now],
  );
  return (
    <FlatList
      data={list}
      keyExtractor={(e) => e.id}
      contentContainerStyle={{ padding: 14, gap: 12 }}
      ListHeaderComponent={header}
      renderItem={({ item }) => <CalendarCard event={item} />}
      ListEmptyComponent={loading ? <SkeletonRows count={3} /> : <EmptyState title={`${city.name}のこれからの予定はありません`} body="場所（g タグ）の付いた予定だけが出ます" />}
    />
  );
}

export default function TravelScreen() {
  const city = useTravel((s) => s.city);
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const [tab, setTab] = useState<Tab>("notes");
  const [picking, setPicking] = useState(!city);
  const hashes = useMemo(() => (city ? cityGeohashes(city) : []), [city]);
  const feed = useNoteFeed(city ? { kinds: [NDKKind.Text], "#g": hashes } : null, `travel:${hashes.join(",")}`);
  const only = useMemo(() => (city ? (e: { tags: string[][] }) => inCity(city, hashes, e.tags) : undefined), [city, hashes]);

  const pick = (c: City) => {
    feedback.tap();
    setTravelCity(c);
    setPicking(false);
  };

  const announce = async () => {
    if (!city || !me) return;
    if (!canSign) {
      toast("合図は署名方式でログインすると出せます", "error");
      return;
    }
    try {
      await setStatus(me, `📍 ${city.name}にいます`, 24);
      feedback.sent();
      toast(`「${city.name}にいます」を 24 時間出しました`);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
    }
  };

  const header = (
    <View className="gap-[12px] pb-[12px]">
      {city && !picking ? (
        <View className="gap-[10px] rounded-[20px] bg-soft px-[14px] py-[12px]">
          <View className="flex-row items-center gap-[8px]">
            <Icon name="pin" size={18} tone="accent" />
            <View className="flex-1">
              <Txt className="text-[18px] font-extrabold" numberOfLines={1}>
                {city.name}
              </Txt>
              {city.country ? (
                <Txt tone="sub" className="text-[12px]">
                  {city.country}
                </Txt>
              ) : null}
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="街を変える" onPress={() => setPicking(true)} className="rounded-full bg-panel px-[12px] py-[6px]">
              <Txt tone="accent" className="text-[12.5px] font-bold">
                街を変える
              </Txt>
            </Pressable>
          </View>
          <View className="flex-row flex-wrap gap-[6px]">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="この街にいると合図する"
              onPress={() => void announce()}
              className="flex-row items-center gap-[4px] rounded-full bg-accent px-[12px] py-[6px]"
            >
              <Icon name="flame" size={13} tone="panel" />
              <Txt tone="panel" className="text-[12.5px] font-bold">
                ここにいると合図
              </Txt>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="この街から投稿する"
              onPress={() => router.push({ pathname: "/compose", params: { geo: `${city.lat},${city.lon}` } })}
              className="flex-row items-center gap-[4px] rounded-full bg-panel px-[12px] py-[6px]"
            >
              <Icon name="pencil" size={13} tone="accent" />
              <Txt tone="accent" className="text-[12.5px] font-bold">
                ここから投稿
              </Txt>
            </Pressable>
          </View>
        </View>
      ) : (
        <View className="gap-[8px]">
          <Txt tone="sub" className="text-[12.5px] leading-[19px]">
            行く街・いる街を選ぶと、その街の投稿・Bitcoin で払えるお店（BTC Map）・イベントが見られます。場所はこの端末の中だけで使います
          </Txt>
          <CityPicker current={city} onPick={pick} />
        </View>
      )}
      {city ? (
        <View className="flex-row gap-[6px]" accessibilityRole="tablist">
          {TABS.map((t) => (
            <Pressable
              key={t.id}
              accessibilityRole="tab"
              accessibilityState={{ selected: tab === t.id }}
              accessibilityLabel={t.label}
              onPress={() => setTab(t.id)}
              className={`flex-row items-center gap-[4px] rounded-full px-[13px] py-[7px] ${tab === t.id ? "bg-accent" : "bg-chip"}`}
            >
              <Icon name={t.icon} size={13} tone={tab === t.id ? "panel" : "sub"} />
              <Txt tone={tab === t.id ? "panel" : "fg"} className="text-[13px] font-bold">
                {t.label}
              </Txt>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );

  return (
    <ScreenFrame>
      <Window title="旅のモード" onClose={goBack}>
        {!city ? (
          <FlatList data={[]} renderItem={null} contentContainerStyle={{ padding: 14 }} ListHeaderComponent={header} />
        ) : tab === "shops" ? (
          <Shops city={city} header={header} />
        ) : tab === "events" ? (
          <Events city={city} hashes={hashes} header={header} />
        ) : (
          <NoteList feed={feed} only={only} header={<View className="px-[14px] pt-[14px]">{header}</View>} emptyText={`${city.name}の場所つきの投稿はまだありません`} />
        )}
      </Window>
    </ScreenFrame>
  );
}
