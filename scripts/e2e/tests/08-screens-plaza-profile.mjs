// 画面：投稿画面とホームの位置・スタンプ・写真の添付・接続の確かめ・小さな iPhone・広場・下のメニュー・プロフィールの名刺と形・安全・のろしくん・ルビ・ラジオたいそう
import { nip17, nip19 } from "nostr-tools";
import path from "node:path";
import fs from "node:fs";
import { BASE, ROOT, TAISO_OFFICIAL, anims, blackhole, blobs, contacts, goInApp, note, now, open, profile, publish, query, reconnected, restartRelay, sendRaw, sleep, test, until, user, visible, watchAnims } from "../harness.mjs";

test("投稿画面を開いているあいだに新着が届いても、戻ったホームの読んでいた位置がずれず、行が重ならない", async () => {
  const me = user("e2e-mess-me");
  const friends = Array.from({ length: 6 }, (_, i) => user(`e2e-mess-f${i}`));
  for (const f of friends) await profile(f);
  await contacts(me, friends);
  for (let i = 0; i < 30; i++) await note(friends[i % 6], `読んでいる投稿 ${i} ` + "長めの本文です。".repeat(1 + (i % 4)), 60 * (30 - i));
  for (const [w, h] of [[1280, 820], [390, 844]]) {
    const page = await open(me, { width: w, height: h });
    await until(() => visible(page, "読んでいる投稿 29"), "投稿が出ない", 15_000);
    await page.mouse.move(w > 900 ? 600 : 195, 500);
    await page.mouse.wheel(0, 1400);
    await sleep(1000);
    // スマホの幅では、下へ読み進めると投稿のボタンが沈むので、少し上へ戻して出す
    if (w < 900) {
      await page.mouse.wheel(0, -120);
      await sleep(800);
    }
    // いちばん上に見えている投稿
    const topText = async () =>
      page.evaluate(() => {
        const els = [...document.querySelectorAll("div")].filter((d) => /^読んでいる投稿 \d+ /.test(d.textContent ?? "") && d.children.length === 0);
        const shown = els.map((d) => ({ t: d.textContent.split(" ").slice(0, 2).join(" "), y: d.getBoundingClientRect().top })).filter((x) => x.y > 120 && x.y < innerHeight);
        shown.sort((a, b) => a.y - b.y);
        return shown[0]?.t ?? null;
      });
    const before = await topText();
    if (w > 900) await page.keyboard.press("n");
    else await page.getByLabel("投稿する（のろしを上げる）").first().click();
    await page.locator("textarea").first().fill(`戻る前の投稿 ${w}`);
    // 書いているあいだに、フォローの人の新着がいくつも届く
    for (let i = 0; i < 4; i++) await note(friends[i], `書いているあいだの新着 ${w} ${i}`);
    await sleep(1500);
    await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
    await sleep(3500);
    const after = await topText();
    if (before !== after) throw new Error(`戻ったら読んでいた位置がずれた（${w}px：${before} → ${after}）`);
    // 行どうしが重なっていない
    const overlap = await page.evaluate(() => {
      const rows = [...document.querySelectorAll("div")].filter((d) => /^(読んでいる投稿|書いているあいだの新着|戻る前の投稿)/.test(d.textContent ?? "") && d.children.length === 0);
      const boxes = rows.map((d) => d.getBoundingClientRect()).filter((r) => r.height > 0 && r.bottom > 0 && r.top < innerHeight);
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) if (Math.abs(boxes[i].left - boxes[j].left) < 2 && boxes[i].top < boxes[j].bottom - 2 && boxes[j].top < boxes[i].bottom - 2) return true;
      return false;
    });
    if (overlap) throw new Error(`戻ったら投稿の行が重なっている（${w}px）`);
    await until(() => visible(page, /新しいのろし/), `書いているあいだの新着が「新しいのろし」に溜まらない（${w}px）`);
    await page.context().close();
  }
  return null;
});

test("DM：長い URL の吹き出しも枠の中で折り返し、画面からはみ出さない", async () => {
  const me = user("e2e-longurl-me");
  const peer = user("e2e-longurl-peer");
  await profile(peer);
  const url = "https://docs.google.com/forms/d/e/1FAIpQLScCbJaEoWbHDhP2wika64ZwDBCAgNGXWJMwH8SzTX9sRuCNOQ/viewform?usp=sharing&ouid=1234567890";
  await sendRaw(nip17.wrapEvent(peer.sk, { publicKey: me.pk }, `このフォームにお願いします ${url}`));
  for (const [w, h] of [[1280, 820], [390, 844]]) {
    const page = await open(me, { width: w, height: h });
    await page.goto(`${BASE}/dm/${peer.pk}`);
    await until(() => visible(page, /このフォームにお願いします/), "DM が出ない", 15_000);
    const bad = await page.evaluate(() => {
      const el = [...document.querySelectorAll("div")].find((d) => /^このフォームにお願いします/.test(d.textContent ?? "") && d.children.length >= 0 && d.getBoundingClientRect().height > 0 && !d.querySelector("div div"));
      if (!el) return "吹き出しが見つからない";
      // 吹き出し（押せる枠）と、会話の列
      let bubble = el;
      while (bubble && bubble.getAttribute("role") !== "button") bubble = bubble.parentElement;
      const box = (bubble ?? el).getBoundingClientRect();
      const list = document.querySelector("[data-testid], main") ?? document.body;
      void list;
      if (box.left < 0 || box.right > innerWidth) return `画面からはみ出している（${Math.round(box.left)}〜${Math.round(box.right)} / ${innerWidth}）`;
      if (el.scrollWidth > el.clientWidth + 2) return "文字が枠からはみ出している";
      return null;
    });
    if (bad) throw new Error(`${w}px：${bad}`);
    // 広い画面では、真ん中の列（左のメニューの右）より左に出ない
    if (w > 900) {
      const left = await page.evaluate(() => {
        const el = [...document.querySelectorAll("div")].find((d) => /^このフォームにお願いします/.test(d.textContent ?? "") && !d.querySelector("div div"));
        return el ? el.getBoundingClientRect().left : 9999;
      });
      if (left < 300) throw new Error(`広い画面で、吹き出しが左のメニューに重なっている（left=${Math.round(left)}）`);
    }
    await page.context().close();
  }
  return null;
});

test("スタンプ：のろしスタンプと文字スタンプがあり、自分の画像のスタンプを足してリアクションに使える。文字スタンプも送れる", async () => {
  const me = user("e2e-stamp-me");
  const friend = user("e2e-stamp-friend");
  await profile(friend);
  await contacts(me, [friend]);
  const target = await publish(friend, { kind: 1, content: "スタンプください", tags: [] });
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  await page.goto(`${BASE}/stamps`);
  await sleep(1000);
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByLabel("スタンプの画像を選ぶ").click()]);
  await chooser.setFiles(path.join(ROOT, "assets/icon/icon-192.png"));
  await page.getByLabel("スタンプの名前").fill("my_fire");
  await page.getByText("スタンプを足す").click();
  await until(
    async () => (await query({ kinds: [10030], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "emoji" && t[1] === "my_fire" && t[2].startsWith(`${BASE}/blossom/`))),
    "自分のスタンプが絵文字リスト（kind 10030）に入らない",
    15_000,
  );
  await page.goto(`${BASE}/thread/${target.id}`);
  await until(() => visible(page, "スタンプください"), "投稿が出ない", 15_000);
  await page.getByLabel(/^リアクション \d+件。押すと絵文字/).first().click();
  for (const label of ["おはよう", "おやすみ", "ガチホ", "かんぱい"]) {
    if ((await page.getByLabel(`のろしスタンプ ${label}`).count()) === 0) throw new Error(`新しいのろしスタンプ「${label}」がない`);
  }
  // 文字スタンプ（Misskey の文字絵文字の形）も並ぶ
  for (const label of ["えらい", "わかる", "草", "ありがとう"]) {
    if ((await page.getByLabel(`文字スタンプ ${label}`, { exact: true }).count()) === 0) throw new Error(`文字スタンプ「${label}」がない`);
  }
  await page.getByLabel(":my_fire:").first().click();
  await until(
    async () => (await query({ kinds: [7], authors: [me.pk] })).some((e) => e.content === ":my_fire:" && e.tags.some((t) => t[0] === "emoji" && t[1] === "my_fire")),
    "自分のスタンプでリアクション（kind 7、emoji タグ）が送られない",
    15_000,
  );
  // 別の投稿に文字スタンプ
  const second = await publish(friend, { kind: 1, content: "文字スタンプもください", tags: [] });
  await page.goto(`${BASE}/thread/${second.id}`);
  await until(() => visible(page, "文字スタンプもください"), "2 つ目の投稿が出ない", 15_000);
  await page.getByLabel(/^リアクション \d+件。押すと絵文字/).first().click();
  await page.getByLabel("文字スタンプ えらい", { exact: true }).first().click();
  await until(
    async () => (await query({ kinds: [7], authors: [me.pk], "#e": [second.id] })).some((e) => e.content === ":noroshi_moji_erai:" && e.tags.some((t) => t[0] === "emoji" && t[1] === "noroshi_moji_erai" && t[2])),
    "文字スタンプのリアクション（:noroshi_moji_erai: と emoji タグ）が送られない",
    15_000,
  );
  // 投稿の下に、自分のリアクションとして並ぶ
  await until(async () => (await page.getByLabel(/^:noroshi_moji_erai: 1件、自分も反応済み/).count()) > 0, "送った文字スタンプが投稿の下に並ばない");
  return page;
});

