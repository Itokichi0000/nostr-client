// 見た目・写真と動画・集まり：着せ替え・DM の写真と動画・予約送信・投票・コミュニティ・消える投稿・下書き・予定・Kemuri・NIP-29 の部屋・Web（nsite）・列の幅
import path from "node:path";
import { nip19, nip59 } from "nostr-tools";
import fs from "node:fs";
import { gcm } from "@noble/ciphers/aes.js";
import { hexToBytes } from "@noble/hashes/utils.js";
import { BASE, RELAY, ROOT, blobs, composeTool, contacts, fileWrap, goInApp, note, now, open, openFresh, profile, publish, query, rumorsFor, sendRaw, sleep, stubTranslator, test, until, user, visible } from "../harness.mjs";

test("着せ替え：初めはポップ（太い線のカードとボタン・浮いたタブバー・太い線の Kemuri の輪）。デザインを見本の絵で選ぶと、ホームの投稿もその形になる", async () => {
  const me = user("e2e-skin-me");
  const [a, b, c] = [user("e2e-skin-a"), user("e2e-skin-b"), user("e2e-skin-c")];
  await Promise.all([a, b, c].map(profile));
  await contacts(me, [a, b]);
  const n = await note(a, "着せ替えの確認の投稿", 120);
  const old = await note(c, "継がれた投稿", 600);
  await publish(b, { kind: 7, content: "+", tags: [["e", n.id], ["p", a.pk]] });
  await publish(b, { kind: 6, content: JSON.stringify(old), tags: [["e", old.id, RELAY], ["p", c.pk]] });
  await publish(a, { kind: 20, content: "けむり", created_at: now() - 300, tags: [["t", "noroshi-story"], ["expiration", String(now() + 86400)]] });
  const page = await open(me, { prefs: { themeMode: "light" } });
  await until(() => visible(page, "着せ替えの確認の投稿"), "投稿が出ない", 15_000);
  // 返信のボタンの見た目（ばねで沈む包み → 届くまで淡くする包み → 見た目）の線の太さ
  const face = () =>
    page.evaluate(() => {
      const btn = document.querySelector('[aria-label^="返信 "]');
      const f = btn?.firstElementChild?.firstElementChild?.firstElementChild;
      return f ? { top: parseFloat(getComputedStyle(f).borderTopWidth), bottom: parseFloat(getComputedStyle(f).borderBottomWidth) } : null;
    });
  await until(async () => (await page.getByTestId("post-frame-pop").count()) > 0, "初めの投稿が、ポップのカードになっていない");
  await until(async () => {
    const f = await face();
    return !!f && f.top >= 2 && f.top === f.bottom;
  }, "初めの投稿のボタンが、太い線の札になっていない");
  await until(() => visible(page, /つの丘を渡ってきた/), "リポストがけむりのリレーにならない", 15_000);
  // Kemuri の輪：色の輪のまわりに太い線（円が 3 つ）
  await until(
    async () => (await page.evaluate(() => document.querySelector('[aria-label*="の Kemuri 1 件"]')?.querySelectorAll("circle").length ?? 0)) >= 3,
    "Kemuri の輪が、ポップの太い線の輪にならない",
    15_000,
  );
  // 設定 → 見た目 → 色と投稿の見た目：上に見本、デザインは見本の絵から選ぶ
  await goInApp(page, "/settings");
  await page.getByLabel("見た目の設定").click();
  await page.getByLabel(/^色と投稿の見た目/).click();
  await until(() => page.getByLabel("投稿の見た目の見本").isVisible(), "見本が出ない");
  await until(() => visible(page, "今夜は駅前でハードウェアウォレットの勉強会。セルフカストディを始めたい人はぜひ #bitcoin"), "見本の投稿が出ない");
  if ((await page.getByRole("radio", { name: "デザイン：ポップ" }).getAttribute("aria-checked")) !== "true") throw new Error("初めのデザインが「ポップ」になっていない");
  for (const name of ["夜のポップ", "やわらか", "カラフル", "ステッカー帳", "いつもの"])
    if ((await page.getByRole("radio", { name: `デザイン：${name}` }).count()) === 0) throw new Error(`デザイン「${name}」がない`);
  // いつもの：もちもち（下のふちが厚いカード）。ポップのカードはなくなる
  await page.getByRole("radio", { name: "デザイン：いつもの" }).click();
  await until(async () => (await page.getByLabel("投稿の見た目の見本").getByTestId("post-frame-pop").count()) === 0, "見本が「いつもの」の形にならない");
  await goInApp(page, "/");
  await until(() => visible(page, "着せ替えの確認の投稿"), "投稿が出ない", 15_000);
  await until(async () => (await page.getByTestId("post-frame-pop").count()) === 0, "「いつもの」を選んでも、ポップのカードのまま");
  await until(async () => {
    const f = await face();
    return !!f && f.bottom >= 3 && f.top === 0;
  }, "「いつもの」のボタンが、もちもち（下に厚み）にならない");
  // カラフル：投稿のカードを人の色で塗る（白くない）
  await goInApp(page, "/look");
  await page.getByRole("radio", { name: "デザイン：カラフル" }).click();
  await goInApp(page, "/");
  await until(async () => {
    const bg = await page.evaluate(() => {
      const card = document.querySelector('[data-testid="post-frame-pop"]');
      return card ? getComputedStyle(card).backgroundColor : null;
    });
    return !!bg && bg !== "rgb(255, 255, 255)";
  }, "カラフルの投稿のカードが、人の色にならない", 15_000);
  // 見本の人の名前は、見本の画面を閉じたら残らない
  if (await visible(page, "ノード太郎")) throw new Error("見本の人の名前が残っている");
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("sats-os-nostr.prefs") ?? "{}").state);
  if (saved.skin !== "colorful") throw new Error(`着せ替えが保存されない：${JSON.stringify(saved.skin)}`);
  return page;
});

test("設定：DM を受け取るリレーを公開していない人には、おすすめを入れた形で出し、そのまま公開できる", async () => {
  const me = user("e2e-dminbox-me");
  await profile(me);
  const page = await open(me);
  await page.goto(`${BASE}/settings?section=dmRelays`);
  await until(() => visible(page, /まだ公開していません。おすすめのリレーを入れてあります/), "DM を受け取るリレーに、おすすめが入っていない", 15_000);
  if (process.env.E2E_SHOTS) {
    await page.getByText(/まだ公開していません。おすすめのリレーを入れてあります/).scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(process.env.E2E_SHOTS, "dm-inbox-suggested.png") });
  }
  // 「署名して公開」は DM のリレーの欄のもの（リレー一覧の欄にもある）
  const group = page.getByText("まだ公開していません。おすすめのリレーを入れてあります", { exact: false }).locator("xpath=ancestor::div[.//*[text()='署名して公開']][1]");
  await group.getByText("署名して公開", { exact: true }).click();
  await until(async () => (await query({ kinds: [10050], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "relay" && t[1].startsWith(RELAY))), "おすすめの DM 用リレーが公開されない", 15_000);
  await until(async () => !(await visible(page, /まだ公開していません/)), "公開したあとも「まだ公開していません」が出ている");
  return page;
});

test("DM：パソコンでは吹き出しにマウスを乗せるとボタンが出て、相手のメッセージにスタンプを付け、写真をコピーできる", async () => {
  const me = user("e2e-dmstamp-me");
  const friend = user("e2e-dmstamp-friend");
  await profile(friend);
  const first = nip59.wrapEvent({ kind: 14, created_at: now() - 30, content: "スタンプちょうだい", tags: [["p", me.pk]] }, friend.sk, me.pk);
  await sendRaw(first);
  const target = nip59.unwrapEvent(first, me.sk);
  await sendRaw(fileWrap(friend, me.pk, fs.readFileSync(path.join(ROOT, "assets/icon/icon-192.png")), "image/png"));
  const page = await open(me, { width: 1280, height: 860, prefs: { mediaServer: `${BASE}/blossom` } });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
  await page.goto(`${BASE}/dm/${friend.pk}`);
  await until(() => visible(page, "スタンプちょうだい"), "届いた DM が出ない", 15_000);
  // 写真が出るのを待ってから（あとから写真が出ると、会話が上へずれて、マウスの下が写真の吹き出しに替わる）
  const photo = page.getByLabel(/暗号化された写真。タップで拡大/).first();
  await until(async () => (await photo.count()) > 0, "相手の写真が出ない", 15_000);
  await sleep(800);
  // マウスを乗せると、リアクション・スタンプのボタンが出る
  const bubble = page.getByLabel(/：スタンプちょうだい$/).first();
  await bubble.hover();
  // 出たボタンのうち、乗せた吹き出しのそばのもの（写真の吹き出しのボタンが残っていることがある）
  const at = await bubble.boundingBox();
  const buttons = page.getByLabel("リアクション・スタンプ・コピー");
  await buttons.first().waitFor();
  let best = null;
  for (const b of await buttons.all()) {
    const box = await b.boundingBox();
    if (!box) continue;
    const d = Math.abs(box.y + box.height / 2 - (at.y + at.height / 2));
    if (!best || d < best.d) best = { b, d };
  }
  await best.b.click();
  if (process.env.E2E_SHOTS) {
    await sleep(500);
    await page.screenshot({ path: path.join(process.env.E2E_SHOTS, "dm-stamp-menu.png") });
  }
  await page.getByLabel(/^のろしスタンプ .+ を付ける$/).first().click();
  await until(
    async () =>
      (await rumorsFor(friend, (r) => r.kind === 7)).some(
        (r) => r.tags.some((t) => t[0] === "e" && t[1] === target.id) && r.tags.some((t) => t[0] === "emoji" && t[1].startsWith("noroshi_")),
      ),
    "相手のメッセージにスタンプ（emoji タグつきのリアクション）が付かない",
    20_000,
  );
  // 相手の写真をコピーする
  await photo.click({ delay: 700 });
  await page.getByText("画像をコピー", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "画像をコピーしました"), "画像をコピーしたと出ない");
  const types = await page.evaluate(async () => (await navigator.clipboard.read()).flatMap((i) => [...i.types]));
  if (!types.includes("image/png")) throw new Error(`クリップボードに画像が入っていない：${types.join(", ")}`);
  return page;
});

