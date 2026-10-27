// 広場の決まりごと（画面の部品を持たない、計算だけのところ）。
// だれを広場に住まわせるか・どこを持ち場にするか・吹き出しに何を書くか・吹き出しが重ならないか。
// 届いたイベント 1 つで全員が動き回らないよう、前の結果を土台にして少しずつだけ変える
import type { NDKEvent } from "@nostr-dev-kit/ndk";

import { parseContent, type Segment } from "@/lib/content";

/** 歩く速さ（px / 秒）。ほかの人はゆっくり、自分は相手のところへ少し急いで */
export const WANDER_SPEED = 34;
export const SELF_SPEED = 150;
/** 持ち場から、ぶらぶら歩く距離 */
export const WANDER_RADIUS = 38;
/** 話しかけるときに、相手と離れて立つ距離 */
export const TALK_GAP = 50;
/** 広場のまわりの、人が歩かない縁（木の茂み） */
export const EDGE = 64;
/** 地面のドット 1 つの大きさ（px）。物の位置はこの倍数にそろえる */
export const TILE = 4;
const CELL = 124;

export type Point = { x: number; y: number };
export type Rect = { x: number; y: number; w: number; h: number };

export type World = {
  width: number;
  height: number;
  /** まんなかの石だたみの広場 */
  plaza: Rect;
  /** 木の板の床（敷物） */
  deck: Rect;
  /** 広場のまんなかの焚き火 */
  fire: Point;
  /** 話題ごとの小さな焚き火（2 つ目・3 つ目の話題） */
  topicFires: Point[];
  /** 大きな木（幹の根もと） */
  trees: Point[];
  /** 街灯・ベンチ */
  lamps: Point[];
  benches: Point[];
  /** 人の持ち場（広場のまんなかに近い順） */
  slots: Point[];
  /** 自分が最初に立つところ（焚き火の前） */
  start: Point;
};

const snap = (n: number) => Math.round(n / TILE) * TILE;
const snapPt = (p: Point): Point => ({ x: snap(p.x), y: snap(p.y) });
const inside = (p: Point, r: Rect, pad = 0) => p.x > r.x - pad && p.x < r.x + r.w + pad && p.y > r.y - pad && p.y < r.y + r.h + pad;

/**
 * 広場の大きさと置き物と持ち場。広く作り（スマホでは縦横にすべらせて歩き回る）、
 * 人の持ち場は、まんなかの石だたみに近いところから人数より少し多く取る（広いぶん、まばらにならないように）
 */
