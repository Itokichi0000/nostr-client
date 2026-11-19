// フェーズ 1（便利機能）の前半：自分へのメモ・聴いている曲・写真の投稿を画像のタブに・薪をくべる（docs/roadmap.md）
import fs from "node:fs";
import path from "node:path";
import { bytesToHex } from "@noble/hashes/utils.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { BASE, RELAY, ROOT, blobs, contacts, goInApp, note, noteMenuItem, now, open, profile, publish, query, rumorsFor, sleep, test, until, user, visible } from "../harness.mjs";

test("自分へのメモ：DM の一覧の上から開け、自分宛ての DM（NIP-17）として 1 通だけ送り、一覧に「自分へのメモ」として並ぶ。開き直しても読める", async () => {
  const me = user("e2e-memo-me");
  await profile(me);
  await publish(me, { kind: 10050, tags: [["relay", RELAY]] });
  const page = await open(me);
  await goInApp(page, "/dm");
  const entry = page.getByRole("link", { name: "自分へのメモを開く" }).filter({ visible: true }).first();
  await until(async () => (await entry.count()) > 0, "DM の一覧に「自分へのメモ」の入り口がない", 15_000);
  await entry.click();
  await until(async () => (await page.getByLabel("メッセージ", { exact: true }).filter({ visible: true }).count()) > 0, "自分へのメモの画面が開かない", 10_000);
  if (!(await visible(page, "自分へのメモ"))) throw new Error("会話の名前が「自分へのメモ」になっていない");
  await page.getByLabel("メッセージ", { exact: true }).fill("牛乳を買う https://example.com/memo");
  await page.getByLabel("送信", { exact: true }).click();
  // 自分宛ての封筒は 1 つだけ（相手宛てと自分宛ての控えで 2 つ送らない）
  await until(async () => (await rumorsFor(me, (r) => r.kind === 14 && r.content.startsWith("牛乳を買う"))).length > 0, "自分宛てのメモが届かない", 20_000);
  await sleep(1500);
  const wraps = await query({ kinds: [1059], "#p": [me.pk] });
  if (wraps.length !== 1) throw new Error(`自分宛ての封筒が 1 つでない（${wraps.length}）`);
  const [rumor] = await rumorsFor(me, (r) => r.kind === 14);
  if (rumor.pubkey !== me.pk || !rumor.tags.some((t) => t[0] === "p" && t[1] === me.pk)) throw new Error("メモの宛先が自分でない");
  // 吹き出しは 1 つ（届いた自分の封筒で、2 つにならない）
  await sleep(1000);
  const bubbles = await page.getByText("牛乳を買う", { exact: false }).filter({ visible: true }).count();
  if (bubbles !== 1) throw new Error(`メモの吹き出しが 1 つでない（${bubbles}）`);
  // 一覧：「自分へのメモ」の会話として並び、上の入り口は出さない
  await goInApp(page, "/dm");
  await until(() => visible(page, "自分へのメモ"), "一覧に「自分へのメモ」の会話が並ばない", 10_000);
  await sleep(500);
  if ((await page.getByRole("link", { name: "自分へのメモを開く" }).filter({ visible: true }).count()) > 0) throw new Error("メモを書いたあとも、上の入り口が出ている");
  // 開き直しても読める
  await page.goto(`${BASE}/dm/${me.pk}`);
  await until(() => visible(page, "牛乳を買う"), "開き直すと、メモが読めない", 20_000);
  // 遊び機能でオフにすると、入り口を出さない（メモのない別のアカウントで）
  const other = user("e2e-memo-off");
  await profile(other);
  const page2 = await open(other);
  await page2.evaluate(() => localStorage.setItem("noroshi.play.v1", JSON.stringify({ state: { on: { selfMemo: false }, fxOff: false, modes: {} }, version: 1 })));
  await page2.goto(`${BASE}/dm`);
  await sleep(2500);
  if ((await page2.getByRole("link", { name: "自分へのメモを開く" }).filter({ visible: true }).count()) > 0) throw new Error("オフにしたのに、自分へのメモの入り口が出る");
  return page;
});