test("重さ：投稿を開いても、裏に隠れたホームの一覧が全部の行を描かない（Web 版で固まらない）", async () => {
  const me = user("e2e-hidden-me");
  const people = Array.from({ length: 10 }, (_, i) => user(`e2e-hidden-${i}`));
  for (const p of people) await profile(p);
  await contacts(me, people);
  for (let i = 0; i < 120; i++) await note(people[i % 10], `隠れた一覧 ${i} の本文`, 3000 - i * 10);
  const page = await open(me);
  await until(() => visible(page, /^隠れた一覧 \d+ の本文$/), "投稿が出ない", 15_000);
  await sleep(2500);
  const count = () => page.evaluate(() => document.getElementsByTagName("*").length);
  const home = await count();
  await page.getByText(/^隠れた一覧 \d+ の本文$/).filter({ visible: true }).first().click();
  await until(() => page.url().includes("/thread/"), "投稿が開かない");
  await sleep(2000);
  const thread = await count();
  if (thread > home * 1.6) throw new Error(`投稿を開くと、裏のホームが全部の行を描いている（部品 ${home} → ${thread}）`);
  // 戻るとホームの一覧がそのまま出る
  await page.goBack();
  await until(() => visible(page, /^隠れた一覧 \d+ の本文$/), "戻ったホームに投稿が出ない", 10_000);
  return page;
});

test("DM：画像は暗号化してから置き、相手は鍵で開ける（NIP-17 kind 15）", async () => {
  const me = user("e2e-dmimg-me");
  const peer = user("e2e-dmimg-peer");
  await profile(peer);
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  await page.goto(`${BASE}/dm/${peer.pk}`);
  await sleep(1000);
  const file = path.join(ROOT, "assets/icon/icon-192.png");
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByLabel("写真・動画を送る（暗号化）").click()]);
  await chooser.setFiles(file);
  // 選んだ写真は、まず送る前の欄に置く（まだ送らない）
  await until(async () => (await page.getByLabel("送る前の写真・動画 1 個").filter({ visible: true }).count()) > 0, "選んだ写真が送る前の欄に置かれない", 5000);
  await sleep(1500);
  if ((await rumorsFor(peer, (r) => r.kind === 15)).length > 0) throw new Error("選んだだけで、写真が送られた");
  if ((await page.getByLabel(/暗号化された写真/).filter({ visible: true }).count()) > 0) throw new Error("選んだだけで、写真の吹き出しが出た");
  // 外す・足すができる
  const [chooser2] = await Promise.all([page.waitForEvent("filechooser"), page.getByLabel("写真・動画を足す").click()]);
  await chooser2.setFiles(file);
  await until(async () => (await page.getByLabel("送る前の写真・動画 2 個").filter({ visible: true }).count()) > 0, "足した写真が送る前の欄に並ばない");
  await page.getByLabel("2 つ目の写真を外す").click();
  await until(async () => (await page.getByLabel("送る前の写真・動画 1 個").filter({ visible: true }).count()) > 0, "× で写真を外せない");
  // ひとことを添えて送信を押すと、写真を送ってから文を送る
  await page.getByLabel("メッセージ", { exact: true }).fill("写真を送ります");
  await page.getByLabel("送信", { exact: true }).click();
  // 押したらすぐ、写真の吹き出しが出て、送る前の欄は空になる（アップロードが終わるのを待たない）
  await until(async () => (await page.getByLabel(/暗号化された写真/).filter({ visible: true }).count()) > 0, "送信を押しても写真が吹き出しに出ない", 5000);
  if ((await page.getByLabel(/送る前の写真・動画/).filter({ visible: true }).count()) > 0) throw new Error("送ったあとも送る前の欄に写真が残っている");
  let rumor;
  await until(
    async () => {
      rumor = (await rumorsFor(peer, (r) => r.kind === 15))[0];
      return !!rumor;
    },
    "暗号化した画像（kind 15）が相手に届かない",
    20_000,
  );
  const tag = (n) => rumor.tags.find((t) => t[0] === n)?.[1];
  if (tag("encryption-algorithm") !== "aes-gcm") throw new Error("暗号化の方式が aes-gcm でない");
  const stored = blobs.get(tag("x"));
  if (!stored) throw new Error("暗号化した画像がサーバーにない");
  const plain = gcm(hexToBytes(tag("decryption-key")), hexToBytes(tag("decryption-nonce"))).decrypt(new Uint8Array(stored));
  if (Buffer.compare(Buffer.from(plain), fs.readFileSync(file)) !== 0) throw new Error("相手の鍵で開いた画像が、元の画像と違う");
  if (Buffer.compare(Buffer.from(stored), fs.readFileSync(file)) === 0) throw new Error("サーバーに暗号化していない画像が置かれている");
  await until(async () => (await rumorsFor(peer, (r) => r.kind === 14 && r.content === "写真を送ります")).length > 0, "写真に添えたひとことが届かない", 15_000);
  if ((await rumorsFor(peer, (r) => r.kind === 15)).length !== 1) throw new Error("外した写真まで送られた");
  return page;
});

test("DM：ほかのアプリから届いた暗号化された写真（kind 15）を復号して出し、開き直しても出る", async () => {
  const me = user("e2e-dmfile-me");
  const friend = user("e2e-dmfile-friend");
  await profile(friend);
  await sendRaw(nip59.wrapEvent({ kind: 14, created_at: now() - 5, content: "写真を送ります", tags: [["p", me.pk]] }, friend.sk, me.pk));
  await sendRaw(fileWrap(friend, me.pk, fs.readFileSync(path.join(ROOT, "assets/icon/icon-192.png")), "image/png", { badHash: true }));
  const page = await open(me);
  await page.goto(`${BASE}/dm`);
  await until(() => visible(page, "📷 写真"), "一覧の最後のメッセージに「写真」と出ない", 15_000);
  await page.goto(`${BASE}/dm/${friend.pk}`);
  await until(() => visible(page, "写真を送ります"), "文の DM が出ない", 10_000);
  const blobImages = () => page.locator('img[src^="blob:"]').filter({ visible: true }).count();
  await until(async () => (await blobImages()) > 0, "暗号化された写真を復号して出していない（x が元のファイルのハッシュでも開けるはず）", 15_000);
  await page.reload();
  await until(async () => (await blobImages()) > 0, "開き直すと写真が出ない", 20_000);
  return page;
});

test("DM：暗号化された動画は、押すと復号してその場で再生する（再生できない中身なら、黒い枠にせずわけを出す）", async () => {
  const me = user("e2e-dmvideo-me");
  const friend = user("e2e-dmvideo-friend");
  await profile(friend);
  // 中身は本物の動画でなくてよい（復号して <video> に渡すところまでを見る）
  await sendRaw(fileWrap(friend, me.pk, Buffer.from("not really a video, but encrypted like one"), "video/mp4"));
  const page = await open(me);
  await page.goto(`${BASE}/dm/${friend.pk}`);
  await until(async () => (await page.getByLabel(/暗号化された動画/).filter({ visible: true }).count()) > 0, "動画の吹き出しが出ない", 15_000);
  if ((await page.locator('video[src^="blob:"]').count()) > 0) throw new Error("押す前から動画を読んでいる");
  await page.getByLabel(/暗号化された動画/).filter({ visible: true }).first().click();
  // 復号したものを動画の部品に渡す（中身が動画でないので、すぐ「再生できない」に替わることがある）
  await until(
    async () => (await page.locator('video[src^="blob:"]').count()) > 0 || (await visible(page, "再生できない形式の動画です")),
    "押しても、復号した動画を再生しない",
    10_000,
  );
  await until(() => visible(page, "再生できない形式の動画です"), "再生できない中身なのに、黒い枠のままわけを出さない", 10_000);
  return page;
});

