// Marmot（MLS のグループチャット）のつなぎを、Node の上で確かめる（npm run check:marmot）。
//
// 1. iPhone・Android 用の暗号の部品（src/nostr/marmot/cryptoNative.ts。WebCrypto を使わない）が、
//    ブラウザ・Mac アプリの WebCrypto 版と同じ結果になる（KDF・HPKE・AEAD を突き合わせる）
// 2. 片方が WebCrypto 版・もう片方が iPhone 用の部品でも、グループを作る → 招待 → 参加 → 送る・受け取る →
//    人を足す → 名前を変える → 人を外す → 開き直す → 抜ける、が通る
// 3. iPhone のまね（crypto.subtle・structuredClone がなく、URL が React Native の作り）でも、
//    足りないものを足せば（src/nostr/marmot/nativeGlobals.ts）同じ流れが通る
// 4. 保存する値を文字列にして戻しても、同じ値になる（src/nostr/marmot/codec.ts。iPhone・Android の SQLite 用）
//
// 実機（Hermes）で動かす確かめではない。Hermes にしかない違いは、実機で確かめる
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { register } from "node:module";
import { fileURLToPath } from "node:url";

const HERMES = process.env.MARMOT_HERMES === "1";
const RELAY = "wss://relay.example.com";

// react-native-url-polyfill は react-native の NativeModules を読む。Node にはないので、空のものを渡す
register(
  "data:text/javascript," +
    encodeURIComponent(`
export async function resolve(specifier, context, next) {
  if (specifier === "react-native") return { url: "data:text/javascript,export const NativeModules = {};", shortCircuit: true };
  return next(specifier, context);
}`),
);

let passed = 0;
const ok = (name) => {
  passed += 1;
  console.log(`  ✓ ${name}`);
};

if (HERMES) {
  // iPhone・Android のまね：WebCrypto・structuredClone がなく、URL は React Native の作り（http(s) のホスト名しか読めない）
  const real = globalThis.crypto;
  Object.defineProperty(globalThis, "crypto", { value: { getRandomValues: (a) => real.getRandomValues(a) }, configurable: true });
  delete globalThis.structuredClone;
  globalThis.URL = class {
    constructor(url) {
      this._url = String(url);
    }
    get hostname() {
      return this._url.match(/^https?:\/\/(?:[^@]+@)?([^:/?#]+)/)?.[1] ?? "";
    }
    get protocol() {
      return (this._url.match(/^([a-zA-Z][a-zA-Z\d+\-.]*):/)?.[1] ?? "") + ":";
    }
    get href() {
      return this._url;
    }
    toString() {
      return this._url;
    }
  };
  const { installMarmotGlobals } = await import("../src/nostr/marmot/nativeGlobals.ts");
  const { URL, URLSearchParams } = await import("react-native-url-polyfill/js/URL.js");
  const structuredClone = (await import("@ungap/structured-clone")).default;
  const added = installMarmotGlobals(globalThis, { URL, URLSearchParams, structuredClone });
  assert.ok(added.includes("URL") && added.includes("structuredClone"), `足したもの：${added}`);
  assert.equal(new globalThis.URL("wss://Relay.Example.com").hostname, "relay.example.com");
  assert.equal(new globalThis.URL("wss://relay.example.com").toString(), "wss://relay.example.com/");
  assert.equal(globalThis.URL.canParse("あいう"), false);
  // もう一度呼んでも、足し直さない
  assert.deepEqual(installMarmotGlobals(globalThis, { URL, URLSearchParams, structuredClone }), []);
  ok("iPhone のまね：URL・structuredClone を足した");
}

const marmot = await import("@internet-privacy/marmot-ts");
const { MarmotClient, GroupRumorHistory, Proposals, createApplicationMessageIntent, createChatRumor, deserializeApplicationData } = marmot;
const { InMemoryKeyValueStore, KeyValueRumorHistoryBackend } = await import("@internet-privacy/marmot-ts/extra");
const mls = await import("@internet-privacy/marmot-ts/mls");
const { hermesCryptoProvider, routeDefaultCryptoToHermes } = await import("../src/nostr/marmot/cryptoNative.ts");
// アプリ（runtime.native.ts）と同じく、既定の部品も WebCrypto を使わないものに向ける
if (HERMES) routeDefaultCryptoToHermes();
const { encodeValue, decodeValue } = await import("../src/nostr/marmot/codec.ts");
const { finalizeEvent, generateSecretKey, getPublicKey, matchFilters, nip44 } = await import("nostr-tools");

const rand = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 15000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`待っても起きませんでした：${what}`);
    await sleep(40);
  }
}