test("聴いている曲（NIP-38 の music）：上げるとリレーに届き（15 分で消える・リンクは https だけ）、人のプロフィールに出る。期限切れ・オフのときは出さない", async () => {
  const me = user("e2e-music-me");
  const friend = user("e2e-music-friend");
  const stale = user("e2e-music-stale");
  await Promise.all([profile(me), profile(friend), profile(stale)]);
  await contacts(me, [friend, stale]);
  await publish(friend, { kind: 30315, content: "Blue Train – John Coltrane", tags: [["d", "music"], ["r", "https://example.com/blue-train"], ["expiration", String(now() + 600)]] });
  // 期限の切れた曲・https でないリンク
  await publish(stale, { kind: 30315, content: "きのうの曲", created_at: now() - 7200, tags: [["d", "music"], ["expiration", String(now() - 3600)]] });
  const page = await open(me);
  await goInApp(page, `/user/${friend.pk}`);
  const chip = page.getByLabel("聴いている曲：Blue Train – John Coltrane").filter({ visible: true }).first();
  await until(async () => (await chip.count()) > 0, "人のプロフィールに、聴いている曲が出ない", 15_000);
  if ((await chip.getAttribute("role")) !== "link") throw new Error("リンクのある曲が、押せる形になっていない");
  await goInApp(page, `/user/${stale.pk}`);
  await sleep(2000);
  if (await visible(page, "きのうの曲")) throw new Error("期限の切れた曲を出している");

  // 自分の曲を上げる
  await goInApp(page, "/");
  await page.getByLabel("空に合図を上げる").click();
  await page.getByLabel("聴いている曲の名前").fill("So What – Miles Davis");
  // https でないリンクでは上げられない
  await page.getByLabel("曲のリンク", { exact: true }).fill("javascript:alert(1)");
  await until(() => visible(page, "リンクは https:// で始まるものだけです"), "https でないリンクを断っていない");
  await page.getByLabel("曲のリンク", { exact: true }).fill("https://example.com/so-what");
  await page.getByRole("button", { name: "聴いている曲を上げる" }).click();
  let ev;
  await until(async () => !!(ev = (await query({ kinds: [30315], authors: [me.pk], "#d": ["music"] }))[0]), "聴いている曲がリレーに届かない", 15_000);
  if (ev.content !== "So What – Miles Davis") throw new Error(`曲の名前が違う（${ev.content}）`);
  const exp = Number(ev.tags.find((t) => t[0] === "expiration")?.[1]);
  if (!(exp > now() + 600 && exp <= now() + 15 * 60 + 5)) throw new Error(`曲の合図の期限が 15 分でない（あと ${exp - now()} 秒）`);
  if (ev.tags.find((t) => t[0] === "r")?.[1] !== "https://example.com/so-what") throw new Error("曲のリンク（r タグ）が付いていない");
  // ふつうの合図（general）は書き換えない
  if ((await query({ kinds: [30315], authors: [me.pk], "#d": ["general"] })).length > 0) throw new Error("曲を上げたら、ふつうの合図まで書いた");
  // 下ろせる
  await page.getByLabel("空に合図を上げる").click();
  await page.getByText("曲を下ろす：So What – Miles Davis", { exact: true }).click();
  await until(async () => (await query({ kinds: [30315], authors: [me.pk], "#d": ["music"] }))[0]?.content === "", "曲を下ろせない", 15_000);

  // 遊び機能でオフにすると、人の曲も出さない
  await page.evaluate(() => localStorage.setItem("noroshi.play.v1", JSON.stringify({ state: { on: { musicStatus: false }, fxOff: false, modes: {} }, version: 1 })));
  await page.goto(`${BASE}/user/${friend.pk}`);
  await until(() => visible(page, "e2e-music-friend"), "プロフィールが出ない", 15_000);
  await sleep(2000);
  if (await visible(page, "Blue Train – John Coltrane")) throw new Error("オフにしたのに、聴いている曲が出る");
  return page;
});