test("写真の添付：選ぶとすぐ下に並び、本文に URL を入れずに、説明（ALT）と大きさを付けて上げる。貼り付けでも添付できる", async () => {
  const me = user("e2e-attach-me");
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("夕焼けの写真");
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByLabel("画像・動画を添付").click()]);
  await chooser.setFiles(path.join(ROOT, "assets/icon/icon-512.png"));
  await until(async () => (await page.getByLabel("添付 1 に説明を付ける").count()) > 0, "選んだ写真が下に並ばない");
  if ((await page.locator("textarea").first().inputValue()).includes("http")) throw new Error("本文に写真の URL が入っている");
  await page.getByLabel("添付 1 に説明を付ける").click();
  await page.getByLabel("画像の説明").fill("丘の上の狼煙");
  await page.getByText("説明を付ける").click();
  await until(async () => (await page.getByLabel(/^添付 1（置いています）/).count()) === 0, "写真を置き終わらない");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
  let ev;
  await until(
    async () => {
      ev = (await query({ kinds: [1], authors: [me.pk] })).find((e) => e.content.startsWith("夕焼けの写真"));
      return !!ev;
    },
    "写真つきの投稿が上がらない",
    15_000,
  );
  const imeta = ev.tags.find((t) => t[0] === "imeta") ?? [];
  const url = imeta.find((v) => v.startsWith("url "))?.slice(4);
  if (!url || !ev.content.includes(url)) throw new Error("本文の最後に写真の URL がない");
  if (!imeta.includes("alt 丘の上の狼煙")) throw new Error("写真の説明（alt）が imeta にない");
  if (!imeta.some((v) => v.startsWith("dim "))) throw new Error("写真の大きさ（dim）が imeta にない");
  // 大きな写真は縮め、写真の中の情報（撮った場所など）を落としてから置く
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("位置の入った写真");
  const [chooser2] = await Promise.all([page.waitForEvent("filechooser"), page.getByLabel("画像・動画を添付").click()]);
  await chooser2.setFiles(path.join(ROOT, "scripts/e2e/fixtures/gps.jpg"));
  await until(async () => (await page.getByLabel("添付 1 に説明を付ける").count()) > 0, "選んだ写真が並ばない");
  await until(async () => (await page.getByLabel(/^添付 1（置いています）/).count()) === 0, "写真を置き終わらない");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
  let gpsEv;
  await until(
    async () => {
      gpsEv = (await query({ kinds: [1], authors: [me.pk] })).find((e) => e.content.startsWith("位置の入った写真"));
      return !!gpsEv;
    },
    "位置の入った写真の投稿が上がらない",
    15_000,
  );
  const gpsMeta = gpsEv.tags.find((t) => t[0] === "imeta") ?? [];
  const stored = blobs.get(gpsMeta.find((v) => v.startsWith("x "))?.slice(2));
  if (!stored) throw new Error("写真がサーバーにない");
  if (Buffer.from(stored).includes(Buffer.from("Exif")) || Buffer.from(stored).includes(Buffer.from("TestCam"))) throw new Error("写真の中の情報（EXIF、位置）が残っている");
  if (!gpsMeta.includes("dim 2048x1339")) throw new Error(`大きな写真が縮んでいない（${gpsMeta.find((v) => v.startsWith("dim "))}）`);
  // 貼り付け（写真だけの投稿）
  await page.goto(`${BASE}/compose`);
  await sleep(800);
  const b64 = fs.readFileSync(path.join(ROOT, "assets/icon/icon-192.png")).toString("base64");
  await page.evaluate((data) => {
    const bin = atob(data);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], "paste.png", { type: "image/png" }));
    document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true }));
  }, b64);
  await until(async () => (await page.getByLabel("添付 1 に説明を付ける").count()) > 0, "貼り付けた写真が並ばない");
  await until(async () => (await page.getByLabel(/^添付 1（置いています）/).count()) === 0, "貼り付けた写真を置き終わらない");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
  await until(
    async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => /^https?:\/\/\S+$/.test(e.content.trim()) && e.tags.some((t) => t[0] === "imeta")),
    "本文なし・写真だけの投稿が上がらない",
    15_000,
  );
  return page;
});

test("ほかの画面を開いているあいだに新着がたくさん届いても、戻ったホームが固まらない（先頭で読んでいたとき）", async () => {
  const me = user("e2e-burst-me");
  const friends = Array.from({ length: 8 }, (_, i) => user(`e2e-burst-f${i}`));
  for (const f of friends) await profile(f);
  await contacts(me, friends);
  for (let i = 0; i < 20; i++) await note(friends[i % 8], `前からの投稿 ${i}`, 600 + i * 10);
  for (const [w, h] of [[1280, 820], [390, 844]]) {
    const page = await open(me, { width: w, height: h });
    await until(() => visible(page, /前からの投稿|届いた新着/), "投稿が出ない", 15_000);
    await sleep(800);
    if (w > 900) await page.keyboard.press("n");
    else await page.getByLabel("投稿する（のろしを上げる）").first().click();
    await page.locator("textarea").first().fill(`たくさんのあいだ ${w}`);
    // 書いているあいだに、長さのばらばらな新着が 80 件
    await Promise.all(
      Array.from({ length: 80 }, (_, i) =>
        note(friends[i % 8], `届いた新着 ${w} ${i} ` + "長い本文です。".repeat(1 + (i % 9)) + (i % 5 === 0 ? `\n${BASE}/blossom/none${i}.png` : "")),
      ),
    );
    await sleep(1500);
    await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
    await sleep(4000);
    if (page.errors.length > 0) throw new Error(`戻ったら画面でエラー（${w}px）：${page.errors[0]}`);
    await until(() => visible(page, new RegExp(`届いた新着 ${w} \\d+`)), `戻ったホームに新着が出ない（${w}px）`, 10_000);
    if (page.errors.length > 0) throw new Error(`画面でエラー（${w}px）：${page.errors[0]}`);
    await page.context().close();
  }
  return null;
});

// リレーを止めるので、ここより後にはリレーの中身に頼るものを置かない
test("DM：リレーが切れて戻ったあとも、新しい DM が届く（開き直さなくても）", async () => {
  const me = user("e2e-redm-me");
  const friend = user("e2e-redm-friend");
  const page = await open(me);
  await until(() => visible(page, "1/1 リレー"), "リレーにつながらない");
  await restartRelay();
  await reconnected(page);
  // 購読を作り直す間（1.5 秒ほど）を待ってから送る
  await sleep(3000);
  await profile(friend);
  await sendRaw(nip17.wrapEvent(friend.sk, { publicKey: me.pk }, "つなぎ直したあとの DM"));
  await page.getByLabel(/^DM/).filter({ visible: true }).first().click();
  await until(() => visible(page, "e2e-redm-friend"), "つなぎ直したあとの DM が届かない（購読が戻っていない）", 15_000);
  // つなぎ直したあとも画面が固まっていない（作り直しが終わらずに固まったことがある）
  const alive = await Promise.race([page.evaluate(() => true), sleep(3000).then(() => false)]);
  if (!alive) throw new Error("つなぎ直したあと、画面が固まっている");
  return page;
});

test("切れているのに気づかない接続があっても、投稿はつなぎ直して届く", async () => {
  // Mac のスリープ・回線の切り替えのあと、開いて見えるのに届かない接続が残る。NDK はそれに気づくまで 2 分かかり、
  // そのあいだの投稿は 8 秒待って「届かなかった」になっていた（Mac アプリで、ちょくちょくリレーに届かない）
  const me = user("e2e-postdead");
  const page = await open(me);
  await until(() => visible(page, "1/1 リレー"), "リレーにつながらない");
  await sleep(1500);
  await blackhole();
  const text = `黙った接続のあとの投稿 ${Date.now()}`;
  await page.getByLabel("投稿する（のろしを上げる）").filter({ visible: true }).first().click();
  await page.locator("textarea").first().fill(text);
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === text), "黙った接続のあと、投稿がリレーに届かない", 20_000);
  if (await visible(page, "届かなかった")) throw new Error("届いたのに「届かなかった」が出ている");
  return page;
});

test("小さな iPhone の幅：メニューから機能を開け、設定はまとまりの一覧から開け、スレッドの返信の「⋯」がはみ出さない", async () => {
  const me = user("e2e-small");
  const friend = user("e2e-small-friend");
  await profile(me);
  await profile(friend);
  const root = await note(me, "小さな画面の確認", 60);
  // 深い返信（字下げがいちばん深くなる）
  let parent = root;
  for (let i = 1; i <= 4; i++) parent = await publish(i % 2 ? friend : me, { kind: 1, created_at: now() - 60 + i, content: `返信 ${i}`, tags: [["e", root.id, "", "root"], ["e", parent.id, "", "reply"], ["p", me.pk]] });
  const page = await open(me, { width: 375, height: 667 });
  await page.goto(`${BASE}/me`);
  await until(async () => (await page.getByRole("button", { name: "ブックマーク", exact: true }).filter({ visible: true }).count()) > 0, "メニューが出ない");
  for (const label of ["グループ", "おすすめの人", "ブックマーク", "足あと", "星座"])
    if ((await page.getByRole("button", { name: label, exact: true }).filter({ visible: true }).count()) === 0) throw new Error(`メニューに「${label}」がない`);
  // ほかの場所から開けるもの・やめた機能は、メニューに並べない
  for (const label of ["下書き", "予約送信", "スタンプ", "Kemuri", "親しい友達", "さがす", "ハイライト", "パスポート", "旅のモード", "声を上げる", "Zap ゴール", "コレクション", "フォローパック"])
    if ((await page.getByRole("button", { name: label, exact: true }).filter({ visible: true }).count()) > 0) throw new Error(`メニューに「${label}」が残っている`);
  await page.getByRole("button", { name: "グループ", exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "部屋をさがす"), "メニューの「グループ」でグループの画面が開かない");
  // 設定は、まとまりの一覧から開く
  await page.goto(`${BASE}/settings`);
  await page.getByLabel("ミュートの設定").click();
  await until(() => page.getByLabel("ミュートする言葉").isVisible(), "一覧の「ミュート」で、ミュートの設定が開かない");
  // スレッドのいちばん深い返信でも、右端の「⋯」が画面の中にある
  await page.goto(`${BASE}/thread/${root.id}`);
  await until(() => visible(page, "返信 4"), "深い返信が出ない", 15_000);
  const boxes = await page.getByLabel("その他の操作").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().right));
  const over = boxes.filter((r) => r > 375);
  if (over.length > 0) throw new Error(`「⋯」が画面の外にはみ出している（右端 ${Math.round(Math.max(...over))}）`);
  return page;
});

