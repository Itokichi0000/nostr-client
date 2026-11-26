// ラジオたいそう皆勤賞：朝の投稿の数え方と、記録（data/taiso.json）。NDK を使わないので、テストで確かめやすい。
//
// - 数えるのは、このサーバーが「届いた時刻」で見て日本時間の朝（5〜10 時）に届いた kind 1。
//   投稿の時刻（created_at）は書いた本人が決められるので、届いた時刻との差が 10 分より大きいものは数えない
//   （昔の日付の投稿をまとめて作っても、ハンコにならない）
// - 続いた日数は、今日（または昨日）からさかのぼって、朝の投稿がとぎれずにある日の数
// - 皆勤賞は 1 人 1 回（もう贈った人には贈らない）
import fs from "node:fs";
import path from "node:path";

const JST_MS = 9 * 3600_000;
const DAY_MS = 86400_000;
/** 朝の時間（日本時間の時。5 時から 10 時の前まで） */
export const MORNING = { from: 5, to: 10 };
/** 投稿の時刻と、届いた時刻の差の上限（秒） */
export const MAX_SKEW_SEC = 600;
/** 覚えておく日の数（人ごと） */
const KEEP_DAYS = 60;
/** 覚えておく人の数 */
const MAX_PEOPLE = 20000;
const HEX64 = /^[0-9a-f]{64}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** 日本時間の日付（YYYY-MM-DD） */
export function jstDay(ms) {
  return new Date(ms + JST_MS).toISOString().slice(0, 10);
}

/** 日本時間の時（0〜23） */
export function jstHour(ms) {
  return new Date(ms + JST_MS).getUTCHours();
}