export function makeWorld(viewWidth: number, viewHeight: number, people: number): World {
  const width = snap(Math.max(viewWidth, 1600));
  const height = snap(Math.max(viewHeight, 1400));
  const cx = width / 2;
  const cy = height / 2;
  // 見本の絵のように：まんなかに石だたみ、その左上に木の床、石だたみの右上の角に大きな木
  const plaza = { x: snap(cx - 200), y: snap(cy - 150), w: 456, h: 344 };
  const deck = { x: snap(plaza.x - 252), y: snap(plaza.y - 156), w: 232, h: 176 };
  const fire = snapPt({ x: plaza.x + plaza.w / 2, y: plaza.y + plaza.h / 2 });
  const topicFires = [snapPt({ x: plaza.x - 120, y: plaza.y + plaza.h + 56 }), snapPt({ x: plaza.x + plaza.w + 140, y: fire.y + 70 })];
  const trees = [
    { x: plaza.x + plaza.w - 28, y: plaza.y + 52 },
    { x: deck.x - 90, y: deck.y + deck.h + 190 },
    { x: plaza.x + 150, y: plaza.y + plaza.h + 210 },
    { x: plaza.x + plaza.w + 250, y: plaza.y + plaza.h + 120 },
    { x: deck.x + 60, y: deck.y - 130 },
    { x: plaza.x + plaza.w + 120, y: plaza.y - 190 },
    { x: plaza.x + 180, y: deck.y - 110 },
    { x: deck.x - 200, y: deck.y + 40 },
    { x: plaza.x + plaza.w + 360, y: plaza.y + 60 },
    { x: plaza.x - 280, y: plaza.y + plaza.h + 300 },
  ]
    .filter((t) => t.x > EDGE + 40 && t.x < width - EDGE - 40 && t.y > EDGE + 80 && t.y < height - EDGE - 10)
    .map(snapPt);
  const lamps = [
    { x: plaza.x + 28, y: plaza.y + 40 },
    { x: plaza.x + 28, y: plaza.y + plaza.h - 16 },
    { x: plaza.x + plaza.w - 28, y: plaza.y + plaza.h - 16 },
  ].map(snapPt);
  const benches = [
    { x: fire.x - 110, y: fire.y - 80 },
    { x: fire.x + 60, y: fire.y - 96 },
  ].map(snapPt);
  const start = snapPt({ x: fire.x + 4, y: fire.y + 92 });
  const free: Point[] = [];
  for (let y = EDGE + 70; y < height - EDGE - 20; y += CELL * 0.86) {
    const row = Math.round(y / CELL);
    for (let x = EDGE + 50 + (row % 2 ? CELL / 2 : 0); x < width - EDGE - 40; x += CELL) {
      const p = snapPt({ x, y });
      // 焚き火・自分の立つところ・木・街灯・ベンチのまわりはあけておく
      if (dist(p, fire) < 100 || dist(p, start) < 70) continue;
      if (topicFires.some((f) => dist(p, f) < 64) || trees.some((t) => dist(p, { x: t.x, y: t.y - 30 }) < 96)) continue;
      if (lamps.some((l) => dist(p, l) < 44) || benches.some((b) => dist(p, b) < 50)) continue;
      free.push(p);
    }
  }
  // 焚き火に近いものから（石だたみと木の床の上は近いことにする）。広いぶん、まばらにならないように
  const score = (p: Point) => dist(p, fire) - (inside(p, plaza, 10) || inside(p, deck, 10) ? 90 : 0);
  const slots = free.sort((a, b2) => score(a) - score(b2)).slice(0, Math.max(people + 6, Math.ceil(people * 1.6)));
  return { width, height, plaza, deck, fire, topicFires, trees, lamps, benches, slots, start };
}

export const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** 種から決まる、くり返しのきく乱数（広場の木や花の置き場所） */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 広場で吹き出しにする投稿か（kind 1・コミュニティの投稿 1111・写真 20・投票 1068）。リポストは本人の発言ではないので除く */
const SPOKEN = new Set([1, 1111, 20, 1068]);
export const isSpoken = (e: NDKEvent) => SPOKEN.has(e.kind ?? -1) && !!e.pubkey;

export type Voice = { pubkey: string; posts: NDKEvent[]; latestAt: number };

/** 人ごとの最近の投稿（新しい順、5 つまで）。同じ人の投稿はその人のアバター 1 つにまとめる */
export function voicesOf(events: NDKEvent[], exclude: string | null): Map<string, Voice> {
  const out = new Map<string, Voice>();
  for (const e of events) {
    if (!isSpoken(e) || e.pubkey === exclude) continue;
    const v = out.get(e.pubkey) ?? { pubkey: e.pubkey, posts: [], latestAt: 0 };
    if (v.posts.length < 5 && !v.posts.some((p) => p.id === e.id)) v.posts.push(e);
    v.latestAt = Math.max(v.latestAt, e.created_at ?? 0);
    out.set(e.pubkey, v);
  }
  for (const v of out.values()) v.posts.sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0));
  return out;
}

/** 入れ替えは、この間をあけて 1 人ずつ（新着のたびに顔ぶれが変わらないように） */
export const SWAP_MS = 25_000;

/**
 * 広場に住む人を選ぶ。前にいた人は、投稿が手元にあるあいだは残す。あいている分は新しく話した人から入れる。
 * いっぱいのときは、いちばん長く黙っている人を、ずっと新しく話した人と 1 人だけ入れ替える（SWAP_MS ごと）
 */
