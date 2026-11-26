// リレーなしで Watcher の判断（しぼる・まとめる・Zap の確かめ・名前）を確かめる。NDK の代わりに fetchEvent だけ持つ偽物を差す
// （読み込みは fetchLatest で差し替える。署名の確かめそのものは e2e.test.js で、本物のリレーのまねを使って確かめる）
import assert from "node:assert/strict";
import { test } from "node:test";

import { normalizeRelayUrl } from "@nostr-dev-kit/ndk";

import { Store } from "../src/store.js";
import { cleanName, DM_DIGEST_MS, LIMIT, Watcher } from "../src/watcher.js";

const ME = "a".repeat(64);
const PROVIDER = "e".repeat(64);
const NOTE = "c".repeat(64);
const TOKEN = "ExponentPushToken[t]";
const hex = (n) => n.toString(16).padStart(64, "0");

/** NDK の代わり。fetchEvent の問い合わせを数える */
function fakeNdk({ profiles = {}, notes = {}, follows = null } = {}) {
  const calls = [];
  return {
    calls,
    async fetchEvent(filter) {
      calls.push(filter);
      if (filter.ids) return notes[filter.ids[0]] ? { id: filter.ids[0], content: notes[filter.ids[0]] } : null;
      if (filter.kinds?.[0] === 0) return profiles[filter.authors[0]] ? { pubkey: filter.authors[0], content: JSON.stringify(profiles[filter.authors[0]]) } : null;
      if (filter.kinds?.[0] === 3) return follows ? { pubkey: filter.authors[0], tags: follows.map((p) => ["p", p]) } : null;
      return null;
    },
  };
}

function setup({ ndk = fakeNdk(), clock = { t: 1_700_000_000_000 }, ...opts } = {}) {
  const store = new Store(null);
  store.upsert(TOKEN, { pubkey: ME, relays: [], types: {} });
  const sent = [];
  const watcher = new Watcher({
    store,
    defaultRelays: [],
    send: async (tokens, m) => sent.push(m),
    log: () => {},
    now: () => clock.t,
    zapProvider: async () => PROVIDER,
    fetchLatest: (n, filter) => n.fetchEvent(filter),
    ...opts,
  });
  watcher.ndk = ndk;
  return { watcher, sent, clock, ndk };
}

let seq = 0;
const ev = (kind, pubkey, extra = {}) => ({ id: hex(++seq), kind, pubkey, created_at: 1_700_000_000, content: "", tags: [["p", ME]], ...extra });
const mention = (pubkey) => ev(1, pubkey, { content: "やあ" });
const like = (pubkey, note = NOTE) => ev(7, pubkey, { content: "+", tags: [["e", note], ["p", ME]] });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test("名前は文字列だけ。制御文字を消して 24 文字まで、使えなければ短い公開鍵", async () => {
  assert.equal(cleanName("mika\u0000​"), "mika");
  assert.equal(cleanName("  \n "), undefined);
  assert.equal(cleanName({ name: "x" }), undefined);
  assert.equal(cleanName("あ".repeat(30)), "あ".repeat(24));
  const bob = hex(1);
  const carol = hex(2);
  const { watcher } = setup({ ndk: fakeNdk({ profiles: { [bob]: { display_name: ["array"], name: "bob‮" }, [carol]: { name: 12 } } }) });
  assert.equal(await watcher.name(bob), "bob");
  assert.equal(await watcher.name(carol), `${carol.slice(0, 8)}…`);
});

test("DM は名前（kind 0）を引かず、本文も載せない", async () => {
  const { watcher, sent, ndk } = setup();
  await watcher.handle(ev(1059, hex(3), { content: "暗号文" }));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].type, "dm");
  assert.equal(ndk.calls.length, 0);
});