test("DM：ほかのアプリのカスタム絵文字は絵で出し、本文の動画の URL はその場で再生できる", async () => {
  const me = user("e2e-dmemoji-me");
  const friend = user("e2e-dmemoji-friend");
  await profile(friend);
  await sendRaw(
    nip59.wrapEvent(
      { kind: 14, created_at: now() - 10, content: "きらきら :e2e_star:", tags: [["p", me.pk], ["emoji", "e2e_star", `${BASE}/e2e/icon-192.png`]] },
      friend.sk,
      me.pk,
    ),
  );
  await sendRaw(nip59.wrapEvent({ kind: 14, created_at: now(), content: `動画です ${BASE}/e2e/clip.mp4`, tags: [["p", me.pk]] }, friend.sk, me.pk));
  const page = await open(me);
  await page.goto(`${BASE}/dm/${friend.pk}`);
  await until(() => visible(page, "きらきら"), "絵文字の DM が出ない", 15_000);
  if (await visible(page, ":e2e_star:")) throw new Error("カスタム絵文字が文字のまま");
  await until(async () => (await page.getByLabel("動画を再生").filter({ visible: true }).count()) > 0, "本文の動画の URL に再生ボタンが出ない", 5000);
  return page;
});

test("予約送信：時刻を決めた投稿は、その時刻になってから上がる", async () => {
  const me = user("e2e-sched-me");
  const page = await open(me, { clock: true });
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("予約した投稿です");
  await composeTool(page, "予約して送る");
  await page.getByText("この時刻に予約").click();
  await until(() => visible(page, /に予約/), "予約の時刻が投稿画面に出ない");
  await page.getByText("予約する", { exact: true }).filter({ visible: true }).last().click();
  await sleep(2500);
  if ((await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "予約した投稿です")) throw new Error("時刻より前に上がってしまった");
  await page.goto(`${BASE}/scheduled`);
  await until(() => visible(page, "予約した投稿です"), "予約の一覧に出ない");
  // 時計を 1 時間 10 分進める（見張りは 20 秒ごと）
  await page.clock.setSystemTime(Date.now() + 70 * 60_000);
  await until(
    async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "予約した投稿です"),
    "時刻を過ぎても予約した投稿が上がらない",
    40_000,
  );
  await until(() => visible(page, "予約はありません"), "送ったあとも予約の一覧に残っている");
  return page;
});

test("タイムカプセル：封をした DM は、選んだ日に相手へ届く", async () => {
  const me = user("e2e-capsule-me");
  const peer = user("e2e-capsule-peer");
  await profile(peer);
  const page = await open(me, { clock: true });
  await page.goto(`${BASE}/dm/${peer.pk}`);
  await sleep(1000);
  await page.getByLabel("メッセージ", { exact: true }).fill("一か月後のあなたへ");
  await page.getByLabel("あとで送る（予約・タイムカプセル）").click();
  await page.getByText("タイムカプセル", { exact: true }).filter({ visible: true }).click();
  await page.getByText("この日に届ける").click();
  await until(() => visible(page, /予約 1 件/), "会話の下に予約が出ない");
  await sleep(2500);
  if ((await rumorsFor(peer, (r) => r.content === "一か月後のあなたへ")).length > 0) throw new Error("選んだ日より前に届いてしまった");
  await page.clock.setSystemTime(Date.now() + 31 * 86400_000);
  await until(async () => (await rumorsFor(peer, (r) => r.content === "一か月後のあなたへ")).length > 0, "選んだ日を過ぎても届かない", 40_000);
  const [r] = await rumorsFor(peer, (x) => x.content === "一か月後のあなたへ");
  if (r.created_at < now() + 29 * 86400) throw new Error("中身の時刻が、選んだ日になっていない");
  return page;
});

test("投票（NIP-88）：投票を作れて、届いた投票に答えられる", async () => {
  const me = user("e2e-poll-me");
  const page = await open(me);
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("好きな時間は？");
  await composeTool(page, "投票を作る");
  await page.getByLabel("選択肢 1", { exact: true }).fill("朝");
  await page.getByLabel("選択肢 2", { exact: true }).fill("夜");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(
    async () =>
      (await query({ kinds: [1068], authors: [me.pk] })).some(
        (e) => e.content === "好きな時間は？" && e.tags.filter((t) => t[0] === "option").map((t) => t[2]).join() === "朝,夜",
      ),
    "投票（kind 1068）が選択肢つきで上がらない",
    15_000,
  );
  const friend = user("e2e-poll-friend");
  await profile(friend);
  const poll = await publish(friend, {
    kind: 1068,
    content: "どっちが好き？",
    tags: [["option", "x", "いぬ"], ["option", "y", "ねこ"], ["polltype", "singlechoice"], ["endsAt", String(now() + 3600)]],
  });
  await page.goto(`${BASE}/thread/${poll.id}`);
  await until(() => visible(page, "ねこ"), "投票の選択肢が出ない", 15_000);
  await page.getByLabel(/^ねこ/).first().click();
  await until(
    async () => (await query({ kinds: [1018], authors: [me.pk] })).some((r) => r.tags.some((t) => t[0] === "e" && t[1] === poll.id) && r.tags.some((t) => t[0] === "response" && t[1] === "y")),
    "投票の答え（kind 1018）が上がらない",
    15_000,
  );
  await until(() => visible(page, "1 人が投票"), "答えたあと、数が出ない");
  return page;
});

test("コミュニティ（NIP-72）：作って、届いた投稿を承認でき、ほかのコミュニティにも投稿できる", async () => {
  const me = user("e2e-comm-me");
  const page = await open(me);
  await page.goto(`${BASE}/community-new`);
  await page.getByLabel("コミュニティの名前").fill("のろしの丘");
  await page.getByLabel("コミュニティの説明").fill("テストの集まり");
  await page.getByText("作る", { exact: true }).filter({ visible: true }).last().click();
  let def;
  await until(async () => {
    def = (await query({ kinds: [34550], authors: [me.pk] }))[0];
    return !!def;
  }, "コミュニティの定義（kind 34550）が上がらない", 15_000);
  const coord = `34550:${me.pk}:${def.tags.find((t) => t[0] === "d")[1]}`;
  await until(async () => (await query({ kinds: [10004], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "a" && t[1] === coord)), "作ったコミュニティが参加一覧（kind 10004）に入らない", 15_000);
  // ほかの人の投稿（kind 1111）が届く → 承認待ちから承認する
  const member = user("e2e-comm-member");
  await profile(member);
  const post = await publish(member, { kind: 1111, content: "はじめて投稿します", tags: [["A", coord, ""], ["a", coord, ""], ["K", "34550"], ["k", "34550"], ["P", me.pk], ["p", me.pk]] });
  await until(() => visible(page, "承認待ち"), "モデレーターに「承認待ち」が出ない", 15_000);
  await page.getByText("承認待ち", { exact: true }).click();
  await until(() => visible(page, "はじめて投稿します"), "承認待ちに投稿が出ない", 15_000);
  await page.getByText("承認する", { exact: true }).first().click();
  await until(async () => (await query({ kinds: [4550], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "e" && t[1] === post.id)), "承認（kind 4550）が上がらない", 15_000);
  await page.getByText("承認済み", { exact: true }).click();
  await until(() => visible(page, "はじめて投稿します"), "承認した投稿が「承認済み」に出ない", 15_000);
  // ほかの人のコミュニティに投稿する
  const owner = user("e2e-comm-owner");
  await profile(owner);
  await publish(owner, { kind: 34550, content: "", tags: [["d", "other"], ["name", "よその丘"], ["description", "x"], ["p", owner.pk, "", "moderator"]] });
  await page.goto(`${BASE}/community/${nip19.naddrEncode({ kind: 34550, pubkey: owner.pk, identifier: "other" })}`);
  await until(() => visible(page, "よその丘"), "コミュニティが開けない", 15_000);
  await page.getByText("ここに投稿", { exact: true }).click();
  await page.locator("textarea").first().fill("よその丘へ");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(
    async () => (await query({ kinds: [1111], authors: [me.pk] })).some((e) => e.content === "よその丘へ" && e.tags.some((t) => t[0] === "A" && t[1] === `34550:${owner.pk}:other`)),
    "コミュニティへの投稿（kind 1111、A タグ）が上がらない",
    15_000,
  );
  return page;
});

test("消える投稿（NIP-40）：時刻を過ぎた投稿は出さず、投稿画面から消える投稿を上げられる", async () => {
  const me = user("e2e-exp-me");
  const friend = user("e2e-exp-friend");
  await profile(friend);
  await publish(friend, { kind: 1, content: "もう消えた投稿", tags: [["t", "e2eexpire"], ["expiration", String(now() - 60)]] });
  await publish(friend, { kind: 1, content: "まだ消えない投稿", tags: [["t", "e2eexpire"], ["expiration", String(now() + 7200)]] });
  const page = await open(me);
  await page.goto(`${BASE}/tag/e2eexpire`);
  await until(() => visible(page, "まだ消えない投稿"), "消える前の投稿が出ない", 15_000);
  await until(() => visible(page, /で消える$/), "消える時刻が出ない");
  if (await visible(page, "もう消えた投稿")) throw new Error("時刻を過ぎた投稿が出ている");
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("一時間で消える");
  await composeTool(page, "消える投稿にする");
  await page.getByText("1 時間で消える", { exact: true }).click();
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(
    async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "一時間で消える" && Number(e.tags.find((t) => t[0] === "expiration")?.[1]) > now() + 3000),
    "消える投稿に expiration タグが付かない",
    15_000,
  );
  return page;
});

test("下書き：閉じた投稿は下書きに残り、開くと続きを書ける。書き直しは元の投稿を消す", async () => {
  const me = user("e2e-draft-me");
  const page = await open(me);
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("あとで書く下書き");
  await sleep(700);
  await page.getByLabel("戻る").first().click();
  await page.goto(`${BASE}/drafts`);
  await until(() => visible(page, "あとで書く下書き"), "下書きの一覧に出ない");
  await page.getByText("あとで書く下書き").click();
  await until(async () => (await page.locator("textarea").first().inputValue()) === "あとで書く下書き", "下書きを開いても文が戻らない");
  // 書き直し
  const old = await note(me, "まちがえた投稿");
  await page.goto(`${BASE}/thread/${old.id}`);
  await until(() => visible(page, "まちがえた投稿"), "投稿が開けない", 15_000);
  await page.getByLabel("その他の操作").first().click();
  await page.getByText("書き直す", { exact: true }).click();
  await until(async () => (await page.locator("textarea").first().inputValue()) === "まちがえた投稿", "書き直すときに元の文が入らない", 10_000);
  await page.locator("textarea").first().fill("なおした投稿");
  // 初めは「編集として出す」（kind 1010）なので、元の投稿を消す出し方を選ぶ
  await page.getByRole("radio", { name: "書き直しの出し方：消して出し直す" }).click();
  await page.getByText("書き直す", { exact: true }).filter({ visible: true }).last().click();
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "なおした投稿"), "書き直した投稿が上がらない", 15_000);
  await until(async () => (await query({ kinds: [5], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "e" && t[1] === old.id)), "書き直したのに、元の投稿の削除（kind 5）が出ない", 15_000);
  return page;
});

