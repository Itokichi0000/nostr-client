// 共同投稿のタグと承認の判定（src/nostr/collabTags.ts）
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  acceptsCollab,
  acceptTarget,
  cleanPeople,
  collabInvitees,
  collabTags,
  isCollabAccept,
  MAX_COLLABORATORS,
  orderAccepted,
  pendingCollaborators,
  withAcceptTag,
} from "../../src/nostr/collabTags";

const pk = (n: number) => n.toString(16).padStart(64, "0");
const A = pk(0xa);
const B = pk(0xb);
const C = pk(0xc);
const D = pk(0xd);
const E = pk(0xe);
const NOTE_ID = pk(0x100);

const note = (tags: string[][], extra: Partial<{ kind: number; pubkey: string; id: string }> = {}) => ({ id: NOTE_ID, pubkey: A, kind: 1, tags, ...extra });
const accept = (who: string, tags: string[][] = [["e", NOTE_ID], ["p", A], ["noroshi-collab", "accept"]], kind = 6) => ({ id: pk(0x200), pubkey: who, kind, tags });

test("投稿に付けるタグ：p と noroshi-collab を 1 人ずつ。書く本人・重なり・形のおかしなものは除き、3 人まで", () => {
  assert.deepEqual(collabTags([B], A), [["p", B], ["noroshi-collab", B]]);
  assert.deepEqual(collabTags([B, B, A, "npub1xyz", C], A), [["p", B], ["noroshi-collab", B], ["p", C], ["noroshi-collab", C]]);
  assert.equal(cleanPeople([B, C, D, E], A).length, MAX_COLLABORATORS);
  assert.deepEqual(cleanPeople([B, C, D, E], A), [B, C, D]);
  assert.deepEqual(collabTags([], A), []);
  // 大文字の 16 進数は受け付けない（Nostr の公開鍵は小文字）
  assert.deepEqual(collabTags([B.toUpperCase()], A), []);
});

test("書かれた人を読む：p タグもある人だけ・書いた本人は除く・kind 1 だけ・3 人まで", () => {
  assert.deepEqual(collabInvitees(note([["p", B], ["noroshi-collab", B]])), [B]);
  // p がない人は数えない（通知が届かず、承認しようがない）
  assert.deepEqual(collabInvitees(note([["noroshi-collab", B]])), []);
  // 書いた本人を自分で書いても入れない
  assert.deepEqual(collabInvitees(note([["p", A], ["noroshi-collab", A]])), []);
  // 形のおかしな値・重なり・空のタグ
  assert.deepEqual(collabInvitees(note([["p", B], ["noroshi-collab", B], ["noroshi-collab", B], ["noroshi-collab", "x"], ["noroshi-collab"], []])), [B]);
  // kind 1 でなければ読まない
  assert.deepEqual(collabInvitees(note([["p", B], ["noroshi-collab", B]], { kind: 20 })), []);
  const many = [B, C, D, E].flatMap((x) => [["p", x], ["noroshi-collab", x]]);
  assert.deepEqual(collabInvitees(note(many)), [B, C, D]);
  assert.deepEqual(collabInvitees(null), []);
  // 承認の印（"accept"）は公開鍵ではないので、投稿では読まない
  assert.deepEqual(collabInvitees(note([["noroshi-collab", "accept"]])), []);
});

test("承認の印：kind 6 で ['noroshi-collab','accept'] があるものだけ", () => {
  assert.equal(isCollabAccept(accept(B)), true);
  assert.equal(isCollabAccept(accept(B, [["e", NOTE_ID]])), false);
  assert.equal(isCollabAccept(accept(B, undefined, 7)), false);
  assert.equal(isCollabAccept(accept(B, [["noroshi-collab", B]])), false);
  assert.equal(acceptTarget(accept(B)), NOTE_ID);
  assert.equal(acceptTarget(accept(B, [["e", "bad"], ["noroshi-collab", "accept"]])), undefined);
});

test("承認として効くか：書かれた人の、その投稿を指すリポストだけ", () => {
  const n = note([["p", B], ["noroshi-collab", B], ["p", C], ["noroshi-collab", C]]);
  assert.equal(acceptsCollab(accept(B), n), true);
  assert.equal(acceptsCollab(accept(C), n), true);
  // 書かれていない人の「承認」は効かない（勝手に名前を並べられない）
  assert.equal(acceptsCollab(accept(D), n), false);
  // 投稿の作者本人の承認は効かない
  assert.equal(acceptsCollab(accept(A), n), false);
  // ほかの投稿を指すもの
  assert.equal(acceptsCollab(accept(B, [["e", pk(0x999)], ["noroshi-collab", "accept"]]), n), false);
  // 印のない、ふつうのリポスト
  assert.equal(acceptsCollab(accept(B, [["e", NOTE_ID], ["p", A]]), n), false);
  // kind 7（リアクション）に印を付けても効かない
  assert.equal(acceptsCollab(accept(B, undefined, 7), n), false);
  // 投稿の id がないもの
  assert.equal(acceptsCollab(accept(B), { ...n, id: undefined }), false);
});

test("承認のリポストのタグ：印を 1 つだけ足し、もとの配列は書き換えない", () => {
  const base = [["e", NOTE_ID, "wss://r"], ["p", A], ["p", C]];
  const out = withAcceptTag(base);
  assert.deepEqual(out, [...base, ["noroshi-collab", "accept"]]);
  assert.equal(base.length, 3);
  assert.deepEqual(withAcceptTag(out), out);
});

test("承認待ちと並び：書かれた順で、承認した人・まだの人に分ける", () => {
  const n = note([["p", B], ["noroshi-collab", B], ["p", C], ["noroshi-collab", C], ["p", D], ["noroshi-collab", D]]);
  assert.deepEqual(orderAccepted(n, [D, B]), [B, D]);
  assert.deepEqual(pendingCollaborators(n, [D, B]), [C]);
  // 書かれていない人が承認の一覧に入っていても並べない
  assert.deepEqual(orderAccepted(n, [E]), []);
  assert.deepEqual(pendingCollaborators(n, []), [B, C, D]);
});