test("e タグが 64 桁の hex でなければ /alerts にして、投稿も取りに行かない", async () => {
  const { watcher, sent, ndk } = setup();
  await watcher.handle(ev(7, hex(4), { content: "+", tags: [["e", "note1abc"], ["p", ME]] }));
  assert.equal(sent[0].url, "/alerts");
  assert.ok(!ndk.calls.some((f) => f.ids));
  await watcher.handle(ev(6, hex(5), { tags: [["e", "javascript:alert(1)"], ["p", ME]] }));
  assert.equal(sent[1].url, "/alerts");
});

test("Zap：出どころが合えば金額と名前、違えば捨てる、確かめられなければぼかす", async () => {
  const mika = hex(6);
  const request = JSON.stringify({ kind: 9734, pubkey: mika, content: "ありがとう", tags: [] });
  const receipt = (pubkey, description = request) => ev(9735, pubkey, { tags: [["p", ME], ["e", NOTE], ["bolt11", "lnbc21u1p4dv80"], ["description", description]] });

  const ok = setup({ ndk: fakeNdk({ profiles: { [mika]: { name: "mika" } } }) });
  await ok.watcher.handle(receipt(PROVIDER));
  assert.equal(ok.sent[0].title, "mikaさんから2,100 satsのZap");

  // 自分の LNURL の鍵ではないレシートは、誰かが作ったものなので通知しない
  await ok.watcher.handle(receipt(hex(7)));
  assert.equal(ok.sent.length, 1);

  // description が壊れていても落ちず、金額と名前は出さない（送り主ごとの上限にかからないよう、1 分ずつ進める）
  for (const bad of ["not json", JSON.stringify([1]), JSON.stringify({ kind: 9734, pubkey: "npub1x" }), JSON.stringify({ kind: 1, pubkey: mika })]) {
    ok.clock.t += 61 * 1000;
    await ok.watcher.handle(receipt(PROVIDER, bad));
    assert.equal(ok.sent.at(-1).title, "Zap が届いたかもしれません");
  }
  ok.clock.t += 61 * 1000;
  await ok.watcher.handle(ev(9735, PROVIDER, { tags: [["p", ME], ["description", 42], ["bolt11", "lnbc21u1p4dv80"]] }));
  assert.equal(ok.sent.length, 6);
  assert.equal(ok.sent.at(-1).title, "Zap が届いたかもしれません");
  assert.equal(ok.sent.at(-1).url, "/alerts");

  // LNURL が取れないときは、届いたことだけ知らせる
  const unknown = setup({ zapProvider: async () => null });
  await unknown.watcher.handle(receipt(hex(8)));
  assert.deepEqual(unknown.sent[0], { type: "zap", title: "Zap が届いたかもしれません", body: "", url: `/thread/${NOTE}` });
});

test("送り主ごとに 1 分 3 件・1 時間 20 件、全体で 1 時間 60 件まで", async () => {
  const { watcher, sent, clock } = setup();
  const spammer = hex(9);
  for (let i = 0; i < 5; i++) await watcher.handle(mention(spammer));
  assert.equal(sent.length, LIMIT.minute);
  clock.t += 61 * 1000;
  await watcher.handle(mention(spammer));
  assert.equal(sent.length, LIMIT.minute + 1);
  // 1 時間の上限
  for (let i = 0; i < 30; i++) {
    clock.t += 61 * 1000;
    await watcher.handle(mention(spammer));
  }
  assert.equal(sent.length, LIMIT.hour);
  // ほかの人はまだ届く
  await watcher.handle(mention(hex(10)));
  assert.equal(sent.length, LIMIT.hour + 1);
  clock.t += 3601 * 1000;
  await watcher.handle(mention(spammer));
  assert.equal(sent.length, LIMIT.hour + 2);

  // 全体の上限：違う人から次々に来ても 1 時間に 60 件まで
  const g = setup();
  for (let i = 0; i < 80; i++) await g.watcher.handle(mention(hex(100 + i)));
  assert.equal(g.sent.length, LIMIT.global);
  g.clock.t += 3601 * 1000;
  await g.watcher.handle(mention(hex(200)));
  assert.equal(g.sent.length, LIMIT.global + 1);
});