test("ハッシュタグのフォロー（kind 10015）", async () => {
  const me = user("e2e-follow-me");
  await contacts(me, []);
  const page = await open(me);
  await page.goto(`${BASE}/tag/noroshie2e`);
  await page.getByLabel("#noroshie2e をフォロー").click();
  await until(async () => (await query({ kinds: [10015], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "t" && t[1] === "noroshie2e")), "タグのフォロー（kind 10015）が上がらない", 15_000);
  // フォローしたタグのフィードは、＋ の「ホームのフィード」から足す
  await page.goto(`${BASE}/home-feeds`);
  await until(async () => (await page.getByLabel("タグ をホームに足す", { exact: true }).count()) > 0, "足せるフィードに「タグ」が出ない", 15_000);
  await page.getByLabel("タグ をホームに足す", { exact: true }).click();
  await page.goto(`${BASE}/`);
  await until(async () => (await page.getByRole("tab", { name: "タグ", exact: true }).count()) > 0, "ホームに「タグ」が出ない", 15_000);
  return page;
});

test("イベントの予定（NIP-52）に返事でき、ライブ配信（NIP-53）が出る", async () => {
  const me = user("e2e-cal-me");
  const host = user("e2e-cal-host");
  await profile(host);
  await contacts(me, [host]);
  const start = now() + 86400;
  await publish(host, { kind: 31923, content: "みんなで焚き火", tags: [["d", "camp"], ["title", "焚き火の夜"], ["start", String(start)], ["end", String(start + 7200)], ["location", "河原"]] });
  await publish(host, { kind: 30311, content: "", tags: [["d", "stream1"], ["title", "のろし配信"], ["status", "live"], ["streaming", "https://example.com/live.m3u8"]] });
  const page = await open(me);
  await page.goto(`${BASE}/events`);
  await until(() => visible(page, "焚き火の夜"), "予定が「イベント」に出ない", 15_000);
  await page.getByLabel("参加と返事する").first().click();
  await until(
    async () => (await query({ kinds: [31925], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "status" && t[1] === "accepted") && e.tags.some((t) => t[0] === "a" && t[1] === `31923:${host.pk}:camp`)),
    "参加の返事（kind 31925）が上がらない",
    15_000,
  );
  await page.goto(`${BASE}/live`);
  await until(() => visible(page, "のろし配信"), "ライブ配信が出ない", 15_000);
  await until(() => visible(page, "ライブ中"), "ライブ中の印が出ない");
  return page;
});

test("けむり（ストーリー）：フォローの人の Kemuri がホームに並び、自分も上げられる。親しい友達だけの Kemuri は封をして届く", async () => {
  const me = user("e2e-story-me");
  const friend = user("e2e-story-friend");
  const close = user("e2e-story-close");
  await profile(friend);
  await profile(close);
  await contacts(me, [friend, close]);
  const story = (text) => ({ kind: 20, content: text, created_at: now(), tags: [["t", "noroshi-story"], ["expiration", String(now() + 86400)]] });
  await publish(friend, story("朝の焚き火"));
  // close から me へ：親しい友達だけの Kemuri（kind 20 の rumor を封をして）
  await sendRaw(nip59.wrapEvent({ ...story("ないしょの夕焼け"), tags: [["t", "noroshi-story"], ["expiration", String(now() + 86400)]] }, close.sk, me.pk));
  const page = await open(me);
  await until(async () => (await page.getByLabel(/^e2e-story-friend の Kemuri 1 件（まだ見ていない）/).count()) > 0, "フォローの人の Kemuri がホームに出ない", 15_000);
  await until(async () => (await page.getByLabel(/^e2e-story-close の Kemuri 1 件.*親しい友達だけ/).count()) > 0, "親しい友達だけの Kemuri がホームに出ない", 15_000);
  await page.getByLabel(/^e2e-story-friend の Kemuri/).first().click();
  await until(() => visible(page, "朝の焚き火"), "けむりを開いても中身が出ない");
  // 返事は DM で届く
  await page.getByLabel("Kemuri に返事").fill("いいね");
  await page.getByLabel("返事を送る").click();
  await until(async () => (await rumorsFor(friend, (r) => r.kind === 14 && r.content.includes("いいね") && r.content.includes("朝の焚き火"))).length > 0, "けむりへの返事が DM で届かない", 20_000);
  await page.goto(BASE);
  await until(async () => (await page.getByLabel(/^e2e-story-friend の Kemuri 1 件$/).count()) > 0, "見たけむりが「見た」にならない", 15_000);
  // 自分の Kemuri（みんなに）
  await page.goto(`${BASE}/story-new`);
  await page.getByLabel("Kemuri のひとこと").fill("はじめての Kemuri");
  await page.getByText("Kemuri を上げる").last().click();
  await until(
    async () =>
      (await query({ kinds: [20], authors: [me.pk] })).some(
        (e) => e.content === "はじめての Kemuri" && e.tags.some((t) => t[0] === "t" && t[1] === "noroshi-story") && e.tags.some((t) => t[0] === "expiration" && Number(t[1]) > now()),
      ),
    "自分の Kemuri（kind 20、24 時間で消える）が上がらない",
    15_000,
  );
  // 親しい友達を選んで、親しい友達だけの Kemuri
  await page.goto(`${BASE}/close-friends`);
  await page.getByLabel("名前でさがす").fill("e2e-story-close");
  await page.getByLabel("親しい友達に入れる").first().click();
  await until(async () => (await page.getByLabel("親しい友達から外す").count()) > 0, "親しい友達に入らない");
  const list = (await query({ kinds: [30000], authors: [me.pk], "#d": ["noroshi-close-friends"] }))[0];
  if (!list) throw new Error("親しい友達の一覧（kind 30000）が上がらない");
  if (JSON.stringify(list).includes(close.pk)) throw new Error("親しい友達の一覧が暗号化されていない");
  await page.goto(`${BASE}/story-new`);
  await page.getByLabel("Kemuri のひとこと").fill("友達だけに");
  await page.getByRole("radio", { name: /親しい友達だけ（1 人）/ }).click();
  await page.getByText("Kemuri を上げる").last().click();
  await until(async () => (await rumorsFor(close, (r) => r.kind === 20 && r.content === "友達だけに")).length > 0, "親しい友達だけの Kemuri が封をして届かない", 20_000);
  if ((await query({ kinds: [20], authors: [me.pk] })).some((e) => e.content === "友達だけに")) throw new Error("親しい友達だけの Kemuri が、みんなに見える形で上がっている");
  if ((await rumorsFor(friend, (r) => r.kind === 20)).length > 0) throw new Error("親しい友達でない人にも届いている");
  return page;
});

test("会話マップ・見つける（フォローのフォロー）", async () => {
  const me = user("e2e-cmap-me");
  const a = user("e2e-cmap-a");
  const b = user("e2e-cmap-b");
  const star = user("e2e-cmap-star");
  for (const u of [a, b, star]) await profile(u);
  await contacts(me, [a, b]);
  // a と b が star をフォローしている → 見つけるに star が出る
  await contacts(a, [star, b]);
  await contacts(b, [star]);
  await publish(star, { kind: 1, content: "星の人の投稿です", tags: [] });
  // 会話：a の投稿に b が返信、それに a が返信
  const root = await publish(a, { kind: 1, content: "会話の根っこ", tags: [] });
  const r1 = await publish(b, { kind: 1, content: "枝その一", tags: [["e", root.id, "", "root"], ["p", a.pk]] });
  await publish(a, { kind: 1, content: "枝その二", tags: [["e", root.id, "", "root"], ["e", r1.id, "", "reply"], ["p", b.pk]] });
  await publish(me, { kind: 1, content: "別の枝", tags: [["e", root.id, "", "root"], ["p", a.pk]] });
  const page = await open(me);
  await page.goto(`${BASE}/thread/${root.id}`);
  await page.getByLabel("会話マップで見る").click();
  await until(() => visible(page, /4 の発言 · 3 人/), "会話マップに発言の数と人数が出ない", 15_000);
  await page.getByLabel(/^e2e-cmap-b：枝その一/).click();
  await until(() => visible(page, "枝その一"), "会話マップの枝を押しても、その投稿が開かない");
  // 見つける
  await page.goto(`${BASE}/discover`);
  await until(() => visible(page, "e2e-cmap-star"), "フォローのフォローが「見つける」に出ない", 15_000);
  await until(() => visible(page, /がフォロー$/), "おすすめのわけ（だれがフォローしているか）が出ない");
  await page.getByRole("tab", { name: "その人たちの投稿" }).click();
  await until(() => visible(page, "星の人の投稿です"), "見つけた人の投稿が出ない", 15_000);
  return page;
});

test("リレーのグループ（NIP-29）：部屋をさがして入り、発言でき、ほかの人の発言が届く", async () => {
  const me = user("e2e-g29-me");
  const host = user("e2e-g29-relay");
  const friend = user("e2e-g29-friend");
  await profile(friend);
  // 部屋の情報（本当はリレーが署名する。テスト用リレーは同じパソコンのものなので、だれの署名でも読む）
  await publish(host, { kind: 39000, content: "", tags: [["d", "bonfire"], ["name", "焚き火部屋"], ["about", "のんびり話す部屋"], ["public"], ["open"]] });
  await publish(host, { kind: 39002, content: "", tags: [["d", "bonfire"], ["p", friend.pk]] });
  await publish(friend, { kind: 9, content: "ようこそ焚き火部屋へ", tags: [["h", "bonfire"]] });
  const page = await open(me);
  await page.goto(`${BASE}/groups`);
  await until(() => visible(page, "焚き火部屋"), "部屋の一覧に部屋が出ない", 15_000);
  await page.getByLabel("部屋 焚き火部屋").click();
  await until(() => visible(page, "ようこそ焚き火部屋へ"), "部屋の発言が出ない", 15_000);
  // 参加は申請（kind 9021）。書けるのは、リレーがメンバーの一覧（39002）に入れてから
  if ((await page.getByLabel("部屋に書く").count()) > 0) throw new Error("参加する前から書ける");
  await page.getByRole("button", { name: "参加を申請", exact: true }).click();
  await until(async () => (await query({ kinds: [9021], authors: [me.pk], "#h": ["bonfire"] })).length > 0, "参加の申請（kind 9021）が届かない", 15_000);
  await until(
    async () => (await query({ kinds: [10009], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "group" && t[1] === "bonfire")),
    "自分の部屋の一覧（kind 10009）に入らない",
    15_000,
  );
  // リレーが申請を受け入れた形（メンバーの一覧に自分が入る）
  await publish(host, { kind: 39002, content: "", created_at: now() + 1, tags: [["d", "bonfire"], ["p", friend.pk], ["p", me.pk]] });
  await until(async () => (await page.getByLabel("部屋に書く").count()) > 0, "メンバーになっても書く欄が出ない", 15_000);
  await page.getByLabel("部屋に書く").fill("こんばんは");
  await page.getByLabel("発言する").click();
  await until(async () => (await query({ kinds: [9], authors: [me.pk], "#h": ["bonfire"] })).some((e) => e.content === "こんばんは" && e.tags.some((t) => t[0] === "previous")), "発言（kind 9、h と previous）が届かない", 15_000);
  await until(() => visible(page, "こんばんは"), "自分の発言が部屋に出ない");
  await publish(friend, { kind: 9, content: "いらっしゃい", tags: [["h", "bonfire"]] });
  await until(() => visible(page, "いらっしゃい"), "ほかの人の新しい発言が届かない", 15_000);
  await page.goto(`${BASE}/groups`);
  await until(async () => (await page.getByText("入っている部屋").count()) > 0, "入っている部屋が出ない", 15_000);
  return page;
});

test("ホームの上：けむりの列が先頭にあり、フィードは少なく始まって ＋ から足せる", async () => {
  const me = user("e2e-home-top");
  const friend = user("e2e-home-top-f");
  await profile(friend);
  await contacts(me, [friend]);
  await publish(friend, { kind: 20, content: "丘の上から", created_at: now(), tags: [["t", "noroshi-story"], ["expiration", String(now() + 86400)]] });
  const page = await open(me);
  await until(async () => (await page.getByLabel(/^e2e-home-top-f の Kemuri 1 件（まだ見ていない）/).count()) > 0, "けむりの列にフォローの人が出ない", 15_000);
  if ((await page.getByLabel("新しい Kemuri を上げる").count()) === 0) throw new Error("自分の ＋（新しいけむり）がない");
  // けむりの列が、フィードの切り替えより上にある
  const ring = await page.getByLabel(/^e2e-home-top-f の Kemuri/).first().boundingBox();
  const chip = await page.getByRole("tab", { name: "フォロー", exact: true }).first().boundingBox();
  if (!ring || !chip || ring.y > chip.y) throw new Error("けむりの列がフィードの切り替えより上にない");
  // 初めは「フォロー・ハイライト・日本語」だけ。トレンドは ＋ から足す
  if ((await page.getByRole("tab", { name: "トレンド", exact: true }).count()) > 0) throw new Error("初めからトレンドが出ている（多すぎる）");
  await page.getByLabel("フィードを足す・並べ替える").click();
  await page.getByLabel("トレンド をホームに足す").click();
  await page.goto(BASE);
  await until(async () => (await page.getByRole("tab", { name: "トレンド", exact: true }).count()) > 0, "足したトレンドがホームに出ない");
  return page;
});

test("けむりを見る：1 人の Kemuri が終わると、次の人の Kemuri へ進む", async () => {
  const me = user("e2e-story-next");
  const a = user("e2e-story-next-a");
  const b = user("e2e-story-next-b");
  await profile(a);
  await profile(b);
  await contacts(me, [a, b]);
  const story = (text, ago) => ({ kind: 20, content: text, created_at: now() - ago, tags: [["t", "noroshi-story"], ["expiration", String(now() + 86400)]] });
  await publish(a, story("A の朝ごはん", 60));
  await publish(b, story("B の夕焼け", 120));
  const page = await open(me);
  await until(async () => (await page.getByLabel(/^e2e-story-next-[ab] の Kemuri/).count()) >= 2, "けむりの列に 2 人が出ない", 15_000);
  // 列のいちばん左の人を開き、右を押して次の人へ
  await page.getByLabel(/^e2e-story-next-[ab] の Kemuri/).first().click();
  const first = (await visible(page, "A の朝ごはん")) ? "A の朝ごはん" : "B の夕焼け";
  const second = first === "A の朝ごはん" ? "B の夕焼け" : "A の朝ごはん";
  await until(() => visible(page, first), "けむりを開いても中身が出ない");
  await page.getByLabel("次の Kemuri").click();
  await until(() => visible(page, second), "次の人の Kemuri へ進まない");
  return page;
});

test("Kemuri：ほかの人の Kemuri を、自分の Kemuri に載せられる（元の人の名前つき・元が消えても見える）", async () => {
  const me = user("e2e-reshare-me");
  const friend = user("e2e-reshare-friend");
  await profile(friend);
  await contacts(me, [friend]);
  const original = await publish(friend, { kind: 20, content: "丘の上の朝焼け", created_at: now() - 60, tags: [["t", "noroshi-story"], ["noroshi-bg", "dusk"], ["expiration", String(now() + 86400)]] });
  const page = await open(me);
  await page.getByLabel(/^e2e-reshare-friend の Kemuri/).first().click({ timeout: 15_000 });
  await until(() => visible(page, "丘の上の朝焼け"), "Kemuri を開いても中身が出ない");
  await page.getByLabel("自分の Kemuri に載せる").first().click();
  await until(async () => (await page.getByLabel(/^載せる Kemuri の見本/).count()) > 0, "載せる画面が開かない");
  await page.getByLabel("載せるときのひとこと").fill("すてきな空");
  await page.getByRole("button", { name: "自分の Kemuri に載せる" }).filter({ visible: true }).last().click();
  let mine;
  await until(
    async () => {
      mine = (await query({ kinds: [20], authors: [me.pk] })).find((e) => e.content === "すてきな空");
      return !!mine;
    },
    "載せた Kemuri が上がらない",
    15_000,
  );
  const tag = (n) => mine.tags.find((t) => t[0] === n);
  if (tag("noroshi-from")?.[1] !== friend.pk) throw new Error("載せた Kemuri に元の人が入っていない");
  if (tag("noroshi-from-text")?.[1] !== "丘の上の朝焼け") throw new Error("文字だけの元の文が写されていない（元が消えると見えなくなる）");
  if (tag("q")?.[1] !== original.id || tag("q")?.[3] !== friend.pk) throw new Error("q タグで元の Kemuri を指していない");
  if (tag("noroshi-bg")?.[1] !== "dusk") throw new Error("元の地の色が写されていない");
  // 自分の Kemuri を開くと、元の人の名前のついたカードで出る
  await page.goto(BASE);
  await page.getByLabel(/^あなた の Kemuri 1 件/).first().click({ timeout: 15_000 });
  await until(async () => (await page.getByLabel(/^e2e-reshare-friend の Kemuri を載せたもの：すてきな空/).count()) > 0, "載せた Kemuri が、元の人のカードで出ない");
  await until(() => visible(page, "丘の上の朝焼け"), "載せた Kemuri に元の文が出ない");
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "reshare.png") });
  return page;
});

