// Amethyst・動画と写真
import { nip19 } from "nostr-tools";
import path from "node:path";
import { BASE, ROOT, composeTool, contacts, forge, note, now, open, profile, publish, query, sendRaw, sleep, test, until, user, visible } from "../harness.mjs";

test("Amethyst・動画と写真：ライブ配信のカードからアプリの中の画面を開き、チャット（kind 1311）を書くと別のアカウントで読める（偽の署名・ミュートした人のチャットは出ない）", async () => {
  const me = user("e2e-live-me");
  const host = user("e2e-live-host");
  const viewer = user("e2e-live-viewer");
  const muted = user("e2e-live-muted");
  for (const u of [host, viewer, muted]) await profile(u);
  await contacts(me, [host]);
  await contacts(viewer, [host]);
  await publish(host, {
    kind: 30311,
    content: "",
    tags: [["d", "chat1"], ["title", "チャットの配信"], ["status", "live"], ["streaming", "https://example.com/live.m3u8"], ["p", host.pk, "", "host"]],
  });
  const coord = `30311:${host.pk}:chat1`;
  const naddr = nip19.naddrEncode({ kind: 30311, pubkey: host.pk, identifier: "chat1" });
  await publish(muted, { kind: 1311, created_at: now() - 30, content: "ミュートした人のチャット", tags: [["a", coord, "", "root"]] });
  await sendRaw(forge(viewer, { kind: 1311, created_at: now() - 20, content: "偽物のチャット", tags: [["a", coord, "", "root"]] }));
  const page = await open(me, { prefs: { mutedPubkeys: [muted.pk] } });
  await page.goto(`${BASE}/live`);
  await until(() => visible(page, "チャットの配信"), "ライブ配信が一覧に出ない", 15_000);
  await page.getByLabel(/^ライブ中：チャットの配信。押すと配信の画面を開きます/).filter({ visible: true }).first().click();
  await until(() => page.url().includes(`/stream/${naddr}`), "カードを押しても、アプリの中の配信の画面が開かない");
  // Chrome は HLS を読めないので、黒い枠にせずわけと「外で開く」を出す（読めるブラウザなら <video> で再生する）
  await until(
    async () => (await visible(page, /HLS/)) || (await page.locator('video[src*="live.m3u8"]').count()) > 0,
    "配信の映像も、再生できないわけも出ない",
  );
  await page.getByLabel("チャットに書く").fill("こんばんは、配信見てます");
  await page.getByLabel("チャットに送る").click();
  let mine;
  await until(
    async () => {
      mine = (await query({ kinds: [1311], authors: [me.pk] }))[0];
      return !!mine;
    },
    "チャット（kind 1311）が上がらない",
    15_000,
  );
  if (!mine.tags.some((t) => t[0] === "a" && t[1] === coord)) throw new Error("チャットの a タグが配信を指していない");
  await until(() => visible(page, "こんばんは、配信見てます"), "書いたチャットが画面に出ない");
  if (await visible(page, "ミュートした人のチャット")) throw new Error("ミュートした人のチャットを出した");

  // 別のアカウントで読める（ミュートしていないので、ほかの人のチャットも出る。偽の署名のものは出さない）
  const other = await open(viewer);
  await other.goto(`${BASE}/stream/${naddr}`);
  await until(() => visible(other, "こんばんは、配信見てます"), "別のアカウントでチャットが読めない", 15_000);
  await until(() => visible(other, "ミュートした人のチャット"), "ほかの人のチャットが読めない");
  if (await visible(other, "偽物のチャット")) throw new Error("署名の偽物のチャットを出した");
  // Zap の画面へ（配信に Zap）
  await other.getByLabel("配信に Zap を送る").click();
  await until(() => other.url().includes("/zap"), "配信の Zap の画面が開かない");
  return page;
});