// ── 1. 暗号の部品を突き合わせる（WebCrypto のあるときだけ） ──
if (!HERMES) {
  const web = await mls.defaultCryptoProvider.getCiphersuiteImpl(1);
  const js = await hermesCryptoProvider.getCiphersuiteImpl(1);
  // MLS が使う salt は、空かハッシュの長さ（32）だけ
  for (const saltLen of [0, 32]) {
    const salt = rand(saltLen);
    const ikm = rand(48);
    const a = await web.kdf.extract(salt, ikm);
    const b = await js.kdf.extract(salt, ikm);
    assert.deepEqual(hex(b), hex(a), `KDF extract（salt ${saltLen}）`);
    for (const len of [1, 16, 32, 33, 64, 255]) {
      const info = rand(len % 40);
      assert.deepEqual(hex(await js.kdf.expand(b, info, len)), hex(await web.kdf.expand(a, info, len)), `KDF expand（${len}）`);
    }
  }
  ok("KDF（HKDF-SHA256）が WebCrypto 版と同じ");

  for (const [from, to, label] of [
    [web, js, "WebCrypto → iPhone 用"],
    [js, web, "iPhone 用 → WebCrypto"],
    [js, js, "iPhone 用どうし"],
  ]) {
    const kp = await to.hpke.generateKeyPair();
    const pubBytes = await to.hpke.exportPublicKey(kp.publicKey);
    const pub = await from.hpke.importPublicKey(pubBytes);
    const info = rand(20);
    const aad = rand(9);
    const plain = rand(300);
    const sealed = await from.hpke.seal(pub, plain, info, aad);
    assert.deepEqual(hex(await to.hpke.open(kp.privateKey, sealed.enc, sealed.ct, info, aad)), hex(plain), `${label}：seal → open`);
    const noAad = await from.hpke.seal(pub, plain, info);
    assert.deepEqual(hex(await to.hpke.open(kp.privateKey, noAad.enc, noAad.ct, info)), hex(plain), `${label}：aad なし`);
    // 中身を 1 ビット変えたら開けない
    const bad = sealed.ct.slice();
    bad[0] ^= 1;
    await assert.rejects(to.hpke.open(kp.privateKey, sealed.enc, bad, info, aad), `${label}：改ざんは開けない`);
    const exp = await from.hpke.exportSecret(pub, rand(0), 32, info);
    assert.deepEqual(hex(await to.hpke.importSecret(kp.privateKey, rand(0), exp.enc, 32, info)), hex(exp.secret), `${label}：export`);
    // 鍵をバイト列にして戻しても同じ鍵
    const privBytes = await to.hpke.exportPrivateKey(kp.privateKey);
    const again = await from.hpke.importPrivateKey(privBytes);
    assert.deepEqual(hex(await from.hpke.exportPrivateKey(again)), hex(privBytes), `${label}：秘密鍵の出し入れ`);
    const key = rand(16);
    const nonce = rand(12);
    assert.deepEqual(hex(await to.hpke.decryptAead(key, nonce, aad, await from.hpke.encryptAead(key, nonce, aad, plain))), hex(plain), `${label}：AEAD`);
    assert.deepEqual(hex(await from.hpke.encryptAead(key, nonce, undefined, plain)), hex(await to.hpke.encryptAead(key, nonce, undefined, plain)), `${label}：AEAD（aad なし）が同じ暗号文`);
  }
  // 同じ種から、同じ鍵の組になる
  const ikm = rand(32);
  const a = await web.hpke.deriveKeyPair(ikm);
  const b = await js.hpke.deriveKeyPair(ikm);
  assert.deepEqual(hex(await js.hpke.exportPublicKey(b.publicKey)), hex(await web.hpke.exportPublicKey(a.publicKey)), "deriveKeyPair の公開鍵");
  assert.deepEqual(hex(await js.hpke.exportPrivateKey(b.privateKey)), hex(await web.hpke.exportPrivateKey(a.privateKey)), "deriveKeyPair の秘密鍵");
  assert.equal(js.hpke.keyLength, web.hpke.keyLength);
  assert.equal(js.hpke.nonceLength, web.hpke.nonceLength);
  ok("HPKE・AEAD が WebCrypto 版と行き来できる");

  // 署名（Ed25519）も行き来できる
  const sig = await js.signature.keygen();
  const msg = rand(80);
  assert.equal(await web.signature.verify(sig.publicKey, msg, await js.signature.sign(sig.signKey, msg)), true);
  assert.equal(await js.signature.verify(sig.publicKey, msg, await web.signature.sign(sig.signKey, msg)), true);
  ok("署名（Ed25519）が WebCrypto 版と行き来できる");
  await assert.rejects(hermesCryptoProvider.getCiphersuiteImpl(2));
}