test("DM が上限を超えたら捨てずに数え、あとで「N 件届きました」を 1 件だけ送る", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { watcher, sent } = setup();
  for (let i = 0; i < LIMIT.dm + 5; i++) await watcher.handle(ev(1059, hex(500 + i), { content: "暗号文" }));
  assert.equal(sent.length, LIMIT.dm);
  t.mock.timers.tick(DM_DIGEST_MS + 10);
  await new Promise((r) => setImmediate(r));
  assert.equal(sent.length, LIMIT.dm + 1);
  assert.equal(sent.at(-1).title, "新しいDMが 5 件届きました");
  assert.equal(sent.at(-1).url, "/dm");
  watcher.stop();
});

test("上限を超えた送り主の名前・投稿は読みに行かない", async () => {
  const ndk = fakeNdk({ notes: { [NOTE]: "元の投稿" } });
  const { watcher, sent } = setup({ ndk });
  const spammer = hex(77);
  for (let i = 0; i < 10; i++) await watcher.handle(mention(spammer));
  assert.equal(sent.length, LIMIT.minute);
  // 名前は 1 回だけ（おぼえる）。上限のあとは読み込みの問い合わせが増えない
  const before = ndk.calls.length;
  for (let i = 0; i < 10; i++) await watcher.handle(like(spammer, hex(900 + i)));
  assert.equal(ndk.calls.length, before);
});

test("同じ投稿への いいね は、最初の 1 件だけすぐ送り、続きは 1 件にまとめる", async () => {
  const names = Object.fromEntries([11, 12, 13].map((n) => [hex(n), { name: `user${n}` }]));
  const { watcher, sent } = setup({ ndk: fakeNdk({ profiles: names, notes: { [NOTE]: "元の投稿" } }), reactionWindowMs: 80 });
  await watcher.handle(like(hex(11)));
  await watcher.handle(like(hex(12)));
  await watcher.handle(like(hex(13)));
  await watcher.handle(like(hex(13), hex(99))); // 別の投稿はすぐ送る
  assert.equal(sent.length, 2);
  assert.equal(sent[0].title, "user11さんがいいねしました");
  await wait(150);
  assert.equal(sent.length, 3);
  assert.equal(sent[2].title, "user12さんほか 1 人がいいねしました");
  assert.equal(sent[2].body, "「元の投稿」");
  assert.equal(sent[2].url, `/thread/${NOTE}`);
  // 窓が閉じたあとは、またすぐ送る
  await watcher.handle(like(hex(11)));
  assert.equal(sent.length, 4);
  await wait(150);
  assert.equal(sent.length, 4);
  watcher.stop();
});

test("NOTIFY_FOLLOWS_ONLY：フォローしている人だけ（DM は全部）", async () => {
  const friend = hex(21);
  const stranger = hex(22);
  const { watcher, sent } = setup({ ndk: fakeNdk({ follows: [friend] }), followsOnly: true });
  await watcher.handle(mention(friend));
  await watcher.handle(mention(stranger));
  await watcher.handle(ev(1059, hex(23)));
  assert.deepEqual(sent.map((m) => m.type), ["mention", "dm"]);
  // Zap は zap request の pubkey で見る
  const request = (pk) => JSON.stringify({ kind: 9734, pubkey: pk, tags: [] });
  await watcher.handle(ev(9735, PROVIDER, { tags: [["p", ME], ["bolt11", "lnbc1u1x"], ["description", request(stranger)]] }));
  await watcher.handle(ev(9735, PROVIDER, { tags: [["p", ME], ["bolt11", "lnbc1u1x"], ["description", request(friend)]] }));
  assert.deepEqual(sent.map((m) => m.type), ["mention", "dm", "zap"]);
  // フォロー一覧が取れないときは届けない
  const none = setup({ ndk: fakeNdk(), followsOnly: true });
  await none.watcher.handle(mention(friend));
  assert.equal(none.sent.length, 0);
});

