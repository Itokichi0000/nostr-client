// 広場の決まりごと（画面の部品を持たない、計算だけのところ）。
// だれを広場に住まわせるか・どこを持ち場にするか・吹き出しに何を書くか・吹き出しが重ならないか。
// 届いたイベント 1 つで全員が動き回らないよう、前の結果を土台にして少しずつだけ変える
import type { NDKEvent } from "@nostr-dev-kit/ndk";

import { parseContent, type Segment } from "@/lib/content";
import { hostLabel } from "@/lib/urlParts";
import { t } from "@/i18n";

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

/** 日本の建物（japanArt.ts が描く）。x・y・w・h は絵の外側の四角（px、TILE の倍数）。人の持ち場と木はここを避ける */
export type LandmarkKind = "sento" | "vending" | "shrine" | "torii" | "kotatsu" | "dagashiya" | "lanterns" | "stalls";
export type Landmark = Rect & { kind: LandmarkKind };

export type World = {
  width: number;
  height: number;
  /** まんなかの石だたみの広場 */
  plaza: Rect;
  /** 木の板の床（敷物） */
  deck: Rect;
  /** 広場のまんなかの焚き火 */
  fire: Point;
  /** 話の輪を作る場所（まんなかの焚き火から順に。1 つ目は焚き火そのもの）。輪のない場所はあけておく */
  spots: Point[];
  /** 大きな木（幹の根もと） */
  trees: Point[];
  /** 街灯・ベンチ */
  lamps: Point[];
  benches: Point[];
  /** 人の持ち場（広場のまんなかに近い順） */
  slots: Point[];
  /** 自分が最初に立つところ（焚き火の輪の前） */
  start: Point;
  /** 広場を開いたときに見せるところ（焚き火の輪と自分が入るように） */
  view: Point;
  /** 日本の建物（銭湯・駄菓子屋・お社など）と、縁日の屋台・季節の飾りの場所 */
  landmarks: Landmark[];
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
  // 話の輪の場所：焚き火・木の床・石だたみの右・左下・右上・右下（たがいに 380px ほど離す。輪の看板と吹き出しが重ならないように）
  const spots = [
    fire,
    { x: deck.x + deck.w / 2, y: deck.y + deck.h / 2 + 10 },
    { x: plaza.x + plaza.w + 230, y: fire.y + 40 },
    { x: plaza.x - 130, y: plaza.y + plaza.h + 170 },
    { x: plaza.x + plaza.w + 170, y: plaza.y - 170 },
    { x: plaza.x + plaza.w / 2 + 220, y: plaza.y + plaza.h + 230 },
  ]
    .filter((s) => s.x > EDGE + 150 && s.x < width - EDGE - 150 && s.y > EDGE + 170 && s.y < height - EDGE - 110)
    .map(snapPt);
  // 日本の建物：上の段に お社と鳥居・銭湯と自販機・駄菓子屋、左に こたつ、石だたみの上に提灯、下に屋台（縁日のほかは季節の飾り）。
  // 話の輪の場所（spots）と、その看板・吹き出しにかからないところに置く
  const lm = (kind: LandmarkKind, cx: number, base: number, w: number, h: number): Landmark => ({ kind, x: snap(cx - w / 2), y: snap(base - h), w, h });
  const sentoX = plaza.x + plaza.w / 2 + 40;
  const landmarks = [
    lm("shrine", deck.x - 140, deck.y - 150, 104, 100),
    lm("torii", deck.x - 140, deck.y - 34, 120, 96),
    lm("sento", sentoX, plaza.y - 236, 200, 180),
    lm("vending", sentoX + 154, plaza.y - 236, 88, 76),
    lm("dagashiya", plaza.x + plaza.w + 352, plaza.y - 290, 192, 132),
    lm("kotatsu", deck.x - 150, deck.y + deck.h + 130, 136, 100),
    lm("lanterns", plaza.x + 196, plaza.y - 2, 280, 64),
    lm("stalls", fire.x, plaza.y + plaza.h + 384, 532, 120),
  ].filter((l) => l.x > 16 && l.x + l.w < width - 16 && l.y > 24 && l.y + l.h < height - EDGE + 8);
  /** 木の絵の外側（幹の根もとから葉のてっぺんまで） */
  const treeBox = (t: Point): Rect => ({ x: t.x - 90, y: t.y - 206, w: 180, h: 220 });
  const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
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
    // 輪の場所には木を立てない（看板と人が葉に隠れないように）
    .filter((t) => spots.every((s) => dist({ x: t.x, y: t.y - 40 }, s) > 200))
    // 建物の上には木を立てない
    .filter((t) => landmarks.every((l) => !overlaps(treeBox(t), l)))
    .map(snapPt);
  const lamps = [
    { x: plaza.x + 28, y: plaza.y + 40 },
    { x: plaza.x + 28, y: plaza.y + plaza.h - 16 },
    { x: plaza.x + plaza.w - 28, y: plaza.y + plaza.h - 16 },
  ].map(snapPt);
  // ベンチは石だたみの隅に（焚き火の輪の人と重ならないように）
  const benches = [
    { x: plaza.x + 20, y: plaza.y + plaza.h - 70 },
    { x: plaza.x + plaza.w - 76, y: plaza.y + 22 },
  ].map(snapPt);
  // 自分は焚き火の輪の看板より下に（自分の吹き出しが看板にかぶらないように）
  const start = snapPt({ x: fire.x + 4, y: fire.y + 280 });
  const view = snapPt({ x: fire.x, y: fire.y + 90 });
  const free: Point[] = [];
  for (let y = EDGE + 70; y < height - EDGE - 20; y += CELL * 0.86) {
    const row = Math.round(y / CELL);
    for (let x = EDGE + 50 + (row % 2 ? CELL / 2 : 0); x < width - EDGE - 40; x += CELL) {
      const p = snapPt({ x, y });
      // 話の輪の場所・自分の立つところ・木・街灯・ベンチのまわりはあけておく
      if (spots.some((s) => Math.abs(p.x - s.x) < 210 && Math.abs(p.y - s.y) < 170) || dist(p, start) < 80) continue;
      if (trees.some((t) => dist(p, { x: t.x, y: t.y - 30 }) < 96)) continue;
      if (lamps.some((l) => dist(p, l) < 44) || benches.some((b) => dist(p, b) < 50)) continue;
      // 建物の上・すぐ下には立たない（人の体は足もとから上へ描くので、下はあけすぎない）
      if (landmarks.some((l) => l.kind !== "lanterns" && p.x > l.x - 34 && p.x < l.x + l.w + 34 && p.y > l.y - 10 && p.y < l.y + l.h + 60)) continue;
      free.push(p);
    }
  }
  // 焚き火に近いものから（石だたみと木の床の上は近いことにする）。広いぶん、まばらにならないように
  const score = (p: Point) => dist(p, fire) - (inside(p, plaza, 10) || inside(p, deck, 10) ? 90 : 0);
  const slots = free.sort((a, b2) => score(a) - score(b2)).slice(0, Math.max(people + 6, Math.ceil(people * 1.6)));
  return { width, height, plaza, deck, fire, spots, trees, lamps, benches, slots, start, view, landmarks };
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

/**
 * 吹き出しにするかもしれない投稿：人ごとに、先に出てくる（新しい）5 つまで（voicesOf が使うのと同じもの。自分の分も）。
 * 広場はこれだけを確かめてから出す（ホームの投稿は、出すときに確かめる：verifyShown.ts）。
 * 人は、いま広場にいる人（keep）と、新しく話した順に maxAuthors 人まで。フィードの全員（150〜300 件）を確かめると、
 * iPhone では開くたびに 3 秒ほど JS のスレッドが埋まっていた（広場に出るのは 16〜20 人。2026-11-03）
 */
export function spokenCandidates(events: NDKEvent[], keep?: ReadonlySet<string>, maxAuthors = Infinity): NDKEvent[] {
  const count = new Map<string, number>();
  const out: NDKEvent[] = [];
  let others = 0;
  for (const e of events) {
    if (!isSpoken(e)) continue;
    let n = count.get(e.pubkey);
    if (n === undefined) {
      if (!keep?.has(e.pubkey)) {
        if (others >= maxAuthors) continue;
        others += 1;
      }
      n = 0;
    }
    if (n >= 5) continue;
    count.set(e.pubkey, n + 1);
    out.push(e);
  }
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

/** 話の輪の広さ（横・縦の半径）。人数が多いほど広く */
export function arcRadius(count: number): { rx: number; ry: number } {
  if (count <= 2) return { rx: 58, ry: 0 };
  return { rx: Math.min(64 + 18 * count, 156), ry: 34 + 10 * count };
}

/**
 * 話の輪で立つところ。2 人なら向かい合って左右に、3 人からは輪の場所を囲む弧（左下から上を回って右下へ）。
 * 手前（下）はあけておき、そこに話題の看板を立てる
 */
export function arcPositions(center: Point, count: number, world: World): Point[] {
  const { rx, ry } = arcRadius(count);
  if (count <= 2) return [clampToGround({ x: center.x - rx, y: center.y }, world), clampToGround({ x: center.x + rx, y: center.y }, world)].slice(0, count);
  const out: Point[] = [];
  for (let i = 0; i < count; i++) {
    const a = ((160 + (220 * i) / (count - 1)) * Math.PI) / 180;
    out.push(snapPt(clampToGround({ x: center.x + Math.cos(a) * rx, y: center.y + Math.sin(a) * ry }, world)));
  }
  return out;
}

/** 話題の看板を立てるところ（輪の手前のまんなか） */
export function signSpot(center: Point, count: number): Point {
  const { ry } = arcRadius(count);
  return { x: center.x, y: center.y + Math.max(46, ry * 0.5 + 30) };
}

/** 吹き出しの大きさ（重なりを数えるとき）と、頭の上からの高さ */
export const BUBBLE_W = 150;
export const BUBBLE_H = 52;
export const BUBBLE_LIFT = 74;

/**
 * 出す吹き出しを選ぶ：新しく話した人から順に、すでに出すと決めたものと重ならないものだけ。
 * 重なるもの・数を超えたものは、頭の上の小さな「…」にする
 */
export function chooseBubbles(
  items: { key: string; x: number; y: number; at: number; pinned?: boolean }[],
  max: number,
  /** すでに吹き出しを出しているところ（話の輪で話している人） */
  occupied: Point[] = [],
): Set<string> {
  const placed: { x: number; y: number }[] = [...occupied];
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
    else if (s.type === "link") text += `🔗${hostLabel(s.url)} `;
    else if (s.type === "image") image ??= s.url;
    else if (s.type === "video") text += "🎬 ";
    else if (s.type === "note" || s.type === "address") text += t("［引用］");
    else if (s.type === "emoji") text += `:${s.shortcode}:`;
    else if (s.type === "invoice") text += t("⚡請求書 ");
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

/** 吹き出しの古さ：新しい（1 時間まで）・少し前（6 時間まで）・前のもの */
export function staleness(createdAt: number | undefined, now: number): "fresh" | "recent" | "old" {
  const age = now - (createdAt ?? 0);
  if (age < 3600) return "fresh";
  if (age < 6 * 3600) return "recent";
  return "old";
}