test("プロフィールの画像のタブに、写真の投稿（NIP-68 kind 20）も並ぶ。Kemuri（24 時間で消える写真）は、画像のタブにも投稿の一覧にも並べない", async () => {
  const me = user("e2e-grid-me");
  const friend = user("e2e-grid-friend");
  await Promise.all([profile(me), profile(friend)]);
  const png = fs.readFileSync(path.join(ROOT, "assets/icon/icon-192.png"));
  const put = (salt) => {
    const body = Buffer.concat([png, Buffer.from(salt)]);
    const hash = bytesToHex(sha256(body));
    blobs.set(hash, body);
    return { url: `${BASE}/blossom/${hash}.png`, hash };
  };
  const a = put("a");
  const b = put("b");
  const c = put("c");
  await publish(friend, { kind: 1, content: `ふつうの投稿の写真 ${a.url}`, tags: [["imeta", `url ${a.url}`, "m image/png", `x ${a.hash}`]] });
  await publish(friend, { kind: 20, content: "写真として出した投稿", tags: [["title", "写真として出した投稿"], ["imeta", `url ${b.url}`, "m image/png", `x ${b.hash}`]] });
  await publish(friend, { kind: 20, content: "これは Kemuri", tags: [["t", "noroshi-story"], ["expiration", String(now() + 3600)], ["imeta", `url ${c.url}`, "m image/png", `x ${c.hash}`]] });
  const page = await open(me);
  await goInApp(page, `/user/${friend.pk}`);
  await until(() => visible(page, "ふつうの投稿の写真"), "プロフィールに投稿が出ない", 15_000);
  // 投稿の一覧：写真の投稿は並ぶ・Kemuri は並ばない
  await until(() => visible(page, "写真として出した投稿"), "投稿の一覧に、写真の投稿（kind 20）が並ばない", 10_000);
  if (await visible(page, "これは Kemuri")) throw new Error("投稿の一覧に Kemuri が並んでいる");
  await page.getByRole("tab", { name: "画像", exact: true }).last().click();
  await until(async () => (await page.getByLabel(/^画像 \d+。タップで拡大/).filter({ visible: true }).count()) === 2, `画像のタブの写真が 2 枚でない（kind 1 と kind 20 で 2 枚のはず）`, 15_000);
  return page;
});

test("薪をくべる：ブックマークできたら小さな火が上がる（外したとき・遊び機能でオフのときは上げない）", async () => {
  const me = user("e2e-fire-me");
  const friend = user("e2e-fire-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  await note(friend, "薪にする投稿", 30);
  const page = await open(me);
  await until(() => visible(page, "薪にする投稿"), "投稿が出ない", 15_000);
  await page.evaluate(() => (window.__noroshiFx = []));
  await noteMenuItem(page, "ブックマーク");
  await until(async () => (await page.evaluate(() => window.__noroshiFx.join())) === "fire", "ブックマークしても、火の演出を出していない", 10_000);
  await until(async () => (await query({ kinds: [10003], authors: [me.pk] })).length > 0, "ブックマークがリレーに届かない", 15_000);
  // 外すときは上げない
  await page.evaluate(() => (window.__noroshiFx = []));
  await sleep(4200);
  await noteMenuItem(page, "ブックマークを外す");
  await until(() => visible(page, "ブックマークを外しました"), "ブックマークを外せない", 10_000);
  if ((await page.evaluate(() => window.__noroshiFx.length)) > 0) throw new Error("ブックマークを外したのに、火の演出を出した");
  // オフにすると上げない
  await page.evaluate(() => localStorage.setItem("noroshi.play.v1", JSON.stringify({ state: { on: { bookmarkFire: false }, fxOff: false, modes: {} }, version: 1 })));
  await page.goto(BASE);
  await until(() => visible(page, "薪にする投稿"), "投稿が出ない", 15_000);
  await page.evaluate(() => (window.__noroshiFx = []));
  await noteMenuItem(page, "ブックマーク");
  await until(() => visible(page, "ブックマークしました"), "ブックマークできない", 10_000);
  if ((await page.evaluate(() => window.__noroshiFx.length)) > 0) throw new Error("オフにしたのに、火の演出を出した");
  return page;
});