export function pickResidents(
  prev: string[],
  latest: Map<string, number>,
  max: number,
  now: number,
  lastSwap: number,
  /** 入れ替えない人（いま話しかけている相手） */
  keep?: string | null,
): { list: string[]; swapped: boolean } {
  const list = prev.filter((p) => latest.has(p)).slice(0, max);
  const inList = new Set(list);
  const others = [...latest.entries()].filter(([p]) => !inList.has(p)).sort((a, b) => b[1] - a[1]);
  let i = 0;
  while (list.length < max && i < others.length) list.push(others[i++][0]);
  let swapped = false;
  if (i < others.length && list.length === max && now - lastSwap >= SWAP_MS) {
    let oldest = -1;
    for (let k = 0; k < list.length; k++) {
      if (list[k] === keep) continue;
      if (oldest < 0 || (latest.get(list[k]) ?? 0) < (latest.get(list[oldest]) ?? 0)) oldest = k;
    }
    const [pk, at] = others[i];
    // 10 分以上新しく話した人だけ入れ替える（ほとんど同じなら、いまの顔ぶれのまま）
    if (oldest >= 0 && at > (latest.get(list[oldest]) ?? 0) + 600) {
      list[oldest] = pk;
      swapped = true;
    }
  }
  return { list, swapped };
}

/**
 * 持ち場を決める。前の持ち場はそのまま。新しく来た人は、話題の焚き火があればその近く、なければ焚き火にいちばん近いあいているところ
 */
export function assignSlots(
  prev: Map<string, number>,
  residents: string[],
  slots: Point[],
  prefer?: Map<string, Point>,
): Map<string, number> {
  const out = new Map<string, number>();
  const used = new Set<number>();
  for (const p of residents) {
    const s = prev.get(p);
    if (s !== undefined && s < slots.length && !used.has(s)) {
      out.set(p, s);
      used.add(s);
    }
  }
  for (const p of residents) {
    if (out.has(p) || used.size >= slots.length) continue;
    const near = prefer?.get(p);
    let pick = -1;
    if (near) {
      let best = Infinity;
      slots.forEach((pt, k) => {
        const d = dist(pt, near);
        if (!used.has(k) && d < best) {
          best = d;
          pick = k;
        }
      });
    } else {
      // 持ち場は焚き火に近い順に並んでいるので、あいているうちのいちばん近いところ
      for (let k = 0; k < slots.length; k++) {
        if (!used.has(k)) {
          pick = k;
          break;
        }
      }
    }
    if (pick >= 0) {
      out.set(p, pick);
      used.add(pick);
    }
  }
  return out;
}

/** ぶらぶら歩く次の行き先（持ち場のまわり、広場の外に出ない） */
export function wanderTarget(home: Point, world: World, rand: () => number): Point {
  const a = rand() * Math.PI * 2;
  const r = WANDER_RADIUS * (0.35 + rand() * 0.65);
  return clampToGround({ x: home.x + Math.cos(a) * r, y: home.y + Math.sin(a) * r * 0.7 }, world);
}

export function clampToGround(p: Point, world: World): Point {
  return {
    x: Math.min(world.width - EDGE, Math.max(EDGE, p.x)),
    y: Math.min(world.height - EDGE, Math.max(EDGE + 60, p.y)),
  };
}

/** 歩く時間（ミリ秒） */
export const walkMs = (from: Point, to: Point, speed: number) => Math.round(Math.min(4000, Math.max(250, (dist(from, to) / speed) * 1000)));

/** 話しかけるときに自分が立つところ：相手の横（自分がいた側）。向かい合う */
export function talkSpot(self: Point, other: Point, world: World): Point {
  const side = self.x <= other.x ? -1 : 1;
  const spot = { x: other.x + side * TALK_GAP, y: other.y + 6 };
  // 広場の端で横に立てないときは、反対側に立つ
  if (spot.x < 40 || spot.x > world.width - 40) spot.x = other.x - side * TALK_GAP;
  return clampToGround(spot, world);
}