/** 1 日前の日付 */
export function prevDay(day) {
  return new Date(Date.parse(`${day}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10);
}

/**
 * 朝の投稿として数える日（数えないときは null）。
 * @param {{ kind: number, created_at?: number }} event
 * @param {number} receivedMs このサーバーに届いた時刻
 */
export function morningDay(event, receivedMs) {
  if (!event || event.kind !== 1 || typeof event.created_at !== "number") return null;
  if (Math.abs(event.created_at * 1000 - receivedMs) > MAX_SKEW_SEC * 1000) return null;
  const h = jstHour(receivedMs);
  if (h < MORNING.from || h >= MORNING.to) return null;
  return jstDay(receivedMs);
}

/**
 * 続いた日数。今日の朝の投稿がまだなら、昨日からさかのぼる（今朝これから投稿すれば続く）
 * @param {Iterable<string>} days
 * @param {string} today
 */
export function streakOf(days, today) {
  const set = days instanceof Set ? days : new Set(days);
  let day = set.has(today) ? today : prevDay(today);
  let n = 0;
  while (set.has(day)) {
    n++;
    day = prevDay(day);
  }
  return n;
}

export class TaisoStore {
  /** @param {string} dir */
  constructor(dir) {
    this.file = path.join(dir, "taiso.json");
    /** @type {Map<string, { days: string[], awardedAt?: number }>} */
    this.people = new Map();
    this.timer = null;
    // 記録の入れ物は持ち主だけが読めるように（ファイルも 0600）
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, "utf8"));
      for (const [pk, v] of Object.entries(raw?.people ?? {})) {
        if (!HEX64.test(pk) || !v || typeof v !== "object") continue;
        const days = Array.isArray(v.days) ? v.days.filter((d) => typeof d === "string" && DAY.test(d)).slice(-KEEP_DAYS) : [];
        const awardedAt = typeof v.awardedAt === "number" ? v.awardedAt : undefined;
        this.people.set(pk, { days, awardedAt });
      }
    } catch {
      // はじめて・壊れたときは空から
    }
  }

  /** 朝の投稿の日を足す。足したら true */
  mark(pubkey, day) {
    if (!HEX64.test(pubkey) || !DAY.test(day)) return false;
    const p = this.people.get(pubkey) ?? { days: [] };
    if (p.days.includes(day)) return false;
    p.days = [...p.days, day].sort().slice(-KEEP_DAYS);
    this.people.set(pubkey, p);
    if (this.people.size > MAX_PEOPLE) {
      // いちばん長く投稿していない人から忘れる（贈った人は残す）
      const old = [...this.people].filter(([, v]) => !v.awardedAt).sort((a, b) => (a[1].days.at(-1) ?? "").localeCompare(b[1].days.at(-1) ?? ""));
      for (const [pk] of old.slice(0, this.people.size - MAX_PEOPLE)) this.people.delete(pk);
    }
    this.save();
    return true;
  }

  streak(pubkey, today) {
    return streakOf(this.people.get(pubkey)?.days ?? [], today);
  }

  /** 朝の投稿が今も続いている人（今日か昨日まで続いている人。続いた日数の長い順） */
  active(today) {
    return [...this.people.keys()]
      .map((pk) => [pk, this.streak(pk, today)])
      .filter(([, n]) => n > 0)
      .sort((a, b) => b[1] - a[1])
      .map(([pk]) => pk);
  }

  /** 皆勤賞を贈る人（need 日以上続いていて、まだ贈っていない人） */
  candidates(today, need) {
    const out = [];
    for (const [pk, p] of this.people) if (!p.awardedAt && streakOf(p.days, today) >= need) out.push(pk);
    return out;
  }

  isAwarded(pubkey) {
    return !!this.people.get(pubkey)?.awardedAt;
  }

  markAwarded(pubkeys, at = Date.now()) {
    for (const pk of pubkeys) {
      if (!HEX64.test(pk)) continue;
      const p = this.people.get(pk) ?? { days: [] };
      p.awardedAt ??= at;
      this.people.set(pk, p);
    }
    this.save();
  }

  save() {
    if (this.timer) return;
    this.timer = setTimeout(() => this.flush(), 2000);
    this.timer.unref?.();
  }

  flush() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const people = Object.fromEntries([...this.people].map(([pk, v]) => [pk, v.awardedAt ? { days: v.days, awardedAt: v.awardedAt } : { days: v.days }]));
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ people }), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }
}

// ─── リレーから読んだものの読み方 ─────────────────────────
// リレーは頼んだのと違うもの（ほかの人の kind 3・ほかのバッジの贈りもの）を返すことがある。
// 読み込み（verify.js）でも条件に合うものだけにしているが、ここでも書いた人・kind・タグを確かめてから使う

const isHex64 = (v) => typeof v === "string" && HEX64.test(v);

/** p タグの公開鍵 */
export const pTags = (e) => (Array.isArray(e?.tags) ? e.tags.filter((t) => Array.isArray(t) && t[0] === "p" && isHex64(t[1])).map((t) => t[1]) : []);

/** 置き換え型を 1 人 1 つ（いちばん新しいもの。同じ時刻なら id の小さいもの。NIP-01） */
export function latestByAuthor(events, kind) {
  const out = new Map();
  for (const e of events) {
    if (e?.kind !== kind || !isHex64(e.pubkey) || typeof e.created_at !== "number") continue;
    const prev = out.get(e.pubkey);
    if (!prev || e.created_at > prev.created_at || (e.created_at === prev.created_at && e.id < prev.id)) out.set(e.pubkey, e);
  }
  return out;
}

/** その人のフォロー（その人が書いた、いちばん新しい kind 3）。なければ null */
export function followsOf(events, pubkey) {
  const mine = latestByAuthor(events, 3).get(pubkey);
  return mine ? new Set(pTags(mine)) : null;
}

/** official をフォローしている人（その人のいちばん新しい kind 3 に official がいる人） */
export function followersOf(events, official) {
  return [...latestByAuthor(events, 3).values()].filter((e) => e.pubkey !== official && pTags(e).includes(official)).map((e) => e.pubkey);
}

/** その人のプロフィール（その人が書いた kind 0）があるか */
export function hasProfile(events, pubkey) {
  return events.some((e) => e?.kind === 0 && e.pubkey === pubkey);
}

/** pubkey をフォローしている、信頼の土台（公式アカウントのフォロー）の人 */
export function vouchersOf(events, pubkey, base) {
  const by = new Set();
  for (const e of latestByAuthor(events, 3).values()) if (base.has(e.pubkey) && pTags(e).includes(pubkey)) by.add(e.pubkey);
  return by;
}

/** もう贈った人（公式アカウントが書いた、このバッジ（a タグ）の kind 8 の p） */
export function awardedIn(events, official, coord) {
  const out = new Set();
  for (const e of events) {
    if (e?.kind !== 8 || e.pubkey !== official) continue;
    if (!e.tags?.some((t) => Array.isArray(t) && t[0] === "a" && t[1] === coord)) continue;
    for (const p of pTags(e)) out.add(p);
  }
  return [...out];
}

/** バッジの座標（kind 30009 の定義） */
export function badgeCoord(official, d) {
  return `30009:${official}:${d}`;
}

/** 皆勤賞の贈りもの（kind 8）のタグ。1 つのイベントに 100 人まで */
export function awardTags(coord, pubkeys, relay) {
  return [["a", coord, ...(relay ? [relay] : [])], ...pubkeys.slice(0, 100).map((p) => ["p", p])];
}
