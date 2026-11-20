// 音声ルーム（Nests と同じ形）：部屋（30312）・いる（10312）の読み書き、声のサーバーの URL の確かめ、NIP-98 の札の組み立て
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  authBody,
  authEndpoint,
  canManage,
  canSpeak,
  endedTags,
  hasVoice,
  isAllowedAudioUrl,
  liveRooms,
  newRoomId,
  nip98Template,
  parseAudioRoom,
  parseAuthResponse,
  parsePresence,
  presenceByRoom,
  presenceTags,
  relayConnectUrl,
  roleOf,
  roomNamespace,
  roomTags,
  withSpeaker,
  type Presence,
} from "../../src/nostr/audioRooms/model";

const HOST = "a".repeat(64);
const BOB = "b".repeat(64);
const CAROL = "c".repeat(64);
const NOW = 1_800_000_000;
const D = "0f0e0d0c-0b0a-4908-8706-050403020100";

const nests = (extra: string[][] = [], created = NOW) => ({
  kind: 30312,
  pubkey: HOST,
  created_at: created,
  tags: roomTags(D, { title: "朝のおしゃべり", summary: "なんでも" }, HOST, created).concat(extra),
});

test("Nests の形の部屋を読む", () => {
  const r = parseAudioRoom(nests());
  assert.ok(r);
  assert.equal(r.title, "朝のおしゃべり");
  assert.equal(r.summary, "なんでも");
  assert.equal(r.status, "live");
  assert.equal(r.coord, `30312:${HOST}:${D}`);
  assert.equal(r.streaming, "https://moq.nostrnests.com:4443");
  assert.equal(r.auth, "https://moq-auth.nostrnests.com");
  assert.ok(hasVoice(r));
  assert.equal(roomNamespace(r), `nests/30312:${HOST}:${D}`);
});

test("NIP-53 の原文の形（room・service・closed）も読む", () => {
  const r = parseAudioRoom({ kind: 30312, pubkey: HOST, created_at: NOW, tags: [["d", "x"], ["room", "会議室"], ["status", "closed"], ["service", "https://meet.example.com/room"]] });
  assert.ok(r);
  assert.equal(r.title, "会議室");
  assert.equal(r.status, "ended");
  // 知らないホストの声のサーバーは使わない
  assert.equal(r.streaming, undefined);
  assert.equal(hasVoice(r), false);
});

test("LiveKit の部屋・題のない部屋・壊れた公開鍵は読まない", () => {
  assert.equal(parseAudioRoom({ kind: 30312, pubkey: HOST, tags: [["d", "x"], ["title", "t"], ["streaming", "wss+livekit://nostrnests.com"]] }), null);
  assert.equal(parseAudioRoom({ kind: 30312, pubkey: HOST, tags: [["d", "x"]] }), null);
  assert.equal(parseAudioRoom({ kind: 30312, pubkey: "zz", tags: [["d", "x"], ["title", "t"]] }), null);
  assert.equal(parseAudioRoom({ kind: 1, pubkey: HOST, tags: [["d", "x"], ["title", "t"]] }), null);
});

test("声のサーバーの URL：https で、受け付けるホストだけ", () => {
  assert.ok(isAllowedAudioUrl("https://moq-auth.nostrnests.com"));
  assert.ok(isAllowedAudioUrl("https://moq.nostrnests.com:4443/x"));
  assert.equal(isAllowedAudioUrl("http://moq-auth.nostrnests.com"), false);
  assert.equal(isAllowedAudioUrl("https://evil.example.com"), false);
  assert.equal(isAllowedAudioUrl("https://user:pw@moq-auth.nostrnests.com"), false);
  assert.equal(isAllowedAudioUrl("https://192.168.0.1"), false);
  assert.equal(isAllowedAudioUrl("https://moq-auth.nostrnests.com.evil.com"), false);
  assert.equal(isAllowedAudioUrl("https://moq-auth.nostrnests.com\\@evil.com"), false);
  assert.equal(isAllowedAudioUrl(42), false);
  // 開発のときだけ、このパソコンの http
  assert.equal(isAllowedAudioUrl("http://localhost:7790"), false);
  assert.ok(isAllowedAudioUrl("http://localhost:7790", undefined, true));
});

test("役目：作った人はホスト、p タグの speaker は話せる", () => {
  const r = parseAudioRoom(nests([["p", BOB, "", "Speaker"], ["p", CAROL, "", "admin"]]))!;
  assert.equal(roleOf(r, HOST), "host");
  assert.equal(roleOf(r, BOB), "speaker");
  assert.equal(roleOf(r, CAROL), "admin");
  assert.equal(roleOf(r, "d".repeat(64)), "listener");
  assert.equal(roleOf(r, null), "listener");
  assert.ok(canSpeak("speaker"));
  assert.equal(canSpeak("listener"), false);
  assert.ok(canManage("admin"));
  assert.equal(canManage("speaker"), false);
});

test("話す人にする・外す（ホストは変えない、知らないタグは残す）", () => {
  const base = nests().tags;
  const on = withSpeaker(base, BOB, true);
  assert.deepEqual(on.filter((t) => t[0] === "p" && t[1] === BOB), [["p", BOB, "", "speaker"]]);
  assert.equal(withSpeaker(on, BOB, true).filter((t) => t[1] === BOB).length, 1);
  const off = withSpeaker(on, BOB, false);
  assert.equal(off.some((t) => t[1] === BOB), false);
  // ホストを外そうとしても外れない
  assert.ok(withSpeaker(base, HOST, false).some((t) => t[0] === "p" && t[1] === HOST && t[3] === "host"));
  assert.ok(off.some((t) => t[0] === "relays"));
  assert.equal(withSpeaker(base, "nothex", true), base);
});