// ── 2・3. グループの流れ ──
/** メモリの中だけのリレー（つなぎ先はひとつ） */
function makeHub() {
  const events = [];
  const subs = new Set();
  const arr = (f) => (Array.isArray(f) ? f : [f]);
  return {
    events,
    network: () => ({
      async publish(relays, event) {
        if (!events.some((e) => e.id === event.id)) {
          events.push(event);
          for (const s of [...subs]) if (matchFilters(s.filters, event)) setTimeout(() => s.next?.(event), 0);
        }
        return Object.fromEntries(relays.map((url) => [url, { from: url, ok: true }]));
      },
      async request(_relays, filters) {
        const list = arr(filters);
        const out = [];
        for (const f of list) {
          const hit = events.filter((e) => matchFilters([f], e)).sort((a, b) => b.created_at - a.created_at);
          out.push(...(f.limit ? hit.slice(0, f.limit) : hit));
        }
        return [...new Map(out.map((e) => [e.id, e])).values()];
      },
      subscription(_relays, filters) {
        return {
          subscribe(observer) {
            const s = { filters: arr(filters), next: observer.next };
            subs.add(s);
            // リレーと同じく、いままでのものを先に配る
            for (const e of events.filter((x) => matchFilters(s.filters, x))) setTimeout(() => subs.has(s) && s.next?.(e), 0);
            return { unsubscribe: () => subs.delete(s) };
          },
        };
      },
      getUserInboxRelays: async () => [RELAY],
    }),
  };
}

const STORES = ["groups", "keyPackages", "invites", "ingest", "rewind", "removed", "lifecycle"];

function makePerson(hub, cryptoProvider, name) {
  const sk = generateSecretKey();
  const pubkey = getPublicKey(sk);
  const stores = Object.fromEntries(STORES.map((n) => [n, new InMemoryKeyValueStore()]));
  const histories = new Map();
  const clientId = hex(rand(32));
  const signer = {
    getPublicKey: async () => pubkey,
    signEvent: async (t) => finalizeEvent({ ...t }, sk),
    nip44: {
      encrypt: async (peer, text) => nip44.v2.encrypt(text, nip44.v2.utils.getConversationKey(sk, peer)),
      decrypt: async (peer, text) => nip44.v2.decrypt(text, nip44.v2.utils.getConversationKey(sk, peer)),
    },
  };
  const person = { name, pubkey, stores, histories, client: null, got: [], sync: null };
  person.start = () => {
    person.client = new MarmotClient({
      signer,
      network: hub.network(),
      groupStateStore: stores.groups,
      keyPackageStore: stores.keyPackages,
      inviteStore: stores.invites,
      ingestStateStore: stores.ingest,
      rewindStore: stores.rewind,
      removedMarkerStore: stores.removed,
      lifecycleStore: stores.lifecycle,
      historyFactory: GroupRumorHistory.makeFactory((groupId) => {
        const id = typeof groupId === "string" ? groupId : hex(groupId);
        if (!histories.has(id)) histories.set(id, new InMemoryKeyValueStore());
        return new KeyValueRumorHistoryBackend(histories.get(id));
      }),
      clientId,
      ...(cryptoProvider ? { cryptoProvider } : {}),
    });
    person.sync = person.client.groups.connectAll();
    return person.client;
  };
  person.stop = () => person.sync?.unsubscribe();
  person.texts = async (groupId) => {
    const group = await person.client.groups.get(groupId);
    return (await group.history.queryRumors({ kinds: [9] })).map((r) => r.content);
  };
  return person;
}