test("Amethyst・動画と写真：動画の投稿（NIP-71）は動画のカードで出て、押すとその場で再生する。縦の短い動画も出て、ホームに「動画」を足せる", async () => {
  const me = user("e2e-video-me");
  const friend = user("e2e-video-friend");
  await profile(friend);
  await contacts(me, [friend]);
  const clip = `${BASE}/e2e-media/clip.webm`;
  const thumb = `${BASE}/e2e/icon-192.png`;
  const video = await publish(friend, {
    kind: 21,
    created_at: now() - 120,
    content: "夕焼けの動画です",
    tags: [["title", "夕焼けの丘"], ["imeta", `url ${clip}`, "m video/webm", "dim 160x90", `image ${thumb}`, "duration 2"], ["duration", "2"]],
  });
  await publish(friend, {
    kind: 34236,
    created_at: now() - 60,
    content: "縦の動画です",
    tags: [["d", "short1"], ["title", "縦のけむり"], ["imeta", `url ${clip}`, "m video/webm", "dim 90x160", `image ${thumb}`]],
  });
  await note(friend, "動画でないふつうの投稿", 30);
  const page = await open(me);
  await page.goto(`${BASE}/thread/${video.id}`);
  const card = page.getByLabel(/^動画「夕焼けの丘」、0:02。押すと再生/).filter({ visible: true });
  await until(async () => (await card.count()) > 0, "動画の投稿が、題と長さのある動画のカードで出ない", 15_000);
  await until(() => visible(page, "夕焼けの動画です"), "動画の説明が出ない");
  if ((await page.locator("video").count()) > 0) throw new Error("押す前から動画を読んでいる");
  await card.first().click();
  await until(async () => (await page.locator('video[src*="clip.webm"]').count()) > 0, "押しても、その場で動画を再生しない");
  await until(
    async () => page.locator('video[src*="clip.webm"]').first().evaluate((v) => v.readyState >= 1 || v.currentTime > 0),
    "動画が読み込まれない",
  );
  // ホームの「フォロー」にも、動画の投稿が並ぶ
  await page.goto(`${BASE}/`);
  await until(async () => (await page.getByLabel(/^動画「夕焼けの丘」/).filter({ visible: true }).count()) > 0, "フォローのタイムラインに動画の投稿が出ない", 15_000);
  // ＋ の「ホームのフィード」から「動画」を足す
  await page.goto(`${BASE}/home-feeds`);
  await until(async () => (await page.getByLabel("動画 をホームに足す", { exact: true }).count()) > 0, "足せるフィードに「動画」がない");
  await page.getByLabel("動画 をホームに足す", { exact: true }).click();
  await page.goto(`${BASE}/`);
  await until(async () => (await page.getByRole("tab", { name: "動画", exact: true }).count()) > 0, "ホームに「動画」が出ない", 15_000);
  await page.getByRole("tab", { name: "動画", exact: true }).click();
  await until(async () => (await page.getByLabel(/^動画「縦のけむり」、縦の動画。押すと再生/).filter({ visible: true }).count()) > 0, "「動画」に縦の短い動画が出ない", 15_000);
  await until(async () => (await page.getByLabel(/^動画「夕焼けの丘」/).filter({ visible: true }).count()) > 0, "「動画」にふつうの動画が出ない");
  if (await visible(page, "動画でないふつうの投稿")) throw new Error("「動画」に動画でない投稿が出た");
  return page;
});

test("Amethyst・動画と写真：写真を添付して「写真として出す」を選ぶと kind 20（imeta に写真、本文は説明）で上がり、タイムラインでも写真で出る", async () => {
  const me = user("e2e-pic-me");
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  await page.goto(`${BASE}/compose`);
  // 添付がないあいだは選べない
  await sleep(500);
  await page.getByLabel("そのほかの道具").filter({ visible: true }).first().click();
  await until(() => visible(page, "投稿のそのほか"), "「そのほか」が開かない");
  if ((await page.getByRole("button", { name: "写真として出す", exact: true }).count()) > 0) throw new Error("添付がないのに「写真として出す」が出ている");
  await page.locator("textarea").first().fill("丘の上の写真 #のろし");
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByLabel("画像・動画を添付").click()]);
  await chooser.setFiles(path.join(ROOT, "assets/icon/icon-512.png"));
  await until(async () => (await page.getByLabel("添付 1 に説明を付ける").count()) > 0, "選んだ写真が並ばない");
  await until(async () => (await page.getByLabel(/^添付 1（置いています）/).count()) === 0, "写真を置き終わらない");
  await composeTool(page, "写真として出す");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
  let ev;
  await until(
    async () => {
      ev = (await query({ kinds: [20], authors: [me.pk] }))[0];
      return !!ev;
    },
    "写真の投稿（kind 20）が上がらない",
    15_000,
  );
  if (ev.content !== "丘の上の写真 #のろし") throw new Error(`写真の投稿の本文が説明だけになっていない（${ev.content}）`);
  const imeta = ev.tags.find((t) => t[0] === "imeta") ?? [];
  const url = imeta.find((v) => v.startsWith("url "))?.slice(4);
  if (!url || !imeta.includes("m image/png")) throw new Error("写真の投稿の imeta に写真がない");
  if (!ev.tags.some((t) => t[0] === "x") || !ev.tags.some((t) => t[0] === "m" && t[1] === "image/png")) throw new Error("写真の投稿に x・m のタグがない");
  if ((await query({ kinds: [1], authors: [me.pk] })).length > 0) throw new Error("ふつうの投稿（kind 1）でも上げた");
  // タイムライン（フォロー。自分の投稿も並ぶ）に、写真のカードで出る
  await page.goto(`${BASE}/`);
  await until(() => visible(page, "丘の上の写真"), "写真の投稿がタイムラインに出ない", 15_000);
  const hash = url.split("/").pop().split(".")[0];
  await until(async () => (await page.locator(`img[src*="${hash}"]`).filter({ visible: true }).count()) > 0, "写真の投稿の写真がタイムラインに出ない");
  return page;
});