test("Kemuri：載せたものに書かれた元の人は、元の Kemuri を確かめられないときは名前もアイコンも出さない", async () => {
  const me = user("e2e-reshare-forge-me");
  const forger = user("e2e-reshare-forger");
  const victim = user("e2e-reshare-victim");
  await profile(forger);
  await profile(victim);
  await contacts(me, [forger]);
  // 元の Kemuri はないのに、victim のものとして作り話を載せる
  await publish(forger, {
    kind: 20,
    content: "みてこれ",
    created_at: now() - 60,
    tags: [["t", "noroshi-story"], ["expiration", String(now() + 86400)], ["q", "ab".repeat(32), "", victim.pk], ["noroshi-from", victim.pk], ["noroshi-from-text", "ニセのひとこと"]],
  });
  const page = await open(me);
  await page.getByLabel(/^e2e-reshare-forger の Kemuri/).first().click({ timeout: 15_000 });
  await until(async () => (await page.getByLabel(/^元を確かめられない Kemuri を載せたもの：みてこれ/).count()) > 0, "確かめられない元が、そのとわかる形で出ない", 20_000);
  if ((await page.getByLabel(/e2e-reshare-victim の Kemuri を載せたもの/).count()) > 0) throw new Error("確かめていない元の人の名前で出ている");
  return page;
});