async function publishKeyPackage(person) {
  await person.client.keyPackages.ensurePublished({ relays: [RELAY], client: "noroshi" });
}

async function keyPackageOf(from, pubkey, group) {
  const found = await from.client.network.request([RELAY], [{ kinds: [30443], authors: [pubkey] }]);
  const sorted = found.sort((a, b) => b.created_at - a.created_at);
  const usable = group ? sorted.find((e) => group.evaluateKeyPackage(e).eligible) : sorted[0];
  assert.ok(usable, "鍵パッケージが見つかる");
  return usable;
}

async function acceptInvite(person) {
  const listening = await person.client.invites.listen([RELAY]);
  const invite = await until(async () => (await person.client.invites.getUnread())[0], `${person.name} に招待が届く`);
  assert.equal(await person.client.canJoinInvite(invite), true);
  const preview = await person.client.previewWelcome(invite);
  const { group } = await person.client.joinGroupFromWelcome({ welcomeRumor: invite });
  await person.client.invites.markAsRead(invite.id);
  listening.unsubscribe?.();
  await group.selfUpdate();
  for (const kp of await person.client.keyPackages.list()) if (kp.used) await person.client.keyPackages.rotate(kp.keyPackageRef);
  return { group, preview };
}

const say = (person, groupId, text) =>
  person.client.groups.send(groupId, createApplicationMessageIntent(createChatRumor({ pubkey: person.pubkey, content: text })));