test("部屋を終える", () => {
  const tags = endedTags(nests().tags, NOW + 60);
  assert.deepEqual(tags.filter((t) => t[0] === "status"), [["status", "ended"]]);
  assert.deepEqual(tags.find((t) => t[0] === "ends"), ["ends", String(NOW + 60)]);
  assert.equal(parseAudioRoom({ kind: 30312, pubkey: HOST, tags })!.status, "ended");
});

test("いるのタグを読み書きする（10 分より古いものは数えない）", () => {
  const coord = `30312:${HOST}:${D}`;
  const tags = presenceTags(coord, { hand: true, publishing: false, muted: true, onstage: false });
  assert.deepEqual(tags[1], ["hand", "1"]);
  assert.deepEqual(presenceTags(null, { hand: false, publishing: false, muted: false, onstage: false }), []);
  const p = parsePresence({ kind: 10312, pubkey: BOB, created_at: NOW - 30, tags }, NOW);
  assert.ok(p);
  assert.equal(p.hand, true);
  assert.equal(p.muted, true);
  assert.equal(p.coord, coord);
  assert.equal(parsePresence({ kind: 10312, pubkey: BOB, created_at: NOW - 700, tags }, NOW), null);
  assert.equal(parsePresence({ kind: 10312, pubkey: BOB, created_at: NOW, tags: [["a", "1:x:y"]] }, NOW), null);
  // Nests の書き方（a タグが 2 つだけ）も読む
  assert.ok(parsePresence({ kind: 10312, pubkey: BOB, created_at: NOW, tags: [["a", coord], ["hand", "0"]] }, NOW));
});

test("ライブの部屋：だれかがいるか、10 分以内に出された部屋だけ。いる人の多い順", () => {
  const fresh = parseAudioRoom(nests([], NOW - 60))!;
  const old = parseAudioRoom({ ...nests([], NOW - 3600), tags: roomTags("old-room", { title: "古い" }, HOST, NOW - 3600) })!;
  const busy = parseAudioRoom({ kind: 30312, pubkey: BOB, created_at: NOW - 7200, tags: roomTags("busy", { title: "にぎやか" }, BOB, NOW - 7200) })!;
  const ended = parseAudioRoom({ kind: 30312, pubkey: CAROL, created_at: NOW - 30, tags: endedTags(roomTags("e", { title: "終わり" }, CAROL, NOW), NOW) })!;
  const pres: Presence[] = [BOB, CAROL].map((pk) => ({ pubkey: pk, coord: busy.coord, at: NOW - 10, hand: false, publishing: false, muted: false, onstage: false }));
  const list = liveRooms([fresh, old, busy, ended], presenceByRoom(pres), NOW);
  assert.deepEqual(
    list.map((r) => r.title),
    ["にぎやか", "朝のおしゃべり"],
  );
});

test("いるは 1 人につきいちばん新しいものだけ（別の部屋へ移った人は前の部屋から消える）", () => {
  const a = { pubkey: BOB, coord: "30312:x:a", at: NOW - 100, hand: false, publishing: false, muted: false, onstage: false };
  const b = { ...a, coord: "30312:x:b", at: NOW - 5 };
  const by = presenceByRoom([a, b]);
  assert.equal(by.get("30312:x:a"), undefined);
  assert.equal(by.get("30312:x:b")?.size, 1);
});

test("部屋の d は UUID v4 の形で、名前空間に使える", () => {
  const id = newRoomId(new Uint8Array(16).fill(255));
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.ok(roomNamespace({ pubkey: HOST, d: id }));
  assert.equal(roomNamespace({ pubkey: HOST, d: "空白 のある" }), null);
  assert.throws(() => newRoomId(new Uint8Array(4)));
});

test("NIP-98 の札：<auth>/auth へ、u と method だけ", () => {
  const url = authEndpoint("https://moq-auth.nostrnests.com/");
  assert.equal(url, "https://moq-auth.nostrnests.com/auth");
  const ev = nip98Template(url, "post", NOW);
  assert.equal(ev.kind, 27235);
  assert.deepEqual(ev.tags, [["u", url], ["method", "POST"]]);
  assert.equal(ev.created_at, NOW);
  assert.deepEqual(JSON.parse(authBody(`nests/30312:${HOST}:${D}`, true)), { namespace: `nests/30312:${HOST}:${D}`, publish: true });
});

test("札の返事は JWT の形だけ受け付ける", () => {
  assert.equal(parseAuthResponse({ token: "aaa.bbb.ccc" }), "aaa.bbb.ccc");
  assert.equal(parseAuthResponse({ token: "<script>" }), null);
  assert.equal(parseAuthResponse({ token: 1 }), null);
  assert.equal(parseAuthResponse(null), null);
  assert.equal(parseAuthResponse({ token: `${"a".repeat(9000)}.b.c` }), null);
});

test("声のサーバーにつなぐ URL", () => {
  assert.equal(relayConnectUrl("https://moq.nostrnests.com:4443/", `nests/30312:${HOST}:${D}`, "a.b.c"), `https://moq.nostrnests.com:4443/nests/30312:${HOST}:${D}?jwt=a.b.c`);
  assert.equal(relayConnectUrl("https://moq.nostrnests.com:4443", "nests/../x", "a.b.c"), null);
});