test("NIP-29：知らないリレーの部屋のリンクは、つなぐ前に聞く", async () => {
  const me = user("e2e-group-gate-me");
  const page = await open(me);
  await page.goto(`${BASE}/group/room1?relay=${encodeURIComponent("wss://relay.unknown-group.example")}`);
  await until(() => visible(page, "知らないリレーの部屋"), "知らないリレーの部屋を、聞かずに開いた");
  if (!(await visible(page, "relay.unknown-group.example"))) throw new Error("どのリレーにつなぐのかを出していない");
  await page.getByRole("button", { name: "つないで開く" }).click();
  await until(async () => !(await visible(page, "知らないリレーの部屋")), "「つないで開く」を押しても部屋に進まない");
  return page;
});

test("けむりを上げる：選んだ人だけに封をして届け、地の色・文字の大きさ・消えるまでの時間・投稿の紹介が付き、記録に残る", async () => {
  const me = user("e2e-story-pick-me");
  const a = user("e2e-story-pick-a");
  const b = user("e2e-story-pick-b");
  const c = user("e2e-story-pick-c");
  for (const u of [a, b, c]) await profile(u);
  await contacts(me, [a, b, c]);
  const shared = await note(a, "けむりで紹介される投稿", 120);
  const page = await open(me);
  // 選んだ人だけ（a と b）・夜の地・大きな文字・12 時間
  await page.goto(`${BASE}/story-new`);
  await page.getByLabel("Kemuri のひとこと").fill("選んだ二人へ");
  await page.getByRole("radio", { name: /^選んだ人だけ/ }).click();
  for (const u of [a, b]) {
    await page.getByLabel("見せる人を名前でさがす").fill(u.name);
    await page.getByRole("checkbox", { name: u.name, exact: true }).click();
  }
  await page.getByText("2 人に決める").click();
  await until(async () => (await page.getByRole("radio", { name: /選んだ人だけ（2 人）/ }).count()) > 0, "選んだ人の数が出ない");
  await page.getByLabel("地の色：夜").click();
  await page.getByLabel("文字の大きさ：大").click();
  await page.getByLabel("12 時間で消える").click();
  await page.getByText("Kemuri を上げる").last().click();
  const got = async (u) => (await rumorsFor(u, (r) => r.kind === 20 && r.content === "選んだ二人へ"))[0];
  await until(async () => !!(await got(a)) && !!(await got(b)), "選んだ人にけむりが封をして届かない", 20_000);
  const r = await got(a);
  const tag = (name) => r.tags.find((t) => t[0] === name)?.[1];
  if (tag("noroshi-audience") !== "chosen") throw new Error(`選んだ人だけの印がない：${JSON.stringify(r.tags)}`);
  if (tag("noroshi-bg") !== "night" || tag("noroshi-size") !== "l") throw new Error(`地の色・文字の大きさが付いていない：${JSON.stringify(r.tags)}`);
  const exp = Number(tag("expiration")) - r.created_at;
  if (exp !== 12 * 3600) throw new Error(`12 時間で消えるようになっていない（${exp} 秒）`);
  if (r.tags.some((t) => t[0] === "p")) throw new Error("けむりの中身に、ほかの宛先（p タグ）が入っている");
  if ((await rumorsFor(c, (x) => x.kind === 20)).length > 0) throw new Error("選んでいない人にも届いている");
  if ((await query({ kinds: [20], authors: [me.pk] })).some((e) => e.content === "選んだ二人へ")) throw new Error("選んだ人だけの Kemuri が、みんなに見える形で上がっている");
  // 次に開いたときは、前に選んだ人から始まる
  await page.goto(`${BASE}/story-new?quote=${shared.id}`);
  await until(async () => (await page.getByRole("radio", { name: /選んだ人だけ（2 人）/ }).count()) > 0, "前に選んだ人を覚えていない");
  // 投稿の紹介（みんなに・6 時間）。見本に投稿のカードが出る
  await until(() => visible(page, "けむりで紹介される投稿"), "紹介する投稿のカードが見本に出ない", 15_000);
  await page.getByLabel("Kemuri のひとこと").fill("これおすすめ");
  await page.getByRole("radio", { name: /^みんな/ }).click();
  await page.getByLabel("6 時間で消える").click();
  await page.getByText("Kemuri を上げる").last().click();
  await until(async () => (await query({ kinds: [20], authors: [me.pk] })).some((e) => e.content === "これおすすめ"), "紹介の Kemuri が上がらない", 15_000);
  const pub = (await query({ kinds: [20], authors: [me.pk] })).find((e) => e.content === "これおすすめ");
  if (!pub.tags.some((t) => t[0] === "q" && t[1] === shared.id)) throw new Error(`紹介する投稿（q タグ）が付いていない：${JSON.stringify(pub.tags)}`);
  if (Number(pub.tags.find((t) => t[0] === "expiration")[1]) - pub.created_at !== 6 * 3600) throw new Error("6 時間で消えるようになっていない");
  // 記録に両方が残り、開くと見せた人の数が出る
  await page.goto(`${BASE}/story-archive`);
  await until(async () => (await page.getByLabel(/の Kemuri：選んだ二人へ（いま出ている）/).count()) > 0, "記録に選んだ人だけの Kemuri がない", 15_000);
  if ((await page.getByLabel(/の Kemuri：これおすすめ（いま出ている）/).count()) === 0) throw new Error("記録に紹介の Kemuri がない");
  await page.getByLabel(/の Kemuri：選んだ二人へ/).first().click();
  await until(() => visible(page, "選んだ人だけ（2 人）"), "記録の Kemuri に見せた人が出ない");
  await until(async () => (await page.getByRole("button", { name: /見せた人 2/ }).count()) > 0, "見せた人の数が出ない");
  return page;
});