test("広場：ホームの「日本語」のとなりのタブ。フォローの人がアバターになって投稿を吹き出しにし、押すと札から近づいて話しかけ、その返信が Nostr のスレッドに上がる", async () => {
  const me = user("e2e-plaza-me");
  const a = user("e2e-plaza-a");
  const b = user("e2e-plaza-b");
  const c = user("e2e-plaza-c");
  await Promise.all([profile(me), profile(a), profile(b), profile(c)]);
  const postA = await note(a, "広場のみなさん、こんにちは。今日は焚き火日和", 120);
  await note(b, "ベンチでひとやすみ", 60);
  // コミュニティ（NIP-72）への投稿（kind 1111）。返信は NIP-22 のコメントになる
  const coord = `34550:${c.pk}:e2e-plaza-room`;
  const postC = await publish(c, {
    kind: 1111,
    created_at: now() - 30,
    content: "広場のコミュニティからです",
    tags: [["A", coord, ""], ["a", coord, ""], ["K", "34550"], ["k", "34550"], ["P", c.pk], ["p", c.pk]],
  });
  await contacts(me, [a, b, c]);
  // c のコミュニティに参加している（ホームの「コミュニティ」のフィード）
  await publish(me, { kind: 10004, tags: [["a", coord]] });
  const page = await open(me, { prefs: { homeFeeds: ["japanese", "communities"] } });
  // 初めはいつものタイムライン。前の版の人にも、広場のタブが「日本語」のすぐあとに足される（prefs の版 4）
  await until(() => visible(page, "ベンチでひとやすみ"), "タイムラインに投稿が出ない", 15_000);
  const tabX = async (name) => (await page.getByRole("tab", { name, exact: true }).boundingBox()).x;
  const [xJa, xPlaza, xCom] = [await tabX("日本語"), await tabX("広場"), await tabX("コミュニティ")];
  if (!(xJa < xPlaza && xPlaza < xCom)) throw new Error(`広場のタブが日本語のとなりにない（${xJa}・${xPlaza}・${xCom}）`);
  await page.getByRole("tab", { name: "広場", exact: true }).click();
  await page.getByLabel("フォローの広場にいる人：2人").waitFor({ timeout: 15_000 });
  // 1 人 1 人が、その人の投稿の吹き出しになっている（公開鍵とアバターと吹き出しが対応している）
  await page.getByLabel("e2e-plaza-a：広場のみなさん、こんにちは。今日は焚き火日和").waitFor({ timeout: 10_000 });
  await page.getByLabel("e2e-plaza-b：ベンチでひとやすみ").waitFor({ timeout: 10_000 });
  if ((await page.getByLabel("e2e-plaza-a（押すとリアクション・話しかける）").count()) !== 1) throw new Error("同じ人のアバターが 1 つではない");
  await page.getByLabel("自分（押すと広場で話す）").waitFor();
  // ほかの人の動きは演出だと書いてある
  await page.getByRole("button", { name: /^フォローの広場にいる人/ }).click();
  await until(() => visible(page, /動きは演出/), "演出だという説明が出ない");

  // a を押すと札（リアクションと「話す」）。「話す」で、自分が a のそばまで歩いていき、着いたら会話が開く
  await page.getByLabel("e2e-plaza-a（押すとリアクション・話しかける）").click();
  await page.getByRole("button", { name: "e2e-plaza-aと話す", exact: true }).click();
  await until(() => visible(page, "近づいて話しかけています"), "近づいても会話が開かない", 10_000);
  await sleep(400);
  const center = async (label) => {
    const box = await page.getByLabel(label).boundingBox();
    return { x: box.x + box.width / 2, y: box.y + box.height };
  };
  const [pSelf, pA] = [await center("自分（押すと広場で話す）"), await center("e2e-plaza-a（押すとリアクション・話しかける）")];
  const gap = Math.hypot(pSelf.x - pA.x, pSelf.y - pA.y);
  if (gap > 90) throw new Error(`自分が相手のそばまで歩いていない（${Math.round(gap)}px）`);
  // 2 人が会話のパネルに隠れず、広場の見えているところにいる（広場の端の人に話しかけても）
  await until(async () => {
    const panel = await page.getByLabel("e2e-plaza-a との会話").boundingBox();
    const area = await page.getByLabel("フォローの広場", { exact: true }).boundingBox();
    const a1 = await page.getByLabel("e2e-plaza-a（押すとリアクション・話しかける）").boundingBox();
    const s1 = await page.getByLabel("自分（押すと広場で話す）").boundingBox();
    return [a1, s1].every((b) => b.y >= area.y - 4 && b.y + b.height <= panel.y + 4);
  }, "話している 2 人が会話のパネルの下に隠れている", 4000);
  if (!(await visible(page, "まだだれも返信していません"))) throw new Error("会話の欄が出ない");

  // 話しかける → 返信が NIP-10 の返信として上がる
  await page.getByLabel("e2e-plaza-a に話しかける").fill("広場から話しかけています");
  await page.getByRole("button", { name: "返信を送る" }).click();
  let reply;
  await until(async () => {
    reply = (await query({ kinds: [1], authors: [me.pk] })).find((e) => e.content === "広場から話しかけています");
    return !!reply;
  }, "返信がリレーに届かない");
  if (!reply.tags.some((t) => t[0] === "e" && t[1] === postA.id && t[3] === "root")) throw new Error(`返信が元の投稿を指していない：${JSON.stringify(reply.tags)}`);
  if (!reply.tags.some((t) => t[0] === "p" && t[1] === a.pk)) throw new Error("返信に相手の p タグがない");
  // 自分の頭の上に吹き出しが出て、会話の欄にも並ぶ
  await page.getByLabel(/^あなた|自分（押すと/).first().waitFor();
  await until(() => visible(page, "広場から話しかけています"), "送った言葉が広場に出ない");
  await until(async () => (await page.getByLabel(/^e2e-plaza-me：広場から話しかけています/).count()) > 0, "自分の吹き出しに出ない");

  // コミュニティの投稿（kind 1111）への返信 → NIP-22 のコメント（kind 1111）。スレッドの元（コミュニティ）を保つ
  // （広場はフォロー・日本語だけになったので、返信の画面から）
  await page.getByRole("button", { name: "会話を閉じる" }).click();
  await page.goto(`${BASE}/compose?reply=${postC.id}`);
  await until(() => visible(page, "広場のコミュニティからです"), "返信先のコミュニティの投稿が出ない", 15_000);
  await page.locator("textarea").first().fill("コミュニティにも返信");
  await page.getByText("返信する").last().click();
  let comment;
  await until(async () => {
    comment = (await query({ kinds: [1111], authors: [me.pk] })).find((e) => e.content === "コミュニティにも返信");
    return !!comment;
  }, "コメント（kind 1111）がリレーに届かない");
  const has = (...t) => comment.tags.some((x) => t.every((v, i) => x[i] === v));
  if (!has("A", coord) || !has("K", "34550") || !has("P", c.pk) || !has("e", postC.id) || !has("k", "1111") || !has("p", c.pk))
    throw new Error(`NIP-22 の root と parent が違う：${JSON.stringify(comment.tags)}`);
  if (comment.tags.some((t) => t[0] === "e" && t[3] === "root")) throw new Error("kind 1111 に NIP-10 の印が入っている");

  // 通常のスレッドの画面でも読める
  await page.goto(`${BASE}/thread/${postA.id}`);
  await until(() => visible(page, "広場から話しかけています"), "スレッドに広場からの返信が出ない", 15_000);
  // フォローのタブに戻すと、いつものタイムライン
  await page.goto(BASE);
  await page.getByRole("tab", { name: "フォロー", exact: true }).click();
  await until(() => visible(page, "ベンチでひとやすみ"), "タイムラインに戻らない");
  if ((await page.getByLabel("自分（押すと広場で話す）").count()) > 0) throw new Error("タイムラインに戻しても広場が残っている");
  return page;
});

test("広場：だれもフォローしていなくても開け、案内が出る。リアクションが届くと、その人のまわりに ♥ が出る", async () => {
  const lonely = user("e2e-plaza-lonely");
  await profile(lonely);
  // 前の版の「広場で見ていた」設定（homeView）は、広場のタブを開いたままに移る
  const page = await open(lonely, { prefs: { homeView: "plaza" } });
  await until(() => visible(page, /まだ誰もフォローしていません/), "フォローがないときの案内が出ない", 15_000);
  await page.getByLabel("自分（押すと広場で話す）").waitFor();
  // 地面を押すと、自分がそこへ歩く
  await sleep(800);
  const before = await page.getByLabel("自分（押すと広場で話す）").boundingBox();
  await page.mouse.click(before.x - 90, before.y + 60);
  await until(async () => {
    const after = await page.getByLabel("自分（押すと広場で話す）").boundingBox();
    return Math.hypot(after.x - before.x, after.y - before.y) > 40;
  }, "地面を押しても、自分がそこへ歩かない");
  // 「話す」：広場から投稿すると、自分の吹き出しになり、ふつうの投稿（返信ではない）として上がる
  await page.getByRole("button", { name: "広場で話す", exact: true }).click();
  await page.getByLabel("広場でひとこと（Nostr に投稿されます）").fill("ひとりの広場でつぶやく");
  await page.getByRole("button", { name: "広場に投稿する" }).click();
  let said;
  await until(async () => {
    said = (await query({ kinds: [1], authors: [lonely.pk] })).find((e) => e.content === "ひとりの広場でつぶやく");
    return !!said;
  }, "広場から話した投稿がリレーに届かない");
  if (said.tags.some((t) => t[0] === "e")) throw new Error("広場で話した投稿が返信になっている");
  await until(async () => (await page.getByLabel(/^e2e-plaza-lonely：ひとりの広場でつぶやく/).count()) > 0, "話した言葉が自分の吹き出しに出ない");

  const me = user("e2e-plaza-heart");
  const friend = user("e2e-plaza-friend");
  await Promise.all([profile(me), profile(friend)]);
  await note(friend, "ハートをください", 30);
  await contacts(me, [friend]);
  const page2 = await open(me, { prefs: { lastFeed: "plaza" } });
  await page2.getByLabel("e2e-plaza-friend（押すとリアクション・話しかける）").click();
  await page2.getByRole("button", { name: "e2e-plaza-friendと話す", exact: true }).click();
  await until(() => visible(page2, "近づいて話しかけています"), "会話が開かない", 10_000);
  // 会話のパネルの ＋ を長押しすると、すぐ ❤️（いつもの投稿の操作と同じ）
  await page2.getByLabel(/^リアクション \d+件。押すと絵文字/).filter({ visible: true }).first().click({ delay: 800 });
  await until(async () => (await query({ kinds: [7], authors: [me.pk] })).length > 0, "リアクションがリレーに届かない");
  await until(async () => (await page2.getByTestId("plaza-fx-heart").count()) > 0, "♥ の演出が出ない", 5000);
  await page.close();
  return page2;
});

