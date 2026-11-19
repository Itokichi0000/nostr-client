// 登録情報（端末トークン → 公開鍵・リレー・通知の種類）と、送信済みイベントの記録。JSON ファイルに保存する
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const TYPES = ["reaction", "reply", "mention", "repost", "zap", "dm", "group"];
/** 1 台が見張らせられるグループチャット（Marmot）の数・1 つのグループのリレーの数 */
export const MAX_GROUPS_PER_DEVICE = 30;
export const MAX_GROUP_RELAYS = 4;
const HEX64 = /^[0-9a-f]{64}$/;
const SEEN_MAX = 5000;
// 続けて変わっても、書くのは 0.5 秒まとめて 1 回（終了時は flush() で書き切る）
const SAVE_DELAY_MS = 500;

export class Store {
  #timer = null;
  #dirty = false;

  /** @param {string | null} dir null ならメモリだけ（テスト用） */
  constructor(dir) {
    this.dir = dir;
    /** @type {Map<string, {pubkey:string, relays:string[], types:Record<string,boolean>, updatedAt:number}>} */
    this.registrations = new Map();
    /** @type {string[]} 送信済みイベント ID（古い順） */
    this.seen = [];
    this.seenSet = new Set();
    if (dir) {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const data = this.#read();
      for (const [token, reg] of Object.entries(data.registrations ?? {})) this.registrations.set(token, reg);
      for (const id of data.seen ?? []) this.#remember(id);
    }
  }

  #file() {
    return join(this.dir, "state.json");
  }

  #read() {
    try {
      return JSON.parse(readFileSync(this.#file(), "utf8"));
    } catch {
      return {};
    }
  }

  #save() {
    if (!this.dir) return;
    this.#dirty = true;
    if (this.#timer) return;
    this.#timer = setTimeout(() => this.flush(), SAVE_DELAY_MS);
    this.#timer.unref?.();
  }

  /** 待っている書き込みを今すぐ書く（一時ファイルに書いてから置き換える） */
  flush() {
    clearTimeout(this.#timer);
    this.#timer = null;
    if (!this.dir || !this.#dirty) return;
    this.#dirty = false;
    const tmp = `${this.#file()}.tmp`;
    // 端末のトークンが入っているので、このパソコンのほかの利用者には読ませない
    writeFileSync(tmp, JSON.stringify({ registrations: Object.fromEntries(this.registrations), seen: this.seen }), { mode: 0o600 });
    renameSync(tmp, this.#file());
  }

  #remember(id) {
    this.seen.push(id);
    this.seenSet.add(id);
    while (this.seen.length > SEEN_MAX) this.seenSet.delete(this.seen.shift());
  }

  /** 登録する。見張る相手・リレーが前と変わったら true（変わらなければ購読し直さなくてよい） */
  upsert(token, { pubkey, relays, types, groups = [] }) {
    const clean = Object.fromEntries(TYPES.map((t) => [t, types?.[t] !== false]));
    const prev = this.registrations.get(token);
    const groupKey = (list) => (list ?? []).map((g) => `${g.h}@${g.relays.join("|")}`).join(",");
    const changed = !prev || prev.pubkey !== pubkey || prev.relays.join(",") !== relays.join(",") || groupKey(prev.groups) !== groupKey(groups);
    this.registrations.set(token, { pubkey, relays, types: clean, groups, updatedAt: Date.now() });
    this.#save();
    return changed;
  }

  /** しばらく登録し直していない端末を外す（アプリは 7 日ごとに登録し直す）。外したら true */
  pruneStale(maxAgeMs, now = Date.now()) {
    let removed = false;
    for (const [token, reg] of this.registrations) {
      if (typeof reg.updatedAt !== "number" || reg.updatedAt < now - maxAgeMs) {
        this.registrations.delete(token);
        removed = true;
      }
    }
    if (removed) this.#save();
    return removed;
  }

  remove(token) {
    const had = this.registrations.delete(token);
    if (had) this.#save();
    return had;
  }

  /** 見張る公開鍵と、そのリレーの一覧 */
  watchList() {
    const map = new Map();
    for (const reg of this.registrations.values()) {
      const relays = map.get(reg.pubkey) ?? new Set();
      reg.relays.forEach((r) => relays.add(r));
      map.set(reg.pubkey, relays);
    }
    return map;
  }

  /**
   * 見張るグループチャット（Marmot）：h タグ → 知らせる公開鍵とリレー。
   * サーバーが知るのは、リレーに公開されているグループの番号だけ（名前・中身・ほかの参加者は知らない）
   */
  groupWatch() {
    const map = new Map();
    for (const reg of this.registrations.values()) {
      for (const g of reg.groups ?? []) {
        if (!g || !HEX64.test(g.h ?? "") || !Array.isArray(g.relays)) continue;
        const item = map.get(g.h) ?? { owners: new Set(), relays: new Set() };
        item.owners.add(reg.pubkey);
        g.relays.forEach((r) => item.relays.add(r));
        map.set(g.h, item);
      }
    }
    return map;
  }

  /** この公開鍵・種類の通知を受け取る端末トークン */
  tokensFor(pubkey, type) {
    return [...this.registrations.entries()]
      .filter(([, reg]) => reg.pubkey === pubkey && reg.types[type])
      .map(([token]) => token);
  }

  /** 同じイベントは 1 回だけ（true なら初めて） */
  markSeen(key) {
    if (this.seenSet.has(key)) return false;
    this.#remember(key);
    this.#save();
    return true;
  }
}