test("けむりを上げる：写真を 2 枚選ぶと 1 枚ずつの Kemuri になり、それぞれのひとことで続けて上がる", async () => {
  const me = user("e2e-story-multi");
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  await page.goto(`${BASE}/story-new`);
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByLabel("写真を選ぶ").click()]);
  await chooser.setFiles([path.join(ROOT, "assets/icon/icon-192.png"), path.join(ROOT, "assets/icon/apple-touch-icon.png")]);
  await until(async () => (await page.getByLabel("写真 2").count()) > 0, "選んだ 2 枚が並ばない");
  await page.getByLabel("写真 1").click();
  await page.getByLabel("Kemuri のひとこと").fill("1 枚目の丘");
  await page.getByLabel("写真 2").click();
  await page.getByLabel("Kemuri のひとこと").fill("2 枚目の空");
  // 写真の Kemuri には地の色・文字の大きさを出さない
  if ((await page.getByLabel("地の色：夜").count()) > 0) throw new Error("写真の Kemuri に地の色の選択が出ている");
  await page.getByText("Kemuri を 2 つ上げる").click();
  const mine = async () => (await query({ kinds: [20], authors: [me.pk] })).filter((e) => e.tags.some((t) => t[0] === "t" && t[1] === "noroshi-story"));
  await until(async () => (await mine()).length === 2, "写真の Kemuri が 2 つ上がらない", 20_000);
  const list = await mine();
  for (const caption of ["1 枚目の丘", "2 枚目の空"]) {
    const e = list.find((x) => x.content === caption);
    if (!e) throw new Error(`「${caption}」の Kemuri がない`);
    if (!e.tags.some((t) => t[0] === "imeta" && t.some((v) => v.startsWith("url ")))) throw new Error(`「${caption}」に写真（imeta）が付いていない`);
    if (e.tags.some((t) => t[0] === "noroshi-bg")) throw new Error("写真の Kemuri に地の色が付いている");
  }
  return page;
});

test("けむりを見る：見たことが上げた人にだけ届き「見た人」に出る。絵文字ですぐ返事、長押しでミュート・記録で解除", async () => {
  const owner = user("e2e-sv-owner");
  const viewer = user("e2e-sv-viewer");
  await profile(owner);
  await profile(viewer);
  await contacts(viewer, [owner]);
  await publish(owner, { kind: 10050, content: "", tags: [["relay", RELAY]] });
  const st = await publish(owner, { kind: 20, content: "見られるけむり", created_at: now() - 60, tags: [["t", "noroshi-story"], ["expiration", String(now() + 86400)]] });
  const viewsTo = async () => (await query({ kinds: [1059], "#p": [owner.pk] })).filter((e) => e.tags.some((t) => t[0] === "k" && t[1] === "2772"));
  // 見たことを知らせるのは、署名の確認が出ないとき（秘密鍵でログイン）だけ。はじめはオフなので、オンにして開く
  const page = await openFresh({ prefs: { storyViews: true } });
  await page.getByText("秘密鍵を入れる").first().click();
  await page.getByLabel("nsec", { exact: true }).fill(nip19.nsecEncode(viewer.sk));
  await page.getByText("保存せずにログイン").first().click();
  const ring = () => page.getByLabel(/^e2e-sv-owner の Kemuri/);
  await until(async () => (await ring().count()) > 0, "けむりの列に出ない", 15_000);
  await ring().first().click();
  await until(() => visible(page, "見られるけむり"), "けむりを開いても中身が出ない");
  await until(async () => (await viewsTo()).length > 0, "見たことが上げた人に届かない", 15_000);
  const wraps = await viewsTo();
  if (wraps.some((e) => e.pubkey === viewer.pk)) throw new Error("封筒に見た人の公開鍵が出ている");
  const view = (await rumorsFor(owner, (r) => r.kind === 2772))[0];
  if (!view?.tags.some((t) => t[0] === "e" && t[1] === st.id)) throw new Error("「見ました」にけむりの id が入っていない");
  // 返事の欄を押すと絵文字が並び、押すと DM で届く
  await page.getByLabel("Kemuri に返事").click();
  await page.getByLabel("🔥 を送る").click();
  await until(async () => (await rumorsFor(owner, (r) => r.kind === 14 && r.content.includes("🔥") && r.content.includes("見られるけむり"))).length > 0, "絵文字の返事が DM で届かない", 20_000);
  // 上げた人の画面：見た人に出る
  const ownerPage = await open(owner);
  await until(async () => (await ownerPage.getByLabel(/^あなた の Kemuri 1 件/).count()) > 0, "自分の Kemuri が列に出ない", 15_000);
  await ownerPage.getByLabel(/^あなた の Kemuri 1 件/).first().click();
  await until(async () => (await ownerPage.getByLabel("見た人 1 人").count()) > 0, "自分の Kemuri に「見た人 1 人」が出ない", 20_000);
  await ownerPage.getByLabel("見た人 1 人").click();
  await until(() => visible(ownerPage, "e2e-sv-viewer"), "見た人の一覧に見た人が出ない");
  if (await visible(ownerPage, "Kemuri に返事")) throw new Error("自分のKemuri に返事の欄が出ている");
  await ownerPage.close();
  // 長押しでミュートすると列から消え、記録の画面で解除すると戻る
  await page.goto(BASE);
  await until(async () => (await ring().count()) > 0, "見たあとの Kemuri が列に出ない", 15_000);
  await ring().first().click({ delay: 800 });
  await page.getByText("e2e-sv-owner の Kemuri をミュート").click();
  await until(async () => (await ring().count()) === 0, "ミュートしてもけむりが列に残る");
  await page.goto(`${BASE}/story-archive`);
  await page.getByLabel("e2e-sv-owner の Kemuri のミュートを解除").click();
  await page.goto(BASE);
  await until(async () => (await ring().count()) > 0, "ミュートを解除してもけむりが列に戻らない", 15_000);
  return page;
});

test("Web：左のメニューから開くと、フォローの人の nsite が並び、開くとゲートウェイのサイトが中に出る", async () => {
  const me = user("e2e-nsite-me");
  const friend = user("e2e-nsite-f");
  const old = user("e2e-nsite-old");
  await profile(friend);
  await profile(old);
  const hash = "a".repeat(64);
  await publish(friend, {
    kind: 35128,
    content: "",
    tags: [["d", "blog"], ["path", "/index.html", hash], ["path", "/about.html", "b".repeat(64)], ["path", "/images/og-image.png", "c".repeat(64)], ["path", "/favicon.png", "d".repeat(64)], ["title", "のろしブログ"], ["description", "丘の上の日記"]],
  });
  // 以前の形（ファイルごとの kind 34128）
  await publish(old, { kind: 34128, content: "", tags: [["d", "/index.html"], ["x", hash]] });
  // 表紙らしい名前の画像がなく、題がハッシュだけのサイト：写真らしい画像を表紙にし、名前（d）を題にする
  const deco = user("e2e-nsite-deco");
  await profile(deco);
  await publish(deco, {
    kind: 35128,
    content: "",
    tags: [["d", "photos"], ["path", "/index.html", hash], ["path", "/icons/arrow.png", "e".repeat(64)], ["path", "/img/trip-1.jpg", "f".repeat(64)], ["title", "0cb1cd9ec0c63ff6354411ade726eb69971616c586913233aaaaaaaaaaaaaaaa"]],
  });
  await contacts(me, [friend, old, deco]);
  const page = await open(me, { width: 1280, height: 860 });
  const oldNpub = nip19.npubEncode(old.pk);
  await page.context().route("https://*.nsite.lol/**", (r) => {
    const url = r.request().url();
    if (/\.(png|jpg)$/.test(url)) return r.fulfill({ path: "assets/icon/icon-192.png", contentType: "image/png" });
    // 題のない以前の形のサイトは、サイトの <head> から題と説明を読む
    if (url.startsWith(`https://${oldNpub}.`))
      return r.fulfill({
        contentType: "text/html; charset=utf-8",
        headers: { "Access-Control-Allow-Origin": "*" },
        body: '<html><head><title>むかしのサイト</title><meta property="og:description" content="古い形でも題が出る"></head><body></body></html>',
      });
    return r.fulfill({ contentType: "text/html; charset=utf-8", body: "<h1>nsite の中身</h1>" });
  });
  // パソコンの左のメニューにある（ホームのフィードには出さない）
  if ((await page.getByRole("button", { name: "🌐 Web" }).count()) > 0) throw new Error("Web がホームのフィードに残っている");
  await page.getByRole("link", { name: "Web", exact: true }).click();
  await until(() => visible(page, "のろしブログ"), "フォローの人の名前つきサイト（kind 35128）が並ばない", 15_000);
  await until(() => visible(page, "むかしのサイト"), "以前の形のサイト（kind 34128）が、サイトの <head> の題で並ばない", 15_000);
  if (!(await visible(page, "古い形でも題が出る"))) throw new Error("サイトの <head> の説明が出ない");
  // ファイルの中の表紙（og-image）とアイコン（favicon）を出す
  const srcs = await page.evaluate(() => [...document.querySelectorAll("img")].map((i) => i.getAttribute("src") ?? ""));
  if (!srcs.some((u) => u.endsWith("blog.nsite.lol/images/og-image.png"))) throw new Error(`サイトの表紙が出ない：${srcs.filter((u) => u.includes("nsite")).join(", ")}`);
  if (!srcs.some((u) => u.endsWith("blog.nsite.lol/favicon.png"))) throw new Error("サイトのアイコンが出ない");
  await until(() => visible(page, /^photos$/), "題がハッシュだけのサイトに、名前（d）が題として出ない", 10_000);
  if (await visible(page, /^0cb1cd9ec0c63ff/)) throw new Error("ハッシュだけの題を、そのまま出している");
  const srcs2 = await page.evaluate(() => [...document.querySelectorAll("img")].map((i) => i.getAttribute("src") ?? ""));
  if (!srcs2.some((u) => u.endsWith("photos.nsite.lol/img/trip-1.jpg"))) throw new Error(`表紙らしい名前のない写真が、表紙に出ない：${srcs2.filter((u) => u.includes("photos")).join(", ")}`);
  if (process.env.E2E_SHOTS) await page.screenshot({ path: path.join(process.env.E2E_SHOTS, "web-list.png") });
  await page.getByLabel(/^サイト：のろしブログ/).click();
  await until(() => visible(page, "丘の上の日記"), "サイトの画面が開かない");
  const b36 = BigInt(`0x${friend.pk}`).toString(36).padStart(50, "0");
  const frame = page.locator("iframe");
  await until(async () => (await frame.count()) > 0, "サイトの枠（iframe）が出ない");
  const src = await frame.first().getAttribute("src");
  if (src !== `https://${b36}blog.nsite.lol/`) throw new Error(`名前つきサイトの URL が違う：${src}`);
  await until(async () => (await page.frameLocator("iframe").getByText("nsite の中身").count()) > 0, "サイトの中身が出ない（CSP で止められている？）");
  return page;
});

