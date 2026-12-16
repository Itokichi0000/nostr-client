// Apple Watch 版とやり取りする形（src/nostr/watch/watchSpec.ts）
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  answerableIds,
  buildPayload,
  clip,
  parseRequest,
  payloadKey,
  rememberDone,
  resultOf,
  safePicture,
  WATCH_DONE_KEEP,
  WATCH_MAX_ITEMS,
  WATCH_VERSION,
  type AlertLike,
} from "../../src/nostr/watch/watchSpec";

const hex = (c: string) => c.repeat(64);
const profile = (pk: string) => ({ name: `name-${pk.slice(0, 2)}`, picture: "https://example.com/a.png" });

const alerts: AlertLike[] = [
  { key: "r1", type: "reply", createdAt: 100, actors: [hex("a")], openId: hex("1"), targetId: hex("9"), text: "こんにちは" },
  { key: "l1", type: "like", createdAt: 200, actors: [hex("b"), hex("c")], targetId: hex("9"), reactions: [{ label: "🔥" }] },
  { key: "z1", type: "zap", createdAt: 50, actors: [hex("d")], targetId: hex("9"), sats: 21, text: "gm" },
  { key: "k1", type: "keyword", createdAt: 300, actors: [hex("e")], openId: hex("2") },
];

test("一覧：新しい順・ウォッチに出す種類だけ・未読を数える", () => {
  const p = buildPayload({ items: alerts, lastSeen: 90, signedIn: true, canSign: true, profile, snippetOf: () => "自分の投稿", now: 1 });
  assert.equal(p.v, WATCH_VERSION);
  assert.deepEqual(
    p.items.map((i) => i.key),
    ["l1", "r1", "z1"],
  );
  assert.equal(p.unread, 2);
  const like = p.items[0];
  assert.equal(like.others, 1);
  assert.equal(like.text, "🔥");
  assert.equal(like.snippet, "自分の投稿");
  assert.equal(like.replyTo, undefined);
  const reply = p.items[1];
  assert.equal(reply.replyTo, hex("1"));
  assert.equal(reply.snippet, undefined);
  assert.equal(p.items[2].sats, 21);
  assert.equal(p.items[2].unread, false);
});

test("一覧：出さない通知・ログインしていないとき・Tor のときの画像", () => {
  const silenced = buildPayload({ items: alerts, lastSeen: 0, signedIn: true, canSign: true, profile, silenced: (a) => a.key === "l1" });
  assert.deepEqual(
    silenced.items.map((i) => i.key),
    ["r1", "z1"],
  );
  assert.equal(silenced.unread, 2);
  const out = buildPayload({ items: alerts, lastSeen: 0, signedIn: false, canSign: true, profile });
  assert.equal(out.items.length, 0);
  assert.equal(out.canSign, false);
  const tor = buildPayload({ items: alerts, lastSeen: 0, signedIn: true, canSign: false, profile, pictures: false });
  assert.ok(tor.items.every((i) => i.picture === undefined));
  assert.equal(tor.canSign, false);
});

test("一覧：50 件で切るが、未読はすべて数える", () => {
  const many: AlertLike[] = Array.from({ length: 70 }, (_, n) => ({ key: `m${n}`, type: "mention", createdAt: 1000 + n, actors: [hex("a")], openId: hex("1") }));
  const p = buildPayload({ items: many, lastSeen: 0, signedIn: true, canSign: true, profile });
  assert.equal(p.items.length, WATCH_MAX_ITEMS);
  assert.equal(p.unread, 70);
});

test("文の手直し：見えない文字・長い nostr: を短く・長さで切る", () => {
  assert.equal(clip("a‮b​c", 10), "abc");
  assert.equal(clip(`見て nostr:npub1${"q".repeat(58)}`, 100), "見て npub1…");
  assert.equal(clip("あいうえおかきくけこ", 5), "あいうえお…");
  assert.equal(clip("   ", 5), undefined);
});

test("画像の URL：https で、家の中・onion・IP でないものだけ", () => {
  assert.equal(safePicture("https://example.com/x.png"), "https://example.com/x.png");
  assert.equal(safePicture("http://example.com/x.png"), undefined);
  assert.equal(safePicture("https://192.168.0.1/x.png"), undefined);
  assert.equal(safePicture("https://foo.onion/x.png"), undefined);
  assert.equal(safePicture("https://localhost/x.png"), undefined);
  assert.equal(safePicture("https://user@evil.com/x.png"), undefined);
});

test("頼み：形と宛先を確かめる", () => {
  const p = buildPayload({ items: alerts, lastSeen: 0, signedIn: true, canSign: true, profile });
  const allowed = answerableIds(p);
  const good = { v: WATCH_VERSION, id: "1E2D3C4B-0000-4000-8000-000000000000", action: "reply", target: hex("1"), text: " ありがとう ", at: 5 };
  assert.deepEqual(parseRequest(JSON.stringify(good), allowed), { ...good, text: "ありがとう" });
  assert.equal(parseRequest({ ...good, target: hex("9") }, allowed), null, "一覧にない投稿");
  assert.equal(parseRequest({ ...good, v: 2 }, allowed), null);
  assert.equal(parseRequest({ ...good, action: "zap" }, allowed), null);
  assert.equal(parseRequest({ ...good, id: "x" }, allowed), null);
  assert.equal(parseRequest({ ...good, text: "" }, allowed), null);
  assert.equal(parseRequest({ ...good, text: "あ".repeat(501) }, allowed), null);
  assert.equal(parseRequest("{", allowed), null);
  assert.ok(parseRequest({ ...good, action: "react", text: "🔥" }, allowed));
  assert.equal(parseRequest({ ...good, action: "react", text: "a b" }, allowed), null);
  assert.equal(parseRequest({ ...good, action: "react", text: "x".repeat(17) }, allowed), null);
});

test("済ませた頼み：同じ id は 1 つ・古いものから捨てる", () => {
  let done: string[] = [];
  for (let n = 0; n < WATCH_DONE_KEEP + 10; n++) done = rememberDone(done, `id-${n}`);
  assert.equal(done.length, WATCH_DONE_KEEP);
  assert.equal(done[0], "id-10");
  done = rememberDone(done, "id-50");
  assert.equal(done.at(-1), "id-50");
  assert.equal(done.filter((d) => d === "id-50").length, 1);
});

test("送り直しの印は時刻を見ない・結果の形", () => {
  const a = buildPayload({ items: alerts, lastSeen: 0, signedIn: true, canSign: true, profile, now: 1 });
  const b = buildPayload({ items: alerts, lastSeen: 0, signedIn: true, canSign: true, profile, now: 2 });
  assert.equal(payloadKey(a), payloadKey(b));
  assert.deepEqual(resultOf("abc", "sent"), { v: WATCH_VERSION, id: "abc", status: "sent" });
  assert.equal(resultOf("abc", "failed", "x".repeat(200)).error?.length, 121);
});