async function flow(label, providerA, providerB) {
  const hub = makeHub();
  const alice = makePerson(hub, providerA, "alice");
  const bob = makePerson(hub, providerB, "bob");
  const carol = makePerson(hub, providerB, "carol");
  for (const p of [alice, bob, carol]) p.start();
  await publishKeyPackage(bob);
  await publishKeyPackage(carol);

  // 作る（bob を招待）→ bob が参加
  const group = await alice.client.groups.create("のろしの会", { relays: [RELAY], description: "テスト", invitees: [await keyPackageOf(alice, bob.pubkey)] });
  const id = group.idStr;
  assert.deepEqual(group.pendingWelcomes, []);
  const joined = await acceptInvite(bob);
  assert.equal(joined.preview.group?.name, "のろしの会");
  assert.equal(joined.group.idStr, id);

  // 送る・受け取る（両方向）
  await say(alice, id, "こんにちは");
  await until(async () => (await bob.texts(id)).includes("こんにちは"), "bob に届く");
  await say(bob, id, "やあ");
  await until(async () => (await alice.texts(id)).includes("やあ"), "alice に届く");

  // 人を足す（carol）
  await until(() => group.convergenceStatus === "Settled", "alice のグループが落ち着く");
  await alice.client.groups.invite(id, await keyPackageOf(alice, carol.pubkey, group));
  const carolJoined = await acceptInvite(carol);
  assert.equal(carolJoined.group.idStr, id);
  await until(() => group.snapshot.members.length === 3, "3 人になる");
  await say(carol, id, "はじめまして");
  await until(async () => (await alice.texts(id)).includes("はじめまして") && (await bob.texts(id)).includes("はじめまして"), "carol の声が 2 人に届く");

  // 名前を変える
  await until(() => group.convergenceStatus === "Settled", "落ち着く");
  await alice.client.groups.commit(id, { extraProposals: await Proposals.proposeUpdateMetadata({ name: "のろしの会 2" })(group.session.proposalContext()) });
  await until(() => joined.group.snapshot.groupData?.name === "のろしの会 2", "bob に新しい名前が届く");

  // 人を外す（bob）。外された人は、そのあとの声を読めない
  await until(() => group.convergenceStatus === "Settled", "落ち着く");
  await alice.client.groups.commit(id, { extraProposals: await Proposals.proposeRemoveUser(bob.pubkey)(group.session.proposalContext()) });
  await until(() => joined.group.status === "removed", "bob が外されたとわかる");
  await say(alice, id, "bob のいない話");
  await until(async () => (await carol.texts(id)).includes("bob のいない話"), "carol に届く");
  await sleep(200);
  assert.equal((await bob.texts(id)).includes("bob のいない話"), false, "外された bob には読めない");

  // 開き直す（同じ保存先から読み直して、続けて話せる）
  alice.stop();
  alice.start();
  const loaded = await alice.client.groups.loadAll();
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].snapshot.groupData?.name, "のろしの会 2");
  assert.equal((await alice.texts(id)).includes("こんにちは"), true, "開き直しても履歴が残る");
  await say(alice, id, "開き直したあと");
  await until(async () => (await carol.texts(id)).includes("開き直したあと"), "開き直したあとの声が届く");

  // 保存する値は、文字列にして戻しても同じ（iPhone・Android の SQLite 用）
  let values = 0;
  for (const person of [alice, bob, carol]) {
    for (const store of [...Object.values(person.stores), ...person.histories.values()]) {
      for (const key of await store.keys()) {
        const value = await store.getItem(key);
        // 記号（Symbol）のキーは保存しない（ブラウザの IndexedDB も同じ）
        assert.deepEqual(decodeValue(encodeValue(value)), structuredClone(value));
        values += 1;
      }
    }
  }
  assert.ok(values > 10);

  // 抜ける（carol）
  await until(async () => (await carol.client.groups.get(id)).convergenceStatus === "Settled", "落ち着く");
  await carol.client.groups.leave(id);
  await until(async () => (await alice.client.groups.get(id)).snapshot.members.length === 1, "carol が抜けて 1 人になる", 30000);

  // リレーに出たもの：グループのイベント（445）に、参加者の公開鍵は出ない
  const wire = hub.events.filter((e) => e.kind === 445);
  assert.ok(wire.length > 5);
  for (const e of wire) {
    assert.equal([alice.pubkey, bob.pubkey, carol.pubkey].includes(e.pubkey), false, "445 は使い捨ての鍵で署名する");
    assert.equal(e.tags.some((t) => t[0] === "p"), false);
  }
  for (const p of [alice, bob, carol]) p.stop();
  ok(`${label}：作る → 招待 → 送受信 → 人を足す → 名前 → 外す → 開き直す → 抜ける（保存した値 ${values} 個の出し入れも同じ）`);
}

if (HERMES) {
  await flow("iPhone のまね（WebCrypto なし）", hermesCryptoProvider, hermesCryptoProvider);
} else {
  await flow("WebCrypto 版どうし", undefined, undefined);
  await flow("WebCrypto 版が作り、iPhone 用の部品が参加", undefined, hermesCryptoProvider);
  await flow("iPhone 用の部品が作り、WebCrypto 版が参加", hermesCryptoProvider, undefined);

  // 3. iPhone のまねは、別のプロセスで（グローバルを消すので）
  const child = spawnSync(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url)], {
    env: { ...process.env, MARMOT_HERMES: "1" },
    stdio: "inherit",
  });
  if (child.status !== 0) {
    console.error("iPhone のまねでの確かめが失敗しました");
    process.exit(1);
  }
  // codec：印と同じキーを持つ値・入れ子も戻せる
  const tricky = { $noroshi: "u8", v: "00", a: [1n, new Uint8Array([1, 2, 255]), new Map([["k", new Set([1, "x"])]]), null, { d: new Date(5) }] };
  assert.deepEqual(decodeValue(encodeValue(tricky)), tricky);
  ok("codec：印と同じキー・入れ子の値も同じに戻る");
  console.log(`\nMarmot の確かめ：${passed} 件（と iPhone のまね）すべて通りました`);
}
process.exit(0);