/** 右の列（いまの話題・よく見るタグ・おすすめの人）が出ているか。中のカードは中身があるときだけ出るので、列のつまみで見る */
const railShown = async (page) => (await page.getByLabel("右の列の幅", { exact: true }).count()) > 0;

test("パソコンの列の幅：つまみを引くと変わり、覚えていて、設定で元に戻せる", async () => {
  const me = user("e2e-layout");
  const page = await open(me, { width: 1440, height: 900 });
  await until(() => visible(page, "マイページ"), "左のメニューが出ない");
  const layout = () => page.evaluate(() => JSON.parse(localStorage.getItem("sats-os-nostr.prefs") ?? "{}").state?.layout);
  const drag = async (label, dx) => {
    const box = await page.getByLabel(label, { exact: true }).boundingBox();
    if (!box) throw new Error(`「${label}」のつまみがない`);
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 1; i <= 5; i++) await page.mouse.move(x + (dx * i) / 5, y);
    await page.mouse.up();
  };
  await drag("真ん中の列の幅", 160);
  await until(async () => (await layout())?.column >= 740, "真ん中の列を広げられない");
  await drag("左のメニューの幅", -40);
  await until(async () => (await layout())?.nav <= 215, "左のメニューを狭められない");
  // 上限・下限を超えない
  await drag("右の列の幅", 600);
  await until(async () => (await layout())?.rail === 480, "右の列の幅が上限で止まらない");
  await page.reload();
  await until(() => visible(page, "マイページ"), "開き直すと左のメニューが出ない");
  const after = await layout();
  if (after?.nav > 215 || after?.column < 740) throw new Error(`開き直すと、列の幅が戻った：${JSON.stringify(after)}`);
  // 左のメニューの右の端（つまみ）の位置が、狭めた幅のところにある
  const handle = await page.getByLabel("左のメニューの幅", { exact: true }).boundingBox();
  const panel = await page.getByLabel("真ん中の列の幅", { exact: true }).boundingBox();
  // 3 つの列が入りきらないときは、右の列を消さずに真ん中の列を縮める
  if (!(await railShown(page))) throw new Error("列を広げたら、右の列（おすすめ・いまの話題）が消えた");
  const room = 1440 - after.nav - after.rail - 60;
  if (!handle || !panel || panel.x - handle.x < Math.min(after.column, room) - 24) throw new Error(`開き直した画面の列の幅が、覚えた幅と違う：${JSON.stringify({ handle, panel, after })}`);
  await page.goto(`${BASE}/settings?section=look`);
  await page.getByRole("button", { name: "元の幅に戻す" }).click();
  await until(async () => JSON.stringify(await layout()) === JSON.stringify({ nav: 250, column: 600, rail: 320 }), "設定で元の幅に戻らない");
  return page;
});

test("パソコンの列の幅：Mac アプリの大きさ（1280）で真ん中の列を広げても、右の列（おすすめ）は消えない", async () => {
  const me = user("e2e-layout-rail");
  const page = await open(me, { width: 1280, height: 860 });
  await until(() => railShown(page), "右の列が出ない");
  const box = await page.getByLabel("真ん中の列の幅", { exact: true }).boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 5; i++) await page.mouse.move(box.x + box.width / 2 + 60 * i, box.y + box.height / 2);
  await page.mouse.up();
  await until(async () => (await page.evaluate(() => JSON.parse(localStorage.getItem("sats-os-nostr.prefs") ?? "{}").state?.layout?.column ?? 0)) >= 800, "真ん中の列を広げられない");
  await sleep(500);
  if (!(await railShown(page))) throw new Error("真ん中の列を広げたら、右の列（おすすめ・いまの話題）が消えた");
  // ウインドウを少し細くしても出ている
  await page.setViewportSize({ width: 1150, height: 860 });
  await sleep(500);
  if (!(await railShown(page))) throw new Error("ウインドウを少し細くしたら、右の列（おすすめ・いまの話題）が消えた");
  return page;
});

test("写真のタイル・ホームの並び・翻訳", async () => {
  const me = user("e2e-goal-me");
  const friend = user("e2e-goal-friend");
  await profile(friend);
  await contacts(me, [friend]);
  await publish(friend, { kind: 1, content: `夕焼け ${BASE}/blossom/sunset.png`, tags: [] });
  const english = await publish(friend, { kind: 1, content: "Good morning, friends", tags: [] });
  const page = await open(me);
  // 写真のタイル（初めはホームに出ていないので、＋ から足す）
  await page.goto(`${BASE}/home-feeds`);
  await page.getByLabel("写真 をホームに足す").click();
  await page.goto(BASE);
  await page.getByRole("tab", { name: "写真", exact: true }).click();
  await until(async () => (await page.getByLabel("写真。押すと投稿へ").count()) > 0, "写真のタイルが出ない", 15_000);
  // 翻訳：ブラウザが訳せないときは Google 翻訳を開く（作業環境の Chromium は端末の中で訳せるので、ないことにする）
  await stubTranslator(page, false);
  await page.context().route("https://translate.google.com/**", (r) => r.fulfill({ contentType: "text/html", body: "translate" }));
  await page.goto(`${BASE}/thread/${english.id}`);
  await until(() => visible(page, "Good morning, friends"), "英語の投稿が出ない", 15_000);
  const [popup] = await Promise.all([
    page.context().waitForEvent("page", { timeout: 15_000 }),
    (async () => {
      await page.getByLabel("その他の操作").first().click();
      // 本文の下にも「翻訳する」があるので、メニューの中のもの（あとに出たもの）を押す
      await page.getByText("翻訳する", { exact: true }).filter({ visible: true }).last().click();
    })(),
  ]);
  // 開いた直後は about:blank のことがある（COOP などで）。移るのを待ってから見る
  await popup.waitForURL(/translate\.google\.com.*Good/, { timeout: 10_000 }).catch(() => {});
  if (!popup.url().includes("translate.google.com") || !popup.url().includes("Good")) throw new Error(`翻訳のページが開かない：${popup.url()}`);
  await popup.close();
  // ホームの並び：日本語を出さない
  await page.goto(`${BASE}/home-feeds`);
  await page.getByLabel("日本語 をホームから外す").click();
  await page.goto(BASE);
  await until(async () => (await page.getByRole("tab", { name: "写真", exact: true }).count()) > 0, "ホームが出ない");
  if ((await page.getByRole("tab", { name: "日本語", exact: true }).count()) > 0) throw new Error("出さないと決めたフィードがホームに残っている");
  return page;
});
