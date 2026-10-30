// Node >=22. Run: node --experimental-strip-types --import ./scripts/ts-extensionless.mjs --test scripts/test-group-collaboration.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { belongsToGroup, isConfirmedMember, replyParentId, threadRootId, threadMessages, uniqueGroupReactions, groupReactionMap, videoTimeLabel } from "../src/lib/groupChatModel.ts";
import { parseYouTubeUrl, firstYouTubeLink } from "../src/lib/youtube.ts";
const hex = (n) => n.toString(16).padStart(64, "0");
const e = (n, tags = [], overrides = {}) => ({ id: hex(n), pubkey: hex(500), kind: 9, content: "hello", tags: [["h", "room"], ...tags], created_at: n, ...overrides });
const root = e(1), child = e(2, [["e", root.id, "", "reply"]]), grandchild = e(3, [["e", child.id, "", "reply"]]);
const messages = [root, child, grandchild, e(4)];
const map = new Map(messages.map((x) => [x.id, x]));
test("room scope accepts exactly one matching h tag", () => assert.equal(belongsToGroup(root, "room"), true));
test("other group is rejected", () => assert.equal(belongsToGroup(root, "other"), false));
test("ambiguous h tags are rejected", () => assert.equal(belongsToGroup(e(5, [["h", "room"]]), "room"), false));
test("invalid event ids are rejected", () => assert.equal(belongsToGroup({ ...root, id: "bad" }, "room"), false));
test("saved room is not membership", () => assert.equal(isConfirmedMember(hex(500), [], []), false));
test("confirmed member can write", () => assert.equal(isConfirmedMember(hex(500), [hex(500)], []), true));
test("admin can write", () => assert.equal(isConfirmedMember(hex(500), [], [hex(500)]), true));
test("anonymous cannot write", () => assert.equal(isConfirmedMember(null, [hex(500)], []), false));
test("last reply tag is selected", () => assert.equal(replyParentId(e(5, [["e", hex(1), "", "root"], ["e", hex(2), "", "reply"]])), hex(2)));
test("nested replies resolve to root", () => assert.equal(threadRootId(grandchild, map), root.id));
test("thread filters unrelated messages", () => assert.deepEqual(threadMessages(messages, root.id).map((x) => x.id), [root.id, child.id, grandchild.id]));
test("missing root stays addressable", () => assert.equal(threadRootId(child, new Map()), root.id));
test("cyclic parent chain terminates", () => { const a = e(10, [["e", hex(11), "", "reply"]]); const b = e(11, [["e", hex(10), "", "reply"]]); assert.equal(threadRootId(a, new Map([[a.id, a], [b.id, b]])), a.id); });
const reaction = (n, overrides = {}) => e(n, [["e", root.id], ["p", root.pubkey], ["k", "9"]], { kind: 7, content: "+", ...overrides });
test("repeat likes from one person count once", () => assert.equal(uniqueGroupReactions([reaction(6), reaction(7)], root, "room", new Set()).length, 1));
test("likes from different people count separately", () => assert.equal(uniqueGroupReactions([reaction(6), reaction(7, { pubkey: hex(501) })], root, "room", new Set()).length, 2));
test("muted users do not count", () => assert.equal(uniqueGroupReactions([reaction(6)], root, "room", new Set([root.pubkey])).length, 0));
test("forged target author reference does not count", () => assert.equal(uniqueGroupReactions([reaction(6, { tags: [["h", "room"], ["e", root.id], ["p", hex(999)]] })], root, "room", new Set()).length, 0));
test("other room reactions do not count", () => assert.equal(uniqueGroupReactions([reaction(6)], root, "other", new Set()).length, 0));
test("zero video time is displayed", () => assert.equal(videoTimeLabel("0"), "0:00"));
test("hours are formatted", () => assert.equal(videoTimeLabel("3661"), "1:01:01"));
test("invalid video times are ignored", () => { for (const x of ["NaN", "-1", "1.2", "Infinity", "999999", "", undefined]) assert.equal(videoTimeLabel(x), null); });
const id = "M7lc1UVf-VE";
test("YouTube watch URL becomes no-cookie embed", () => assert.equal(parseYouTubeUrl(`https://www.youtube.com/watch?v=${id}`)?.embedUrl, `https://www.youtube-nocookie.com/embed/${id}?playsinline=1&autoplay=0`));
test("short URL preserves start time", () => assert.equal(parseYouTubeUrl(`https://youtu.be/${id}?t=1m30s`)?.startSeconds, 90));
test("shorts URL accepted", () => assert.equal(parseYouTubeUrl(`https://youtube.com/shorts/${id}`)?.id, id));
test("live URL accepted as individual video", () => assert.equal(parseYouTubeUrl(`https://youtube.com/live/${id}`)?.id, id));
test("hash time accepted", () => assert.equal(parseYouTubeUrl(`https://youtu.be/${id}#t=65`)?.startSeconds, 65));
test("untrusted hosts and credentials rejected", () => { for (const u of [`https://youtube.com.evil.test/watch?v=${id}`, `https://www.youtube.com@evil.test/watch?v=${id}`, `https://user@youtube.com/watch?v=${id}`, `javascript:alert(1)`, `https://youtube.com:444/watch?v=${id}`, `https://evil.test/${id}`]) assert.equal(parseYouTubeUrl(u), null); });
test("invalid IDs and playlists rejected", () => { for (const u of ["https://youtu.be/not-valid", "https://youtube.com/playlist?list=abc", "https://youtube.com/embed/%22onload=alert(1)"]) assert.equal(parseYouTubeUrl(u), null); });
test("timestamps are bounded", () => assert.equal(parseYouTubeUrl(`https://youtu.be/${id}?t=999999999`)?.startSeconds, 86400));
test("text extraction keeps surrounding prose", () => { const x = firstYouTubeLink(`Watch (https://youtu.be/${id}?t=2m). thanks`); assert.equal(x?.raw, `https://youtu.be/${id}?t=2m`); assert.equal(x?.video.startSeconds, 120); });
test("unrelated text is not an embed", () => assert.equal(firstYouTubeLink("https://example.com hello"), null));

test("one-pass reaction map matches per-message counting", () => {
  const other = e(20);
  const events = [reaction(6), reaction(7), reaction(8, { pubkey: hex(501) }), reaction(9, { tags: [["h", "room"], ["e", root.id], ["p", hex(999)]] }),
    e(12, [["e", other.id], ["p", other.pubkey]], { kind: 7, content: "🔥" }), reaction(13, { content: "x".repeat(65) }), reaction(14, { pubkey: hex(777) })];
  const muted = new Set([hex(777)]);
  const map = groupReactionMap(events, [root, other], "room", muted);
  for (const target of [root, other]) {
    const expected = uniqueGroupReactions(events, target, "room", muted).map((x) => x.id).sort();
    assert.deepEqual((map.get(target.id) ?? []).map((x) => x.id).sort(), expected);
  }
});
test("youtube link scan stays fast on long punctuation runs", () => {
  const started = Date.now();
  assert.equal(firstYouTubeLink(`https://a${".".repeat(40000)}x`), null);
  assert.ok(Date.now() - started < 200);
  assert.equal(firstYouTubeLink("見て https://youtu.be/dQw4w9WgXcQ。")?.raw, "https://youtu.be/dQw4w9WgXcQ");
});