/** 話の輪：まんなかの人のまわりに、ほかの人を並べる（自分の立つところはあけておく） */
export function ringAround(center: Point, count: number, avoid: Point, world: World): Point[] {
  const base = Math.atan2(avoid.y - center.y, avoid.x - center.x);
  const out: Point[] = [];
  for (let i = 0; i < count; i++) {
    const a = base + ((i + 1) * Math.PI * 2) / (count + 1);
    out.push(clampToGround({ x: center.x + Math.cos(a) * 62, y: center.y + Math.sin(a) * 44 }, world));
  }
  return out;
}

/** 吹き出しの大きさ（重なりを数えるとき）と、頭の上からの高さ */
export const BUBBLE_W = 150;
export const BUBBLE_H = 52;
export const BUBBLE_LIFT = 74;

/**
 * 出す吹き出しを選ぶ：新しく話した人から順に、すでに出すと決めたものと重ならないものだけ。
 * 重なるもの・数を超えたものは、頭の上の小さな「…」にする
 */
export function chooseBubbles(items: { key: string; x: number; y: number; at: number; pinned?: boolean }[], max: number): Set<string> {
  const placed: { x: number; y: number }[] = [];
  const shown = new Set<string>();
  const order = [...items].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.at - a.at);
  for (const it of order) {
    if (shown.size >= max && !it.pinned) break;
    const hit = placed.some((p) => Math.abs(p.x - it.x) < BUBBLE_W * 0.92 && Math.abs(p.y - it.y) < BUBBLE_H + 6);
    if (hit && !it.pinned) continue;
    placed.push({ x: it.x, y: it.y });
    shown.add(it.key);
  }
  return shown;
}

export type BubbleText = {
  text: string;
  /** 1 枚目の画像（吹き出しに小さく出す） */
  image?: string;
  /** 返信（「↩」を付ける） */
  reply: boolean;
};

/** 吹き出しの短い文。URL・nostr: の参照・請求書は、読める短い印にする。全文は会話の画面で出す */
export function bubbleText(event: NDKEvent, nameOf: (pubkey: string) => string, max = 46): BubbleText {
  const segs: Segment[] = parseContent(event.content ?? "", event.tags);
  let text = "";
  let image: string | undefined;
  for (const s of segs) {
    if (s.type === "text") text += s.text;
    else if (s.type === "hashtag") text += `#${s.tag}`;
    else if (s.type === "mention") text += `@${nameOf(s.pubkey)}`;
    else if (s.type === "link") text += `🔗${hostOf(s.url)} `;
    else if (s.type === "image") image ??= s.url;
    else if (s.type === "video") text += "🎬 ";
    else if (s.type === "note" || s.type === "address") text += "［引用］";
    else if (s.type === "emoji") text += `:${s.shortcode}:`;
    else if (s.type === "invoice") text += "⚡請求書 ";
  }
  // 写真の投稿（kind 20）は本文に URL がなく、imeta タグにある
  if (!image) image = event.tags.find((t) => t[0] === "imeta")?.find((v) => v.startsWith("url "))?.slice(4);
  if (event.kind === 1068) text = `📊 ${text}`;
  text = text.replace(/\s+/g, " ").trim();
  if (!text && image) text = "📷";
  const chars = [...text];
  if (chars.length > max) text = `${chars.slice(0, max).join("")}…`;
  // コミュニティへの投稿（親がコミュニティの 1111）は返信ではない。kind 1 は e タグ（mention の印を除く）があれば返信
  const reply =
    event.kind === 1111
      ? !event.tags.some((t) => t[0] === "k" && t[1] === "34550")
      : event.tags.some((t) => t[0] === "e" && t[3] !== "mention");
  return { text, image, reply };
}

function hostOf(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** 吹き出しの古さ：新しい（1 時間まで）・少し前（6 時間まで）・前のもの */
export function staleness(createdAt: number | undefined, now: number): "fresh" | "recent" | "old" {
  const age = now - (createdAt ?? 0);
  if (age < 3600) return "fresh";
  if (age < 6 * 3600) return "recent";
  return "old";
}