test("広場：同じ話題の人は 1 つの輪に集まって看板が立ち、順に話す。上の「いまの話題」から輪へ移れる", async () => {
  const me = user("e2e-circle-me");
  const [a, b, c, d, e, f] = ["a", "b", "c", "d", "e", "f"].map((x) => user(`e2e-circle-${x}`));
  await Promise.all([me, a, b, c, d, e, f].map(profile));
  await note(a, "焚き火でマシュマロを焼いた #e2ecamp", 300);
  await note(b, "キャンプの夜は星がきれい #e2ecamp", 200);
  await note(c, "テントを張りました #e2ecamp", 100);
  // 同じ投稿への返信は「やりとり」の輪
  const root = await note(d, "ラーメンの話", 400);
  await publish(e, { kind: 1, created_at: now() - 50, content: "味噌がいちばん", tags: [["e", root.id, "", "root"], ["p", d.pk]] });
  // 話題のない人は輪に入らない
  await note(f, "ひとりで散歩", 30);
  await contacts(me, [a, b, c, d, e, f]);
  const page = await open(me, { prefs: { lastFeed: "plaza" } });
  await page.getByLabel("フォローの広場にいる人：6人").waitFor({ timeout: 15_000 });
  // 話の輪の看板と、上の「いまの話題」（スマホでは広場を広く見せるため、たたんである。💬 で出す）
  await page.getByLabel(/^話の輪：#e2ecamp、3人/).waitFor({ timeout: 15_000 });
  await page.getByLabel(/^話の輪：「ラーメンの話」、2人/).waitFor({ timeout: 10_000 });
  if ((await page.getByLabel("いまの話題", { exact: true }).count()) > 0) throw new Error("スマホで、話題のカードが初めから出ている");
  await page.getByRole("button", { name: "話題のカードを出す" }).click();
  await page.getByRole("button", { name: /^#e2ecamp 3人/ }).waitFor();
  if ((await page.getByLabel(/^話の輪：.*ひとりで散歩/).count()) > 0) throw new Error("話題のない人に看板が立っている");
  // 輪の人は看板のそばに集まっている
  const sign = await page.getByLabel(/^話の輪：#e2ecamp/).boundingBox();
  for (const u of [a, b, c]) {
    await until(async () => {
      const box = await page.getByLabel(`${u.name}（押すとリアクション・話しかける）`).boundingBox();
      return Math.hypot(box.x + box.width / 2 - (sign.x + sign.width / 2), box.y + box.height - sign.y) < 230;
    }, `${u.name} が #e2ecamp の輪に集まっていない`, 8000);
  }
  // 輪では 1 人ずつ話す（話している人の頭に印が 1 つ。聞いている人は「…」も出さない）。言葉は看板に出る。しばらくすると次の人の番になる
  const texts = { [a.name]: "焚き火でマシュマロを焼いた #e2ecamp", [b.name]: "キャンプの夜は星がきれい #e2ecamp", [c.name]: "テントを張りました #e2ecamp" };
  const speaking = async () => {
    const out = [];
    for (const [name, text] of Object.entries(texts)) if ((await page.getByLabel(`${name}：${text}`, { exact: true }).count()) > 0) out.push(name);
    return out;
  };
  let first = [];
  await until(async () => (first = await speaking()).length === 1, "輪の中で話している人が 1 人ではない", 8000);
  if ((await page.getByLabel(/^e2e-circle-[abc] の投稿：/).count()) > 0) throw new Error("輪で聞いている人に「…」が出ている");
  await until(async () => (await page.getByLabel(/^話の輪：#e2ecamp/).innerText()).includes(texts[first[0]].slice(0, 6)), "看板に、いま話している人の言葉が出ない", 4000);
  await until(async () => {
    const now2 = await speaking();
    return now2.length === 1 && now2[0] !== first[0];
  }, "輪の中で次の人に順番が回らない", 10_000);
  // 看板を押すと、輪の人がそれぞれ何を話しているかの一覧
  await page.getByLabel(/^話の輪：#e2ecamp/).click();
  await until(() => visible(page, "#e2ecamp（3人）"), "看板を押しても、輪の人の話の一覧が出ない");
  for (const u of [a, b, c]) if (!(await page.getByRole("button", { name: u.name, exact: true }).count())) throw new Error(`輪の人の一覧に ${u.name} がいない`);
  await page.getByRole("button", { name: "閉じる", exact: true }).click();
  // 「いまの話題」の札を押すと、その輪が見えるところへすべる
  await page.getByRole("button", { name: /^「ラーメンの話」 2人/ }).click();
  await until(async () => {
    const box = await page.getByLabel(/^話の輪：「ラーメンの話」/).boundingBox();
    return box && box.x > 0 && box.x + box.width < 390 && box.y > 80 && box.y < 760;
  }, "「いまの話題」を押しても、その輪が見えるところへ移らない", 5000);
  return page;
});

test("けむりを見る：上の棒は時間とともになめらかに伸び、押しているあいだは止まる。上へはらうと返事の欄、紙飛行機で DM に送れる", async () => {
  const me = user("e2e-storybar-me");
  const friend = user("e2e-storybar-friend");
  await profile(friend);
  await contacts(me, [friend]);
  // 文字だけの Kemuri は、文が長いほど長く見せる（この長さなら 12 秒）
  const long = "棒の伸びを見るけむり。" + "ゆっくり読んでください。".repeat(10);
  await publish(friend, { kind: 20, content: long, created_at: now() - 30, tags: [["t", "noroshi-story"], ["expiration", String(now() + 86400)]] });
  const page = await open(me);
  await page.getByLabel(/^e2e-storybar-friend の Kemuri/).first().click({ timeout: 15_000 });
  await until(() => visible(page, /^棒の伸びを見るけむり/), "けむりが出ない", 15_000);
  // いま伸びている棒の長さ（scaleX）
  const scale = () =>
    page.evaluate(() => {
      const row = document.querySelector('[aria-label^="Kemuri の進み"]');
      const fill = row?.children[0]?.firstElementChild;
      const m = fill ? getComputedStyle(fill).transform : "";
      const v = m.startsWith("matrix(") ? Number(m.slice(7).split(",")[0]) : 1;
      return Number.isFinite(v) ? v : 0;
    });
  await sleep(700);
  const a = await scale();
  await sleep(700);
  const b = await scale();
  if (!(b > a + 0.03)) throw new Error(`上の棒が伸びていない（${a} → ${b}）`);
  // 押しているあいだは止まる
  await page.mouse.move(250, 420);
  await page.mouse.down();
  await sleep(600);
  const c = await scale();
  await sleep(900);
  const d = await scale();
  await page.mouse.up();
  if (Math.abs(d - c) > 0.02) throw new Error(`押しているのに棒が伸びた（${c} → ${d}）`);
  // 上へはらうと返事の欄に入る（打っているあいだは止まる）
  await page.mouse.move(195, 560);
  await page.mouse.down();
  await page.mouse.move(195, 420, { steps: 10 });
  await page.mouse.up();
  await until(() => page.evaluate(() => document.activeElement?.getAttribute("aria-label") === "Kemuri に返事"), "上へはらっても返事の欄に入らない", 5000);
  await page.evaluate(() => document.activeElement?.blur());
  // 紙飛行機：DM で送る画面が開く
  await page.getByLabel("この Kemuri を DM で送る").click();
  await until(() => page.url().includes("/dm-share"), "紙飛行機を押しても DM で送る画面が開かない");
  return page;
});

test("広場：話題のカードに顔ぶれとそれぞれのひとことが出て、「一覧」で話題ごとにだれが何を書いたかを見られ、押すと話しかける", async () => {
  const me = user("e2e-digest-me");
  const [a, b, c, f] = ["a", "b", "c", "f"].map((x) => user(`e2e-digest-${x}`));
  await Promise.all([me, a, b, c, f].map(profile));
  await note(a, "朝の焚き火はあたたかい #e2edigest", 300);
  await note(b, "コーヒーをいれました #e2edigest", 200);
  await note(c, "薪を割っています #e2edigest", 100);
  await note(f, "ひとりで散歩中", 30);
  await contacts(me, [a, b, c, f]);
  const page = await open(me, { prefs: { lastFeed: "plaza" } });
  await page.getByLabel("フォローの広場にいる人：4人").waitFor({ timeout: 15_000 });
  await page.getByRole("button", { name: "話題のカードを出す" }).click();
  // 話題のカード：話題・人数のあとに、輪の人のひとこと
  const card = page.getByRole("button", { name: /^#e2edigest 3人。/ });
  await card.waitFor({ timeout: 15_000 });
  // 名前はプロフィールが届いたら出る
  await until(async () => {
    const label = (await card.getAttribute("aria-label")) ?? "";
    return [a, b, c].every((u) => label.includes(`${u.name}：`));
  }, "話題のカードに、輪の人の名前とひとことが出ない", 10_000);
  await page.getByRole("button", { name: /^ひとりで話している人 1人/ }).waitFor();
  // 一覧（右上の「⋯」から）：話題ごとに、だれが何を書いたか
  await page.getByRole("button", { name: "広場のメニュー" }).click();
  await page.getByRole("button", { name: /^広場のようす/ }).click();
  await page.getByLabel("広場のようす", { exact: true }).waitFor();
  await page.getByRole("button", { name: /^話題：#e2edigest、3人/ }).waitFor();
  for (const [u, t] of [[a, "朝の焚き火はあたたかい"], [b, "コーヒーをいれました"], [c, "薪を割っています"], [f, "ひとりで散歩中"]])
    await page.getByRole("button", { name: new RegExp(`^${u.name}：${t}.*。押すと話しかける$`) }).waitFor({ timeout: 5000 });
  // 押すと一覧を閉じ、その人に話しかける（広場の吹き出しにも同じ名前とひとことが出るので、一覧の行を「押すと話しかける」で選ぶ）
  await page.getByRole("button", { name: new RegExp(`^${f.name}：ひとりで散歩中.*。押すと話しかける$`) }).click();
  await until(async () => (await page.getByLabel("広場のようす", { exact: true }).count()) === 0, "人を押しても一覧が閉じない");
  await page.getByLabel(`${f.name} に話しかける`).waitFor({ timeout: 10_000 });
  return page;
});

test("広場：下の「いまの声」に新しい順に並び、新着を押すとその人へ。届いた反応は数と演出に、返信した人は歩いてくる。人を押すと札からすぐ 😂 を付けられる", async () => {
  const me = user("e2e-voice-me");
  const [a, b, c, d] = ["a", "b", "c", "d"].map((x) => user(`e2e-voice-${x}`));
  await Promise.all([me, a, b, c, d].map(profile));
  // a は 2 時間前（はじめて開いたときは、30 分前までを読んだことにする）、b は 5 分前（新着）
  await note(a, "昔の焚き火のはなし", 7200);
  const postB = await note(b, "いま丘の上にいます", 300);
  await contacts(me, [a, b, c]);
  const page = await open(me, { prefs: { lastFeed: "plaza" } });
  await page.getByLabel("フォローの広場にいる人：2人").waitFor({ timeout: 15_000 });
  // いまの声：新しい順。b は新着、a は読んだもの
  const voice = (u, text, unread) => page.getByRole("button", { name: `いまの声：${u.name}「${text}」${unread ? "（新着）" : ""}`, exact: true });
  await voice(b, "いま丘の上にいます", true).waitFor({ timeout: 10_000 });
  await voice(a, "昔の焚き火のはなし", false).waitFor();
  if ((await voice(b, "いま丘の上にいます", true).boundingBox()).x > (await voice(a, "昔の焚き火のはなし", false).boundingBox()).x)
    throw new Error("いまの声が新しい順に並んでいない");
  // 新着を押すと、その人のところへすべり、新着の印が消える
  await page.getByRole("button", { name: "次の新しい声へ（新着 1）" }).click();
  await voice(b, "いま丘の上にいます", false).waitFor({ timeout: 5000 });
  if ((await page.getByRole("button", { name: /^次の新しい声へ/ }).count()) > 0) throw new Error("新着を押しても、新着の数が残っている");

  // 新しく話した人は、広場の端から入ってきて「NEW」が付き、いまの声に新着として出る
  const postC = await note(c, "いま着きました", 0);
  await page.getByLabel("フォローの広場にいる人：3人").waitFor({ timeout: 15_000 });
  await page.getByTestId("plaza-fresh").first().waitFor({ timeout: 5000 });
  await voice(c, "いま着きました", true).waitFor({ timeout: 5000 });
  await page.getByRole("button", { name: "次の新しい声へ（新着 1）" }).waitFor();

  // 本当に届いた反応：フォローしていない d が b の投稿に 🎉 とリポスト → b のまわりに演出が出て、吹き出しに数
  await sleep(1500);
  await publish(d, { kind: 7, content: "🎉", tags: [["e", postB.id], ["p", b.pk]] });
  await until(async () => (await page.getByTestId("plaza-fx-heart").count()) > 0, "届いたリアクションの演出が出ない", 10_000);
  await until(() => visible(page, /🎉1/), "吹き出しに、届いたリアクションの数が出ない", 10_000);
  await sleep(900);
  await publish(d, { kind: 6, content: "", tags: [["e", postB.id, ""], ["p", b.pk]] });
  await until(async () => (await page.getByTestId("plaza-fx-repost").count()) > 0, "届いたリポストの演出が出ない", 10_000);
  // 返信した人（広場にいる a）は、返信した相手（b）のところへ歩いてくる
  await publish(a, { kind: 1, created_at: now(), content: "いいね、そっちへ行きます", tags: [["e", postB.id, "", "root"], ["p", b.pk]] });
  await until(async () => {
    const ba = await page.getByLabel("e2e-voice-a（押すとリアクション・話しかける）").boundingBox();
    const bb = await page.getByLabel("e2e-voice-b（押すとリアクション・話しかける）").boundingBox();
    return !!ba && !!bb && Math.hypot(ba.x - bb.x, ba.y - bb.y) < 150;
  }, "返信した人が、返信した相手のところへ歩いてこない", 12_000);

  // 人を押すと札：😂 を押すと、その人の吹き出しの投稿にリアクション（kind 7「😂」）が上がり、札は閉じる
  await page.getByLabel("e2e-voice-c（押すとリアクション・話しかける）").click();
  await page.getByTestId("plaza-quick-react").waitFor();
  await page.getByRole("button", { name: "e2e-voice-cの投稿に笑う" }).click();
  await until(
    async () => (await query({ kinds: [7], authors: [me.pk] })).some((e) => e.content === "😂" && e.tags.some((t) => t[0] === "e" && t[1] === postC.id)),
    "札の 😂 がリレーに届かない",
  );
  if ((await page.getByTestId("plaza-quick-react").count()) > 0) throw new Error("リアクションしても札が閉じない");
  await until(async () => (await page.getByTestId("plaza-fx-heart").count()) > 0, "自分の 😂 の演出が出ない", 8000);
  // 札は、地面を押すと閉じる（歩かない）
  await page.getByLabel("e2e-voice-a（押すとリアクション・話しかける）").click();
  await page.getByTestId("plaza-quick-react").waitFor();
  await page.keyboard.press("Escape");
  await until(async () => (await page.getByTestId("plaza-quick-react").count()) === 0, "Esc で札が閉じない");

  // 読んだ印は、開き直しても残る（b は押した、c は 😂 を付けた）
  await page.reload();
  await page.getByLabel(/^フォローの広場にいる人：/).waitFor({ timeout: 15_000 });
  await voice(b, "いま丘の上にいます", false).waitFor({ timeout: 10_000 });
  await voice(c, "いま着きました", false).waitFor({ timeout: 10_000 });

  // フォロー・日本語の切り替え
  await page.getByRole("button", { name: "広場：日本語" }).click();
  await page.getByLabel(/^日本語の広場にいる人：/).waitFor({ timeout: 15_000 });
  await page.getByRole("button", { name: "広場：フォロー" }).click();
  await page.getByLabel(/^フォローの広場にいる人：/).waitFor({ timeout: 15_000 });
  return page;
});

test("下のメニュー：5 つのタブ（マイページで自分のプロフィール）、投稿のボタンはホームとマイページに浮かび、読み進めると沈む。長押しで並べ替え、「マイページ」は動かさずに離すとアカウントの切り替え", async () => {
  const me = user("e2e-tabs");
  await profile(me);
  const friend = user("e2e-tabs-friend");
  await profile(friend);
  for (let i = 0; i < 12; i++) await note(friend, `下のメニューの確認 ${i + 1}\n\n長めの本文で一覧を下へ読み進められるように`, 60 + i);
  await note(me, "マイページに出る自分の投稿", 30);
  await contacts(me, [friend]);
  const page = await open(me);
  const tab = (name) => page.getByRole("tab", { name: new RegExp(`^${name}`) }).last();
  const NAMES = ["ホーム", "通知", "DM", "メニュー", "マイページ"];
  const order = async (p = page) => {
    const xs = await Promise.all(NAMES.map(async (n) => (await p.getByRole("tab", { name: new RegExp(`^${n}`) }).last().boundingBox()).x));
    return NAMES.map((n, i) => [n, xs[i]]).sort((a, b) => a[1] - b[1]).map((x) => x[0]).join(",");
  };
  if ((await order()) !== "ホーム,通知,DM,メニュー,マイページ") throw new Error(`初めの並びが違う：${await order()}`);
  const fab = () => page.getByRole("button", { name: "投稿する（のろしを上げる）" }).filter({ visible: true });
  const fabShown = async () => {
    const b = fab().first();
    if ((await b.count()) === 0) return false;
    return page.evaluate((el) => {
      // 浮かせた入れもの（ボタンの親）の透明度で見る（沈めたときは 0）
      let n = el;
      while (n && n !== document.body) {
        if (Number(getComputedStyle(n).opacity) < 0.5) return false;
        n = n.parentElement;
      }
      return true;
    }, await b.elementHandle());
  };
  // ホーム：投稿のボタンは下のメニューの上に浮かぶ（下のメニューの中ではない）
  await until(fabShown, "ホームに投稿のボタンがない");
  const fb = await fab().first().boundingBox();
  const hb = await tab("ホーム").boundingBox();
  if (fb.y + fb.height > hb.y - 4) throw new Error(`投稿のボタンが下のメニューに重なっている（ボタンの下 ${fb.y + fb.height}・タブの上 ${hb.y}）`);
  // 下へ読み進めると沈み、上へ戻すと出る
  await until(() => visible(page, "下のメニューの確認 1"), "ホームに投稿が出ない", 15_000);
  await page.mouse.move(195, 450);
  for (let i = 0; i < 6; i++) {
    await page.mouse.wheel(0, 300);
    await sleep(150);
  }
  await until(async () => !(await fabShown()), "下へ読み進めても、投稿のボタンが沈まない", 4000);
  for (let i = 0; i < 6; i++) {
    await page.mouse.wheel(0, -300);
    await sleep(150);
  }
  await until(fabShown, "上へ戻しても、投稿のボタンが出ない", 4000);
  // 通知には出さない
  await tab("通知").click();
  await sleep(600);
  if (await fabShown()) throw new Error("通知の画面に投稿のボタンが出ている");
  // マイページ：自分のプロフィール。右上に QR コードと設定、メニューには設定・編集のカードがない
  await tab("マイページ").click();
  await until(async () => (await page.getByRole("button", { name: "設定", exact: true }).filter({ visible: true }).count()) > 0, "マイページの右上に設定がない");
  await until(async () => (await page.getByRole("button", { name: "QR コード", exact: true }).filter({ visible: true }).count()) > 0, "マイページの右上に QR コードがない");
  await until(() => visible(page, "マイページに出る自分の投稿"), "マイページに自分の投稿が出ない");
  await until(fabShown, "マイページに投稿のボタンがない");
  await page.getByRole("button", { name: "設定", exact: true }).filter({ visible: true }).first().click();
  await until(() => page.url().includes("/settings"), "マイページの設定を押しても、設定が開かない");
  await page.goBack();
  await tab("メニュー").click();
  await until(async () => (await page.getByRole("button", { name: "ブックマーク", exact: true }).filter({ visible: true }).count()) > 0, "メニューに機能の一覧が出ない");
  // 設定はメニューのマス目にもある（2026-11-02 本人の依頼「設定の項目はメニューに入れるべき」。マイページの右上からも開ける）
  if ((await page.getByRole("button", { name: "設定", exact: true }).filter({ visible: true }).count()) === 0) throw new Error("メニューのマス目に設定がない");
  // 「DM」を長押しして、左へ 2 つ分動かして離す
  const box = await tab("DM").boundingBox();
  const [cx, cy] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await sleep(700);
  await until(() => visible(page, "左右に動かして並べ替え"), "長押ししても、並べ替えの案内が出ない", 3000);
  await page.mouse.move(cx - box.width * 2, cy, { steps: 12 });
  await page.mouse.up();
  await until(async () => (await order()) === "DM,ホーム,通知,メニュー,マイページ", `並びが変わらない（${await order()}）`, 4000);
  // 開き直しても残る。ふつうに押せばその画面へ移る
  await page.goto(BASE);
  await tab("通知").waitFor({ timeout: 15_000 });
  if ((await order()) !== "DM,ホーム,通知,メニュー,マイページ") throw new Error(`開き直すと並びが戻る：${await order()}`);
  await tab("DM").click();
  await until(() => visible(page, "メッセージ"), "並べ替えたあと、タブを押しても画面が変わらない");
  // 「マイページ」を長押しして、動かさずに離すと、アカウントの切り替え
  const mb = await tab("マイページ").boundingBox();
  await page.mouse.move(mb.x + mb.width / 2, mb.y + mb.height / 2);
  await page.mouse.down();
  await sleep(700);
  await page.mouse.up();
  await until(() => visible(page, "アカウントを切り替え"), "「マイページ」を長押しして離しても、アカウントの切り替えが出ない");
  // 前の版（4 つのタブ）で並べ替えていた人は、その並びのうしろにマイページを足す
  const old = await open(user("e2e-tabs-old"), { prefs: { tabOrder: ["dm", "me", "index", "alerts"] } });
  await old.getByRole("tab", { name: /^通知/ }).last().waitFor({ timeout: 15_000 });
  if ((await order(old)) !== "DM,メニュー,ホーム,通知,マイページ") throw new Error(`前の版の並びが引き継がれない：${await order(old)}`);
  await old.close();
  return page;
});

test("プロフィールの名刺：真ん中の名刺に名刺の色・よく話すこと・確かめた GitHub・のろしの記録。つながりのカード・よくもらうスタンプ・名刺のうら・フォローしているタグは出さない", async () => {
  const me = user("e2e-card-me");
  const friend = user("e2e-card-friend");
  const both = user("e2e-card-both");
  await profile(me);
  await profile(both);
  // 名刺の色はラベンダー
  await publish(friend, { kind: 0, created_at: now() - 3600, content: JSON.stringify({ name: "名刺の友だち", noroshi_color: "lavender" }) });
  const gist = "aa11bb22cc33dd44ee55ff66";
  const fakeGist = "ff11ee22dd33cc44bb55aa66";
  // つながり：GitHub（gist で確かめられる）・X（申告）・別人の gist（確かめて合わない → 出さない）
  await publish(friend, {
    kind: 10011,
    content: "",
    tags: [
      ["i", "github:friend-gh", gist],
      ["i", "twitter:friend_x", "1234567890"],
      ["i", "github:someone-else", fakeGist],
    ],
  });
  for (let i = 0; i < 3; i++) await publish(friend, { kind: 1, created_at: now() - 600 - i, content: `ビットコインの話 ${i} #bitcoin`, tags: [["t", "bitcoin"]] });
  await publish(friend, { kind: 1, created_at: now() - 900, content: "ラーメン #ramen", tags: [["t", "ramen"]] });
  await publish(friend, { kind: 1, created_at: now() - 901, content: "またラーメン #ramen", tags: [["t", "Ramen"]] });
  // やりとり：自分から相手へ、相手から自分へ
  const mine = await note(me, "はじめまして", 86400 * 3);
  await publish(friend, { kind: 1, created_at: now() - 86400 * 2, content: "よろしく！", tags: [["e", mine.id, "", "root"], ["p", me.pk]] });
  await publish(friend, { kind: 7, created_at: now() - 3600, content: "🔥", tags: [["e", mine.id], ["p", me.pk]] });
  // フォロー：おたがいに、どちらも both をフォロー
  await contacts(me, [friend, both]);
  await contacts(friend, [me, both]);
  // フォローしているタグ（kind 10015）はプロフィールに出さない（2026-11-01 本人の依頼）
  await publish(friend, { kind: 10015, content: "", tags: [["t", "followedtagx"]] });

  const page = await open(me);
  // GitHub の gist のまね（持ち主と本文の npub を確かめる）
  await page.route("https://api.github.com/gists/**", (route) => {
    const id = route.request().url().split("/").pop();
    const owner = id === gist ? "friend-gh" : "someone-else";
    const content = id === gist ? `Verifying that I control the following Nostr public key: ${nip19.npubEncode(friend.pk)}` : "nothing here";
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ owner: { login: owner }, files: { "nostr.md": { content } } }) });
  });
  await goInApp(page, `/user/${friend.pk}`);
  await until(() => visible(page, "名刺の友だち"), "プロフィールが出ない", 15_000);
  // 3 よく話すこと（2 回以上のタグ。大文字・小文字は同じとみる）
  await until(() => visible(page, "#bitcoin"), "よく話すことに #bitcoin が出ない");
  if (!(await visible(page, "#ramen"))) throw new Error("よく話すことに #ramen が出ない（大文字・小文字をまとめていない）");
  // 2 本人の確かめ：GitHub は ✓、X は申告、合わない gist は出さない
  await until(async () => (await page.getByLabel(/^GitHub friend-gh、本人の確認済み$/).count()) > 0, "確かめた GitHub に ✓ が付かない");
  if ((await page.getByLabel(/^X @friend_x、本人の申告/).count()) === 0) throw new Error("X のつながりが申告として出ない");
  await sleep(500);
  if ((await page.getByLabel(/someone-else/).count()) > 0) throw new Error("確かめて合わなかった GitHub を出している");
  // 4 名刺の色：よく話すことの札などが、その人の色（ラベンダー）で塗られる
  const hasLavender = await page.evaluate(() => [...document.querySelectorAll("*")].some((n) => getComputedStyle(n).backgroundColor === "rgb(240, 234, 254)" || getComputedStyle(n).color === "rgb(138, 99, 240)"));
  if (!hasLavender) throw new Error("名刺の色（ラベンダー）がどこにも使われていない");
  // フォローの関係は名前の下の札だけ（あなたとのつながりのカードは出さない）
  await until(() => visible(page, "フォローされています"), "フォローされていることが出ない");
  if ((await visible(page, "あなたとのつながり")) || (await visible(page, "はじめてのやりとり"))) throw new Error("あなたとのつながりのカードが残っている");
  // 7 のろしの記録（よくもらうスタンプは出さない）
  if (!(await visible(page, "のろしの記録"))) throw new Error("のろしの記録が出ない");
  if (await visible(page, "よくもらうスタンプ")) throw new Error("よくもらうスタンプが残っている");
  // 名刺のうら・フォローしているタグは出さない（2026-11-01 本人の依頼）
  if ((await page.getByLabel("名刺を裏返して QR コードを見る").count()) > 0 || (await visible(page, "名刺のうら"))) throw new Error("名刺のうらが残っている");
  if ((await visible(page, "フォローしているタグ")) || (await visible(page, "#followedtagx"))) throw new Error("フォローしているタグが残っている");
  // 3 タグを押すと、その人のそのタグの投稿
  await page.getByLabel(/^よく話すこと #bitcoin/).first().click();
  await until(() => visible(page, "名刺の友だち の投稿"), "タグの画面が、その人の投稿にしぼられていない");
  await until(() => visible(page, "ビットコインの話 0"), "その人の #bitcoin の投稿が出ない");
  return page;
});

test("やわらかい動き：プロフィールのタブを替えても、名刺がもう一度浮かび上がらない。投稿・返信・いいねのあいだは名刺を作り直さない", async () => {
  const me = user("e2e-soft-tab-me");
  const friend = user("e2e-soft-tab-friend");
  await publish(friend, { kind: 0, created_at: now() - 3600, content: JSON.stringify({ name: "タブの友だち" }) });
  await note(friend, "タブの友だちの投稿", 120);
  const page = await open(me);
  await watchAnims(page);
  await goInApp(page, `/user/${friend.pk}`);
  await until(() => visible(page, "タブの友だちの投稿"), "プロフィールの投稿が出ない", 15_000);
  // 開いたときは、名刺の数のタイルがぽんっと出る（Enter.web.tsx の pop）
  const pop = (a) => /scale\(0\.6/.test(a.frames);
  await until(async () => (await anims(page)).some(pop), "開いたときに、名刺の数のタイルが出てこない", 3000);
  await sleep(900);
  // 投稿 → いいね：同じ一覧のまま（名刺の名前の部品が、画面に残ったまま）
  await page.evaluate(() => {
    window.__nameEl = document.querySelector('[data-testid="profile-layout-card"]');
    window.__anims.length = 0;
  });
  await page.getByRole("tab", { name: "いいね" }).click();
  await until(() => visible(page, "いいねした投稿はまだありません"), "いいねのタブが開かない", 15_000);
  if (!(await page.evaluate(() => !!window.__nameEl && window.__nameEl.isConnected))) throw new Error("いいねのタブに替えたら、名刺を作り直した");
  // 画像のタブ（別の一覧）に替えても、名刺・タイルはもう動かない
  await page.getByRole("tab", { name: "画像" }).click();
  await until(() => visible(page, "画像の投稿はまだありません"), "画像のタブが開かない", 15_000);
  await sleep(700);
  if ((await anims(page)).some(pop)) throw new Error("タブを替えたら、名刺の数のタイルがもう一度ぽんっと出た");
  return page;
});

test("名刺を交換：交換の QR（satsosnostr://meet/…）を開くと、押したときだけフォローして会った日を残し、つながりに出る。「自分の名刺も見せる」は自分の QR の「名刺を交換」", async () => {
  const me = user("e2e-meet-me");
  const friend = user("e2e-meet-friend");
  await profile(me);
  await publish(friend, { kind: 0, created_at: now() - 3600, content: JSON.stringify({ name: "会った人" }) });
  await contacts(me, []);
  const page = await open(me);
  await goInApp(page, `/meet/${nip19.npubEncode(friend.pk)}`);
  await until(() => visible(page, "会った人"), "名刺の交換の画面が出ない", 15_000);
  await sleep(800);
  // 開いただけではフォローしない
  const before = (await query({ kinds: [3], authors: [me.pk] })).sort((a, b) => b.created_at - a.created_at)[0];
  if (before?.tags.some((t) => t[1] === friend.pk)) throw new Error("開いただけでフォローしている");
  await page.getByRole("button", { name: "フォローして、会った日を残す" }).click();
  await until(async () => {
    const latest = (await query({ kinds: [3], authors: [me.pk] })).sort((a, b) => b.created_at - a.created_at)[0];
    return !!latest?.tags.some((t) => t[1] === friend.pk);
  }, "押してもフォローしない");
  await until(() => visible(page, "に名刺を交換しています"), "会った日が残らない");
  await page.getByRole("button", { name: /のプロフィールを見る$/ }).click();
  await until(() => visible(page, /^名刺を交換した日 /), "プロフィールに名刺を交換した日が出ない", 15_000);
  // 自分の名刺も見せる → 自分の QR の画面が「名刺を交換」で開く
  await goInApp(page, `/meet/${nip19.npubEncode(friend.pk)}`);
  await page.getByRole("button", { name: "自分の名刺も見せる" }).click();
  await until(async () => (await page.getByRole("tab", { name: "名刺を交換", selected: true }).count()) > 0, "自分の QR の画面で、名刺を交換を選んでいない");
  // ほかの人の QR には「名刺を交換」を出さない
  await goInApp(page, `/qr/${friend.pk}`);
  await until(() => visible(page, "会った人"), "ほかの人の QR の画面が出ない", 15_000);
  if ((await page.getByRole("tab", { name: "名刺を交換" }).count()) > 0) throw new Error("ほかの人の QR に、名刺を交換を出している");
  return page;
});

test("プロフィールの編集：名刺の色を選んで保存し、GitHub の gist を確かめてからつながり（kind 10011）を公開する", async () => {
  const me = user("e2e-card-edit");
  await publish(me, { kind: 0, created_at: now() - 3600, content: JSON.stringify({ name: "card-edit", other: "残す" }) });
  const page = await open(me);
  const gist = "0123456789abcdef0123";
  let gistBody = "まだ書いていない";
  await page.route("https://api.github.com/gists/**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ owner: { login: "me-gh" }, files: { "a.md": { content: gistBody } } }) }),
  );
  await goInApp(page, "/profile-edit");
  await until(async () => (await page.getByLabel("名刺の色：ラベンダー").count()) > 0, "名刺の色を選べない", 15_000);
  await page.getByLabel("名刺の色：ラベンダー").click();
  await page.getByRole("button", { name: "署名して保存" }).click();
  await until(async () => {
    const k0 = (await query({ kinds: [0], authors: [me.pk] })).sort((a, b) => b.created_at - a.created_at)[0];
    const c = k0 ? JSON.parse(k0.content) : {};
    return c.noroshi_color === "lavender" && c.other === "残す";
  }, "名刺の色がプロフィールに書かれない（またはほかの項目が消えた）");
  // GitHub：gist に証明がないうちは公開しない
  await goInApp(page, "/profile-edit");
  await until(async () => (await page.getByLabel("GitHub のユーザー名").count()) > 0, "GitHub の欄がない", 15_000);
  await page.getByLabel("GitHub のユーザー名").fill("me-gh");
  await page.getByLabel("gist の URL").fill(`https://gist.github.com/me-gh/${gist}`);
  await page.getByRole("button", { name: "確かめて公開" }).click();
  await until(() => visible(page, "gist に証明の文が見つかりませんでした"), "証明のない gist で、断らない");
  if ((await query({ kinds: [10011], authors: [me.pk] })).length > 0) throw new Error("確かめられないのに公開した");
  gistBody = `Verifying that I control the following Nostr public key: ${nip19.npubEncode(me.pk)}`;
  await page.getByRole("button", { name: "確かめて公開" }).click();
  await until(async () => {
    const ev = (await query({ kinds: [10011], authors: [me.pk] }))[0];
    return !!ev?.tags.some((t) => t[0] === "i" && t[1] === "github:me-gh" && t[2] === gist);
  }, "つながり（kind 10011）が公開されない");
  return page;
});

test("プロフィールの形：バナーが大きく見え、本人の選んだ形（ポスター）で出る。見る人は自分の形に固定でき、編集で選んだ形が kind 0 に入る", async () => {
  const me = user("e2e-layout-me");
  const friend = user("e2e-layout-friend");
  await profile(me);
  await publish(friend, { kind: 0, created_at: now() - 3600, content: JSON.stringify({ name: "ポスターの人", banner: `${BASE}/e2e/noroshi-art.png`, noroshi_layout: "poster" }) });
  await contacts(me, [friend]);
  const page = await open(me);
  await goInApp(page, `/user/${friend.pk}`);
  await until(async () => (await page.getByTestId("profile-layout-poster").count()) > 0, "本人の選んだ形（ポスター）で出ない", 15_000);
  // バナーは幅いっぱいに大きく（前は 140 のうち 40 が名刺に隠れていた）
  const banner = page.getByLabel("バナー画像を拡大").filter({ visible: true }).first();
  await until(async () => ((await banner.boundingBox().catch(() => null))?.height ?? 0) >= 240, "ポスターのバナーが大きく出ない");
  // 見る人の設定で「すっきり」に固定する
  await goInApp(page, "/look");
  await page.getByRole("radio", { name: "人のプロフィールの形：すっきり" }).click();
  await goInApp(page, `/user/${friend.pk}`);
  await until(async () => (await page.getByTestId("profile-layout-simple").count()) > 0, "見る人の形（すっきり）に変わらない", 15_000);
  // 名刺の形でも、バナーはほとんど見える（名刺が重なるのは下の端だけ）
  await goInApp(page, "/look");
  await page.getByRole("radio", { name: "人のプロフィールの形：名刺" }).click();
  await goInApp(page, `/user/${friend.pk}`);
  await until(async () => (await page.getByTestId("profile-layout-card").count()) > 0, "名刺の形に変わらない", 15_000);
  const box = await page.getByLabel("バナー画像を拡大").filter({ visible: true }).first().boundingBox();
  if (!box || box.height < 150) throw new Error(`名刺の形のバナーが低い（${box?.height}）`);
  // 自分のプロフィールの形を選んで保存
  await goInApp(page, "/profile-edit");
  await until(async () => (await page.getByLabel("プロフィールの形：ひろびろ").count()) > 0, "プロフィールの形を選べない", 15_000);
  await page.getByLabel("プロフィールの形：ひろびろ").click();
  await page.getByRole("button", { name: "署名して保存" }).click();
  await until(async () => {
    const k0 = (await query({ kinds: [0], authors: [me.pk] })).sort((a, b) => b.created_at - a.created_at)[0];
    return !!k0 && JSON.parse(k0.content).noroshi_layout === "wide";
  }, "選んだ形が kind 0 の noroshi_layout に入らない");
  return page;
});

test("安全：知らない人の返信はたたまれて「見る」で出る。フォローのフォローは出す。籠城モードでは知らない人を出さない", async () => {
  const me = user("e2e-shield-me");
  const friend = user("e2e-shield-friend");
  const fof = user("e2e-shield-fof");
  const stranger = user("e2e-shield-stranger");
  for (const u of [me, friend, fof, stranger]) await profile(u);
  await contacts(me, [friend]);
  await contacts(friend, [fof]);
  const root = await note(me, "安全のテストの投稿", 120);
  await publish(fof, { kind: 1, created_at: now() - 60, content: "フォローのフォローの返信です", tags: [["e", root.id, "", "root"], ["p", me.pk]] });
  await publish(stranger, { kind: 1, created_at: now() - 50, content: "知らない人の返信です", tags: [["e", root.id, "", "root"], ["p", me.pk]] });
  const page = await open(me);
  await goInApp(page, `/thread/${root.id}`);
  await until(() => visible(page, "フォローのフォローの返信です"), "フォローのフォローの返信が出ない", 15_000);
  await until(() => visible(page, "知らない人・スパムらしい返信 1 件をたたんでいます"), "知らない人の返信がたたまれない", 15_000);
  if (await visible(page, "知らない人の返信です")) throw new Error("たたんだ返信が見えている");
  await page.getByRole("button", { name: /知らない人・スパムらしい返信 1 件を見る/ }).click();
  await until(() => visible(page, "知らない人の返信です"), "「見る」を押しても出ない");
  // 通知も、知らない人のものはたたむ
  await goInApp(page, "/alerts");
  await until(() => visible(page, "知らない人からの通知 1 件をたたんでいます"), "知らない人の通知がたたまれない", 15_000);
  // 籠城モード：知らない人を出さない
  await goInApp(page, "/settings?section=safety");
  await page.getByLabel("籠城モードを 1 時間").click();
  await until(() => visible(page, "籠城モード（籠城中）"), "籠城モードにならない");
  await goInApp(page, `/thread/${root.id}`);
  await until(() => visible(page, "安全の設定で、1 件の返信を出していません"), "籠城中に知らない人の返信を出している", 15_000);
  await goInApp(page, "/");
  await until(() => visible(page, /籠城中・知らない人を止めています/), "ホームに籠城中の札が出ない", 15_000);
  // 「この人は大丈夫」にした人はたたまない
  await goInApp(page, "/settings?section=safety");
  await page.getByRole("button", { name: "城門を開ける（解除）" }).click();
  await goInApp(page, `/thread/${root.id}`);
  await until(() => visible(page, "知らない人・スパムらしい返信 1 件をたたんでいます"), "解除しても戻らない", 15_000);
  return page;
});

test("安全：知らない人の DM はリクエストに分かれて未読に数えない。スパムらしい投稿・フォローしている人の通報した人はたたむ・出さない", async () => {
  const me = user("e2e-shield2-me");
  const friend = user("e2e-shield2-friend");
  const stranger = user("e2e-shield2-stranger");
  const spammer = user("e2e-shield2-spammer");
  const bad = user("e2e-shield2-bad");
  for (const u of [me, friend, stranger, spammer, bad]) await profile(u);
  await contacts(me, [friend]);
  await contacts(friend, [me]);
  await sendRaw(nip17.wrapEvent(stranger.sk, { publicKey: me.pk }, "知らない人からのお誘いです"));
  await sendRaw(nip17.wrapEvent(friend.sk, { publicKey: me.pk }, "友だちからの DM です"));
  // スパムらしい：ハッシュタグが多すぎる
  const many = Array.from({ length: 12 }, (_, i) => ["t", i === 0 ? "shieldtest" : `spam${i}`]);
  await publish(spammer, { kind: 1, created_at: now() - 30, content: "安いよ安いよ #shieldtest", tags: many });
  await publish(bad, { kind: 1, created_at: now() - 20, content: "通報された人の投稿 #shieldtest", tags: [["t", "shieldtest"]] });
  await publish(friend, { kind: 1984, created_at: now() - 10, content: "", tags: [["p", bad.pk, "spam"]] });
  const page = await open(me);
  await goInApp(page, "/dm");
  await until(() => visible(page, "友だちからの DM です"), "友だちの DM が出ない", 20_000);
  await until(() => visible(page, "リクエスト 1"), "知らない人の DM がリクエストに分かれない", 15_000);
  if (await visible(page, "知らない人からのお誘いです")) throw new Error("リクエストが一覧に出ている");
  await page.getByRole("tab", { name: /知らない人からのリクエスト 1 件/ }).click();
  await until(() => visible(page, "知らない人からのお誘いです"), "リクエストを開いても出ない");
  // スパムらしい投稿はたたむ。通報は「1 人から」にすると出さない
  await goInApp(page, "/settings?section=safety");
  await page.getByRole("radio", { name: "フォローしている人の通報：1 人から" }).click();
  await goInApp(page, "/tag/shieldtest");
  await until(() => visible(page, "ハッシュタグが 12 個"), "スパムらしい投稿がたたまれない", 15_000);
  // 通報は開いて数秒あとに読む。読み終わるのを待ってから確かめる
  await sleep(5000);
  if (await visible(page, "通報された人の投稿")) throw new Error("フォローしている人が通報した人の投稿を出している");
  return page;
});

test("のろしくんと口調：関西弁にすると知らせ・空の画面の文が変わり、空の画面にのろしくんが出て、オフにすると消える", async () => {
  const me = user("e2e-mascot-tone");
  const page = await open(me);
  await goInApp(page, "/drafts");
  await until(() => visible(page, "下書きはありません"), "下書きの空の画面が出ない", 15_000);
  if ((await page.getByLabel(/^のろしくん：/).filter({ visible: true }).count()) === 0) throw new Error("空の画面にのろしくんが出ない");
  await goInApp(page, "/settings?section=character");
  await page.getByRole("radio", { name: "アプリの口調：関西弁" }).click();
  await until(() => visible(page, "保存したで！"), "関西弁にしても、知らせの文が変わらない");
  // 空の画面の文も変わる。のろしくんのひとことも関西弁の中から
  await goInApp(page, "/drafts");
  await until(() => visible(page, "下書きはあらへんで"), "関西弁にしても、空の画面の文が変わらない", 15_000);
  // 表にない文はそのまま（ふつう）
  if (!(await visible(page, "投稿画面を閉じると、書きかけの文はここに残ります"))) throw new Error("表にない文まで変わった（または消えた）");
  // のろしくんをオフにすると、空の画面から消える
  await goInApp(page, "/settings?section=character");
  await page.getByRole("switch", { name: "のろしくんを出す" }).click();
  await goInApp(page, "/drafts");
  await until(() => visible(page, "下書きはあらへんで"), "空の画面が出ない", 15_000);
  if ((await page.getByLabel(/^のろしくん：/).filter({ visible: true }).count()) > 0) throw new Error("オフにしても、のろしくんが出る");
  // ふつうに戻すと、ふつうの文
  await goInApp(page, "/settings?section=character");
  await page.getByRole("radio", { name: "アプリの口調：ふつう" }).click();
  await until(() => visible(page, "保存しました"), "ふつうに戻しても、知らせの文が戻らない");
  return page;
});

test("エラーの画面：のろしくんが土下座して「すみません…」と出る", async () => {
  const me = user("e2e-mascot-error");
  const page = await open(me);
  // 画面を描くときに使う数の書き方（formatNumber の toLocaleString）を、わざと壊してからフォローの一覧を開く
  await page.evaluate(() => {
    window.__origToLocale = Number.prototype.toLocaleString;
    // eslint-disable-next-line no-extend-native -- わざと壊して、エラーの画面を出す
    Number.prototype.toLocaleString = function () {
      throw new Error("e2e：わざと起こしたエラー");
    };
  });
  await goInApp(page, `/follows/${me.pk}`);
  await until(() => visible(page, "アプリの中でエラーが起きました"), "エラーの画面にならない（壊し方が効いていない）", 15_000);
  // eslint-disable-next-line no-extend-native -- 壊したものを元に戻す
  await page.evaluate(() => (Number.prototype.toLocaleString = window.__origToLocale));
  if ((await page.getByLabel(/^のろしくん（土下座）：すみません…/).filter({ visible: true }).count()) === 0) throw new Error("エラーの画面で、のろしくんが土下座していない");
  if (!(await visible(page, "すみません…"))) throw new Error("「すみません…」が出ない");
  // わざと起こしたエラーなので、画面のエラーとして数えない
  page.errors = [];
  return page;
});

test("ルビ：｜親文字《よみ》・漢字《よみ》は文字の上に小さく出る", async () => {
  const me = user("e2e-tategaki-me");
  const friend = user("e2e-tategaki-friend");
  await profile(me);
  await profile(friend);
  await contacts(me, [friend]);
  const rubyNote = await note(friend, "今日は｜Nostr《のすたー》と漢字《かんじ》の話", 40);
  // 前の版で送られた縦書き・川柳の印のある投稿は、ふつうの横書きで出る（2026-11-16 に縦書きの表示をやめた）
  await publish(friend, { kind: 1, created_at: now() - 20, content: "ゆきやこんこ\nあられやこんこ\nねこはこたつで", tags: [["noroshi-verse", "5-7-5"]] });
  const page = await open(me);
  await page.goto(`${BASE}/thread/${rubyNote.id}`);
  await until(async () => (await page.locator("ruby rt", { hasText: "かんじ" }).count()) > 0, "漢字《かんじ》がルビにならない", 15_000);
  if ((await page.locator("ruby rt", { hasText: "のすたー" }).count()) === 0) throw new Error("｜Nostr《のすたー》がルビにならない");
  if (await visible(page, "《かんじ》")) throw new Error("《》の記号が残っている");
  await page.goto(BASE);
  await until(() => visible(page, /ゆきやこんこ/), "川柳の印のある投稿が出ない", 15_000);
  if ((await page.getByLabel(/^短冊：/).count()) > 0) throw new Error("川柳の印のある投稿が短冊で出た（縦書きの表示はやめた）");
  return page;
});

test("ラジオたいそうのカード：日本時間の朝（5〜10 時）に投稿した日にハンコが押され、朝の投稿がない人には出ない", async () => {
  const me = user("e2e-taiso-me");
  const early = user("e2e-taiso-早起き");
  const late = user("e2e-taiso-夜ふかし");
  await Promise.all([profile(me), profile(early), profile(late)]);
  const t = now();
  // 日本時間の 0 時（その日）から数えた時刻
  const jstMidnight = t - ((t + 9 * 3600) % 86400);
  const at = (daysAgo, h, m = 0) => jstMidnight - daysAgo * 86400 + h * 3600 + m * 60;
  const mornings = [at(0, 6, 30), at(1, 7), at(2, 9, 45)].filter((x) => x <= t - 5);
  for (const created_at of mornings) await publish(early, { kind: 1, created_at, content: "ラジオ体操いってきた" });
  // 朝でない投稿はハンコにならない
  await publish(early, { kind: 1, created_at: at(1, 15), content: "おやつの時間" });
  await publish(early, { kind: 1, created_at: at(2, 4, 50), content: "まだ暗い" });
  await publish(late, { kind: 1, created_at: at(1, 15), content: "昼に起きた" });
  // カードの期間（夏休みは 7/20〜8/31、ほかは今月）に入る朝の日の数
  const jst = (sec) => new Date(sec * 1000 + 9 * 3600_000);
  const today = jst(t);
  const [Y, M, D] = [today.getUTCFullYear(), today.getUTCMonth() + 1, today.getUTCDate()];
  const summer = (M === 7 && D >= 20) || M === 8;
  const inCard = (sec) => {
    const d = jst(sec);
    const [y, m, dd] = [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()];
    return y === Y && (summer ? (m === 7 && dd >= 20) || m === 8 : m === M);
  };
  const expected = new Set(mornings.filter(inCard).map((s) => jst(s).toISOString().slice(0, 10))).size;
  const page = await open(me);
  await page.goto(`${BASE}/user/${early.pk}`);
  if (expected > 0) {
    await page.getByLabel(new RegExp(`ラジオたいそうのカード：ハンコ ${expected} こ`)).waitFor({ timeout: 15_000 });
    if ((await page.getByLabel(/日：ハンコ$/).count()) !== expected) throw new Error("ハンコの数がカードの日の数と合わない");
  }
  await page.goto(`${BASE}/user/${late.pk}`);
  await until(() => visible(page, "昼に起きた"), "朝の投稿がない人のプロフィールが開かない", 15_000);
  await sleep(2500);
  if ((await page.getByLabel(/ラジオたいそうのカード/).count()) > 0) throw new Error("朝の投稿がない人にもラジオ体操のカードが出ている");
  return page;
});

test("ラジオたいそう皆勤賞：自分のカードに「あと何日」と参加の案内、公式が贈った人には皆勤賞の印（ほかの人の偽の贈りものは出さない）、公式アカウントは皆勤賞の人に Zap できる", async () => {
  const me = user("e2e-taiso-me");
  const friend = user("e2e-taiso-friend");
  const other = user("e2e-taiso-other");
  const impostor = user("e2e-taiso-impostor");
  for (const u of [me, friend, other, TAISO_OFFICIAL]) await profile(u);
  const coord = `30009:${TAISO_OFFICIAL.pk}:noroshi-radio-taiso-10`;
  // 朝（日本時間 5:30）の投稿。今日の 5:30 がまだ先なら昨日
  const jst = new Date(Date.now() + 9 * 3600_000);
  let morning = Date.UTC(jst.getUTCFullYear(), jst.getUTCMonth(), jst.getUTCDate(), 5 - 9, 30) / 1000;
  if (morning > now()) morning -= 86400;
  for (const u of [friend, other]) await publish(u, { kind: 1, created_at: morning, content: "おはよう、ラジオたいそう" });
  await publish(TAISO_OFFICIAL, { kind: 8, created_at: now() - 60, tags: [["a", coord], ["p", friend.pk]] });
  // 公式でない人が出した、同じバッジの贈りもの（偽物）
  await publish(impostor, { kind: 8, created_at: now() - 60, tags: [["a", coord], ["p", other.pk]] });

  const page = await open(me);
  await goInApp(page, `/user/${me.pk}`);
  await until(() => visible(page, /皆勤賞のバッジ/), "自分のカードに皆勤賞の案内が出ない", 15_000);
  await until(() => visible(page, "参加するには、Noroshi の公式アカウントをフォローします"), "公式をフォローしていないのに参加の案内が出ない");
  await goInApp(page, `/user/${friend.pk}`);
  await until(() => visible(page, "ラジオたいそう皆勤賞"), "公式が贈った人に皆勤賞の印が出ない", 15_000);
  await until(() => visible(page, /にもらいました/), "もらった日が出ない");
  await goInApp(page, `/user/${other.pk}`);
  // 日本時間の月はじめ（1 日の 5:30 より前）は、昨日の朝の投稿が今月のカードに入らず、カードが出ない
  const jstMonth = (sec) => new Date(sec * 1000 + 9 * 3600_000).getUTCMonth();
  if (jstMonth(morning) === jstMonth(now())) await until(() => visible(page, /皆勤賞のバッジ/), "ほかの人のカードが出ない", 15_000);
  else await until(() => visible(page, other.name), "ほかの人のプロフィールが開かない", 15_000);
  await sleep(1500);
  if (await visible(page, /にもらいました/)) throw new Error("公式でない人の偽の贈りもので皆勤賞の印を出した");

  // 公式アカウント：皆勤賞の人の一覧と Zap
  const official = await open(TAISO_OFFICIAL);
  await goInApp(official, `/user/${TAISO_OFFICIAL.pk}`);
  await until(() => visible(official, "皆勤賞の人（おめでとう Zap）"), "公式アカウントのカードに皆勤賞の人への入り口がない", 15_000);
  await goInApp(official, "/taiso-awards");
  await until(async () => (await official.getByLabel("おめでとうの Zap を送る").count()) === 1, "皆勤賞の人が 1 人並ばない", 15_000);
  return page;
});
