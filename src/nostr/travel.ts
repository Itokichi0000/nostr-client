// 旅のモード（Noroshi Travel）。街を選ぶと、その街のもの（位置つきの投稿・イベント・Bitcoin で払えるお店）をまとめて出す。
//   - 位置つきの投稿・イベントは g タグ（geohash）で探す（NIP-52 と同じ。投稿に場所を付けるのは本人が選んだときだけ）
//   - お店は BTC Map（api.btcmap.org）。店に Nostr のアカウント（npub）が書いてあれば、その店の投稿も出す
// 位置は、街を選ぶ・「いまの場所」を押したときにだけ使い、端末の外には出さない（BTC Map に街の座標を聞くとき以外）
import { nip19 } from "@nostr-dev-kit/ndk";
import { create } from "zustand";

import { CITIES, type City } from "@/config/cities";
import { decodeGeohash, encodeGeohash } from "@/lib/geohash";
import { kv } from "@/lib/kv";

const KEY = "noroshi.travel.v1";

type TravelState = { city: City | null };

function load(): TravelState {
  try {
    const v = JSON.parse(kv.getItem(KEY) ?? "null") as City | null;
    if (v && typeof v.lat === "number" && typeof v.lon === "number" && typeof v.name === "string") return { city: v };
  } catch {
    // はじめて
  }
  return { city: null };
}

export const useTravel = create<TravelState>()(() => load());

export function setTravelCity(city: City | null) {
  useTravel.setState({ city });
  if (city) kv.setItem(KEY, JSON.stringify(city));
  else kv.removeItem(KEY);
}

export const cityById = (id: string) => CITIES.find((c) => c.id === id) ?? null;

/** いまの場所の、いちばん近い街（なければ「いまの場所」という街にする） */
export function cityNear(lat: number, lon: number): City {
  // 座標は 2 桁に丸める（約 1km）。端末の外には出さないが、細かすぎる位置を覚えておかない
  const r = (x: number) => Math.round(x * 100) / 100;
  let best: City | null = null;
  let bestD = Infinity;
  for (const c of CITIES) {
    const d = Math.hypot(c.lat - lat, (c.lon - lon) * Math.cos((lat * Math.PI) / 180));
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  // 0.3 度（約 30km）以内なら、その街
  if (best && bestD < 0.3) return best;
  return { id: "here", name: "いまの場所", country: "", lat: r(lat), lon: r(lon) };
}

/** 街の範囲の geohash（真ん中と、そのまわり）。4 文字（約 40km）と 5 文字（約 5km） */
export function cityGeohashes(c: { lat: number; lon: number }): string[] {
  const out = new Set<string>();
  const add = (p: number, dLat: number, dLon: number) => {
    for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1]) out.add(encodeGeohash(c.lat + a * dLat, c.lon + b * dLon, p));
  };
  add(4, 0.17, 0.34);
  add(5, 0.04, 0.04);
  return [...out];
}

/** g タグの値が街の中か（細かい geohash の投稿も拾う） */
export function inCity(c: { lat: number; lon: number }, hashes: string[], tags: string[][]): boolean {
  const gs = tags.filter((t) => t[0] === "g" && t[1]).map((t) => t[1].toLowerCase());
  if (gs.some((g) => hashes.includes(g))) return true;
  // もっと細かい geohash だけが付いているときは、その場所が街の近く（25km 以内）か
  return gs.some((g) => {
    if (g.length < 4) return false;
    const p = decodeGeohash(g);
    return Math.hypot(p.lat - c.lat, (p.lon - c.lon) * Math.cos((c.lat * Math.PI) / 180)) < 0.25;
  });
}

// ─── BTC Map ─────────────────────────────────────────────

export type Merchant = {
  id: string;
  name: string;
  lat: number;
  lon: number;
  address?: string;
  website?: string;
  /** お店の Nostr のアカウント（BTC Map に書いてあるとき） */
  pubkey?: string;
  icon?: string;
};

export const BTCMAP_API = "https://api.btcmap.org";
const merchantCache = new Map<string, { at: number; list: Merchant[] }>();
const CACHE_MS = 30 * 60_000;

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

function pubkeyFrom(v: unknown): string | undefined {
  const s = str(v)?.replace(/^nostr:/, "");
  if (!s) return undefined;
  if (/^[0-9a-f]{64}$/.test(s)) return s;
  try {
    const d = nip19.decode(s);
    if (d.type === "npub") return d.data;
    if (d.type === "nprofile") return d.data.pubkey;
  } catch {
    // 読めない
  }
  return undefined;
}

/** BTC Map の返事（形が少し違っても読む）からお店を取り出す */
export function parseMerchants(json: unknown): Merchant[] {
  const list = Array.isArray(json) ? json : Array.isArray((json as { places?: unknown[] })?.places) ? (json as { places: unknown[] }).places : [];
  const out: Merchant[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const o = raw as Record<string, unknown>;
    const tags = (o.tags ?? (o.osm_json as Record<string, unknown> | undefined)?.tags ?? {}) as Record<string, unknown>;
    const lat = Number(o.lat ?? (o.osm_json as Record<string, unknown> | undefined)?.lat);
    const lon = Number(o.lon ?? (o.osm_json as Record<string, unknown> | undefined)?.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const name = str(o.name) ?? str(tags.name) ?? "名前のないお店";
    const nostrKey = Object.keys(o).find((k) => k.toLowerCase().includes("nostr")) ?? Object.keys(tags).find((k) => k.toLowerCase().includes("nostr"));
    const website = str(o.website) ?? str(tags.website) ?? str(tags["contact:website"]);
    out.push({
      id: String(o.id ?? `${lat},${lon}`),
      name: name.slice(0, 80),
      lat,
      lon,
      address: str(o.address)?.slice(0, 120),
      website: website && /^https?:\/\//.test(website) ? website : undefined,
      pubkey: nostrKey ? pubkeyFrom(o[nostrKey] ?? tags[nostrKey]) : undefined,
      icon: str(o.icon),
    });
  }
  return out;
}

/** 街のまわりのお店（BTC Map）。読めなかったら投げる */
export async function fetchMerchants(c: { lat: number; lon: number }, radiusKm = 15): Promise<Merchant[]> {
  const key = `${c.lat.toFixed(2)},${c.lon.toFixed(2)},${radiusKm}`;
  const hit = merchantCache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.list;
  const url = `${BTCMAP_API}/v4/places/search/?lat=${c.lat}&lon=${c.lon}&radius_km=${radiusKm}`;
  const res = await fetch(url, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`BTC Map が返事をしませんでした（${res.status}）`);
  const list = parseMerchants(await res.json());
  merchantCache.set(key, { at: Date.now(), list });
  return list;
}

export const merchantUrl = (m: Merchant) => `https://btcmap.org/merchant/${encodeURIComponent(m.id)}`;
