// リレーを常時購読し、登録された公開鍵宛て（p タグ）のイベントを通知にする
import NDK, { NDKSubscriptionCacheUsage } from "@nostr-dev-kit/ndk";

import { buildMessage } from "./format.js";

const KINDS = [1, 6, 7, 16, 1059, 9735];
const NAME_TTL = 6 * 3600 * 1000;

export class Watcher {
  /**
   * fixed は端末の登録なしで、.env に書いた公開鍵を見張って届ける先（ntfy）
   * @param {{ store: import("./store.js").Store, send: (tokens: string[], message: object) => Promise<void>, defaultRelays: string[], fixed?: Fixed[], log?: (...a: unknown[]) => void }} opts
   */
  constructor({ store, send, defaultRelays, fixed = [], log = console.log }) {
    this.store = store;
    this.send = send;
    this.fixed = fixed;
    this.defaultRelays = defaultRelays;
    this.log = log;
    this.ndk = null;
    this.sub = null;
    this.relayKey = "";
    this.names = new Map();
    this.notes = new Map();
    this.startedAt = Math.floor(Date.now() / 1000);
  }

  /** 登録が変わったら購読し直す */
  async refresh() {
    const watch = this.watchList();
    const pubkeys = [...watch.keys()];
    const relays = new Set(this.defaultRelays);
    for (const set of watch.values()) set.forEach((r) => relays.add(r));
    const relayKey = [...relays].sort().join(",");

    if (!this.ndk || relayKey !== this.relayKey) {
      this.sub?.stop();
      this.ndk?.pool?.relays?.forEach((r) => r.disconnect());
      this.ndk = new NDK({ explicitRelayUrls: [...relays], enableOutboxModel: false });
      this.relayKey = relayKey;
      await this.ndk.connect(3000).catch(() => {});
    }
    this.sub?.stop();
    this.sub = null;
    if (pubkeys.length === 0) return;

    // 起動前のイベントは通知しない（再起動のたびに過去の通知が届かないように）
    this.sub = this.ndk.subscribe(
      { kinds: KINDS, "#p": pubkeys, since: this.startedAt },
      {
        closeOnEose: false,
        cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
        onEvent: (event) => this.handle(event.rawEvent()).catch((e) => this.log("[watch] error", e)),
      },
    );
    this.log(`[watch] ${pubkeys.length} 人 / ${relays.size} リレーを見張っています`);
  }

  async name(pubkey) {
    const hit = this.names.get(pubkey);
    if (hit && hit.at > Date.now() - NAME_TTL) return hit.name;
    let name = `${pubkey.slice(0, 8)}…`;
    try {
      const ev = await this.ndk.fetchEvent({ kinds: [0], authors: [pubkey] }, { groupable: false });
      const p = JSON.parse(ev?.content ?? "{}");
      name = p.display_name || p.displayName || p.name || name;
    } catch {
      // 名前が取れなくても通知は送る
    }
    this.names.set(pubkey, { name, at: Date.now() });
    return name;
  }

  async note(id) {
    if (this.notes.has(id)) return this.notes.get(id);
    const ev = await this.ndk.fetchEvent({ ids: [id] }, { groupable: false }).catch(() => null);
    const text = ev?.content;
    this.notes.set(id, text);
    if (this.notes.size > 1000) this.notes.delete(this.notes.keys().next().value);
    return text;
  }

  /** 見張る公開鍵とリレー（アプリから登録された端末＋ .env の固定の宛先） */
  watchList() {
    const watch = this.store.watchList();
    for (const f of this.fixed) {
      const relays = watch.get(f.pubkey) ?? new Set();
      f.relays.forEach((r) => relays.add(r));
      watch.set(f.pubkey, relays);
    }
    return watch;
  }

  /** 1 件のイベントを、宛先の公開鍵ごとに通知する */
  async handle(event) {
    const owners = new Set(event.tags.filter((t) => t[0] === "p").map((t) => t[1]));
    for (const owner of owners) {
      if (!this.watchList().has(owner)) continue;
      // 同じイベントは 1 回だけ（複数のリレーから届いても）
      if (!this.store.markSeen(`${owner}:${event.id}`)) continue;

      // 名前と引用は先に取っておき、文言づくりは同期関数に任せる
      const names = new Map();
      const notes = new Map();
      const actor = event.kind === 9735 ? zapSender(event) : event.pubkey;
      if (actor) names.set(actor, await this.name(actor));
      const target = event.tags.filter((t) => t[0] === "e").at(-1)?.[1];
      if (target && event.kind !== 1) notes.set(target, await this.note(target));

      const message = buildMessage(event, owner, {
        name: (pk) => names.get(pk) ?? `${pk.slice(0, 8)}…`,
        note: (id) => notes.get(id),
      });
      if (!message) continue;
      const tokens = this.store.tokensFor(owner, message.type);
      if (tokens.length > 0) {
        await this.send(tokens, message);
        this.log(`[push] ${message.type} → ${tokens.length} 台`);
      }
      for (const f of this.fixed) {
        if (f.pubkey !== owner || !f.types.includes(message.type)) continue;
        await f.deliver(message);
        this.log(`[${f.name}] ${message.type}`);
      }
    }
  }

  stop() {
    this.sub?.stop();
    this.ndk?.pool?.relays?.forEach((r) => r.disconnect());
  }
}

/**
 * @typedef {object} Fixed
 * @property {string} name     ログに出す名前（ntfy）
 * @property {string} pubkey   見張る公開鍵（hex）
 * @property {string[]} relays 見張るリレー
 * @property {string[]} types  届ける通知の種類
 * @property {(message: object) => Promise<void>} deliver
 */

function zapSender(event) {
  try {
    return JSON.parse(event.tags.find((t) => t[0] === "description")?.[1] ?? "{}").pubkey;
  } catch {
    return undefined;
  }
}