test("順番待ちは 500 件まで、同時に処理するのは 2 件", async () => {
  const { watcher } = setup();
  let started = 0;
  watcher.handle = () => {
    started += 1;
    return new Promise(() => {});
  };
  for (let i = 0; i < 600; i++) watcher.enqueue(mention(hex(30)));
  assert.equal(started, 2);
  assert.equal(watcher.queue.length, 500);
  assert.equal(watcher.dropped, 98);
});

test("グループチャット（Marmot）：登録したグループのメッセージ（kind 445）は、3 分に 1 回「新しいメッセージ」を知らせ、中身は出さない", async () => {
  const H = "d".repeat(64);
  const { watcher, sent, clock } = setup();
  watcher.store.upsert(TOKEN, { pubkey: ME, relays: [], types: {}, groups: [{ h: H, relays: ["wss://group.example"] }] });
  await watcher.refresh().catch(() => {});
  watcher.stop();
  assert.deepEqual([...watcher.relayGroups.get("wss://group.example/")], [H]);
  const msg = (h = H) => ({ id: hex(++seq), kind: 445, pubkey: hex(9000 + seq), created_at: 1_700_000_000, content: "暗号文", tags: [["h", h]] });
  await watcher.handle(msg());
  await watcher.handle(msg());
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0], { type: "group", title: "グループチャットに新しいメッセージ", body: "内容はアプリを開くと表示されます", url: "/marmot" });
  // 登録していないグループは知らせない
  await watcher.handle(msg("f".repeat(64)));
  assert.equal(sent.length, 1);
  clock.t += 3 * 60 * 1000 + 1;
  await watcher.handle(msg());
  assert.equal(sent.length, 2);
});

test("名前・引用・フォロー一覧・Zap の出どころは、サーバーの決めたリレーと、その人自身が足したリレーだけに聞く（ほかの人が足したリレーには聞かない）", async () => {
  const relay = (url) => ({ url: normalizeRelayUrl(url) });
  const def = relay("wss://nos.lol");
  const own = relay("wss://own.example");
  const added = relay("wss://attacker.example");
  const OTHER = "d".repeat(64);
  // NDKRelaySet が使う debug だけ持つ、NDK のまね
  const debug = Object.assign(() => {}, { extend: () => debug });
  const ndk = { debug, pool: { relays: new Map([def, own, added].map((r) => [r.url, r])) } };
  const asked = [];
  const fetchLatest = async (n, filter, opts) => {
    asked.push({ filter, relays: [...(opts?.relaySet?.relays ?? [])] });
    return null;
  };
  const { watcher } = setup({ ndk, defaultRelays: ["wss://nos.lol"], fetchLatest, zapProvider: undefined });
  // own.example は ME が、attacker.example は OTHER が足したリレー
  watcher.relayPubkeys = new Map([
    [def.url, new Set([ME, OTHER])],
    [own.url, new Set([ME])],
    [added.url, new Set([OTHER])],
  ]);
  await watcher.name("b".repeat(64), ME);
  await watcher.note(NOTE, ME);
  await watcher.followsOf(ME);
  assert.equal(await watcher.zapProvider(ME), null);
  assert.equal(asked.length, 4);
  for (const a of asked) assert.deepEqual(a.relays, [def, own], JSON.stringify(a.filter));
  // だれあてか決まっていない読み込みは、サーバーの決めたリレーだけ
  asked.length = 0;
  await watcher.name("f".repeat(64));
  assert.deepEqual(asked[0].relays, [def]);
  // 読めるリレーがなければ、ほかの人が足したリレーに聞かずに読まない
  const none = setup({ ndk: { debug, pool: { relays: new Map([[added.url, added]]) } }, defaultRelays: ["wss://nos.lol"], fetchLatest: async () => assert.fail("ほかの人が足したリレーだけのときは聞かない") });
  none.watcher.relayPubkeys = new Map([[added.url, new Set([OTHER])]]);
  assert.equal(await none.watcher.followsOf(ME), null);
});
