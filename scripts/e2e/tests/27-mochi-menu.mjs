// もちもち・メニュー（2026-11-01）
import path from "node:path";
import { BASE, ROOT, blobAuthIds, contacts, fakeBunker, goInApp, log, note, now, open, openFresh, profile, publish, query, setBlossomDelay, sleep, test, until, user, visible } from "../harness.mjs";

// 画面の見回り（確認ではない）：TOUR=フォルダ で、スマホの幅で主な画面を撮って残す。見た目を直すときに使う

test("メニュー：まとまりごとの一覧カード（名前とひとことの説明）。さがす欄で絞り込め、いちばん下の札から安全の設定が開く", async () => {
  const me = user("e2e-menu-me");
  await profile(me);
  const page = await open(me);
  await goInApp(page, "/me");
  await until(async () => (await page.getByRole("button", { name: "ブックマーク", exact: true }).filter({ visible: true }).count()) > 0, "メニューの一覧が出ない", 15_000);
  for (const label of ["設定", "コミュニティ", "グループ", "チャンネル", "バッジ", "使い方", "安全（スパム対策）", "ホームの並び", "アカウントの切り替え"])
    if ((await page.getByRole("button", { name: label, exact: true }).filter({ visible: true }).count()) === 0) throw new Error(`メニューに「${label}」がない`);
  for (const label of ["おみくじ", "御朱印帳", "大喜利"]) if ((await page.getByRole("button", { name: label, exact: true }).count()) > 0) throw new Error(`外した「${label}」がメニューに残っている`);
  for (const text of ["みんなで話すチャットの部屋", "テーマごとの掲示板", "だれでも読めて書ける、公開のおしゃべり"]) if (!(await visible(page, text))) throw new Error(`メニューの一覧に「${text}」の説明がない`);
  // さがす：打った言葉に合うものだけ
  await page.getByLabel("機能をさがす").fill("チャット");
  await until(async () => (await page.getByRole("button", { name: "グループ", exact: true }).filter({ visible: true }).count()) > 0, "さがしても、合う機能が残らない");
  if ((await page.getByRole("button", { name: "バッジ", exact: true }).filter({ visible: true }).count()) > 0) throw new Error("さがしても、合わない機能が残っている");
  await page.getByLabel("機能をさがす").fill("ぜったいにない言葉");
  await until(() => visible(page, /に合う機能はありません/), "合う機能がないときのひとことが出ない");
  await page.getByLabel("機能をさがす").fill("");
  await page.getByRole("button", { name: "安全（スパム対策）", exact: true }).click();
  await until(() => visible(page, /籠城/), "いちばん下の札から安全の設定が開かない");
  return page;
});

test("動き：あとから届いた新しい投稿はふわっと浮かび上がって入り、開いたときの投稿は先頭の数件だけ動かす。プロフィールのアイコンはぽんっと出て、メニューのまとまりは順に出る", async () => {
  const me = user("e2e-enter-me");
  const o = user("e2e-enter-other");
  await profile(o);
  await contacts(me, [o]);
  for (let i = 0; i < 6; i++) await note(o, `はじめからある投稿 ${i}`, 60 + i * 60);
  const page = await open(me);
  await until(() => visible(page, "はじめからある投稿 5"), "投稿が出ない", 15_000);
  // 文のまわりの、CSS のアニメーションが付いた入れもの（Enter.web.tsx）
  const animated = (text) =>
    page.evaluate((t) => {
      const node = [...document.querySelectorAll("div")].find((d) => d.childElementCount === 0 && d.textContent === t) ?? [...document.querySelectorAll("*")].find((d) => d.textContent === t && d.childElementCount === 0);
      let el = node;
      while (el && el !== document.body) {
        if (getComputedStyle(el).animationName && getComputedStyle(el).animationName !== "none") return true;
        el = el.parentElement;
      }
      return false;
    }, text);
  // 初回の読み込みでは、先頭の数件（ENTRANCE.initialRows = 4）だけがふわっと出る。それより下の投稿は動かさない
  if (!(await animated("はじめからある投稿 0"))) throw new Error("初回の読み込みで、先頭の投稿がふわっと出ない");
  if (await animated("はじめからある投稿 5")) throw new Error("開いたときから出ている投稿が、先頭の数件より下まで動いている");
  // 開いて 4 秒たってから届いた新しい投稿は、ふわっと入る
  await sleep(4500);
  await note(o, "あとから届いた新しい投稿", 0);
  await until(() => visible(page, "あとから届いた新しい投稿"), "新しい投稿が出ない", 15_000);
  if (!(await animated("あとから届いた新しい投稿"))) throw new Error("新しく届いた投稿が、ふわっと入らない");
  // プロフィール：アイコンがぽんっと出る（アニメーションの付いた入れもの）
  await goInApp(page, `/user/${o.pk}`);
  await until(() => visible(page, o.name), "プロフィールが出ない", 15_000);
  const popped = await page.evaluate(() => [...document.querySelectorAll("*")].some((el) => /pop|scale\(0\.6/.test(getComputedStyle(el).animationName + "") || (getComputedStyle(el).animationName !== "none" && getComputedStyle(el).animationDuration === "0.48s")));
  if (!popped) throw new Error("プロフィールのアイコンが、ぽんっと出ない");
  // メニュー：まとまりのカードが上から順に出る（遅れの違うアニメーションがいくつもある）
  await goInApp(page, "/me");
  await until(async () => (await page.getByRole("button", { name: "ブックマーク", exact: true }).filter({ visible: true }).count()) > 0, "メニューが出ない", 15_000);
  const delays = await page.evaluate(() => new Set([...document.querySelectorAll("*")].filter((el) => getComputedStyle(el).animationName !== "none").map((el) => getComputedStyle(el).animationDelay)).size);
  if (delays < 3) throw new Error(`メニューのまとまりが順に出ていない（遅れの種類 ${delays}）`);
  return page;
});

test("動き：スレッドは開いたときに見えていた投稿を動かさず、あとから届いた返信だけを下からふわっと浮かべる。閲覧注意は押して開いたときだけ中身がふわっと出る", async () => {
  const me = user("e2e-thread-enter-me");
  const o = user("e2e-thread-enter-other");
  await profile(o);
  await contacts(me, [o]);
  const root = await publish(o, { kind: 1, created_at: now() - 400, content: "スレッドのはじまり" });
  await publish(o, { kind: 1, created_at: now() - 380, content: "はじめからある返信", tags: [["e", root.id, "", "root"], ["p", o.pk]] });
  await publish(o, { kind: 1, created_at: now() - 300, content: "閲覧注意のふわっとした中身", tags: [["content-warning", "ネタバレ"]] });
  // 開いたときに先頭の数件はふわっと出るので、閲覧注意の投稿はそれより下に置く
  for (let i = 0; i < 4; i++) await note(o, `うえの投稿 ${i}`, 30 + i * 10);
  const page = await open(me);
  // 見えている（画面の外・隠れた画面のものは数えない）文の、まわりの入れものに CSS のアニメーションが付いているか（Enter.web.tsx）
  const animated = (text) =>
    page.evaluate((t) => {
      const nodes = [...document.querySelectorAll("*")].filter((d) => d.childElementCount === 0 && d.textContent === t && d.getClientRects().length > 0);
      return nodes.some((node) => {
        for (let el = node; el && el !== document.body; el = el.parentElement) {
          const name = getComputedStyle(el).animationName;
          if (name && name !== "none") return true;
        }
        return false;
      });
    }, text);
  await until(() => visible(page, "スレッドのはじまり"), "投稿が出ない", 15_000);
  // 閲覧注意：押して開いたときだけ、中身がふわっと出る
  await page.getByLabel(/^閲覧注意：ネタバレ。タップで表示/).filter({ visible: true }).first().click();
  await until(() => visible(page, "閲覧注意のふわっとした中身"), "閲覧注意を開けない");
  if (!(await animated("閲覧注意のふわっとした中身"))) throw new Error("閲覧注意を開いても、中身がふわっと出ない");
  // スレッド：一覧から開いた投稿（もう見えていたもの）は動かさない
  await page.getByText("スレッドのはじまり", { exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await page.getByLabel("この投稿に返信する").filter({ visible: true }).count()) > 0, "スレッドが開かない", 10_000);
  if (await animated("スレッドのはじまり")) throw new Error("一覧から開いたスレッドの投稿まで動いている");
  // あとから届いた返信は、下から浮かび上がる
  await until(() => visible(page, "はじめからある返信"), "返信が出ない", 15_000);
  await until(() => animated("はじめからある返信"), "あとから届いた返信が、ふわっと入らない", 3000);
  await sleep(1800);
  await publish(o, { kind: 1, created_at: now(), content: "見ているあいだに届いた返信", tags: [["e", root.id, "", "root"], ["p", o.pk]] });
  await until(() => visible(page, "見ているあいだに届いた返信"), "見ているあいだの返信が出ない", 15_000);
  await until(() => animated("見ているあいだに届いた返信"), "見ているあいだに届いた返信が、ふわっと入らない", 3000);
  if (await animated("スレッドのはじまり")) throw new Error("返信が届いたら、開いた投稿まで動いた");
  return page;
});

test("投稿の速さ：押すとすぐ投稿の画面が閉じ、自分の投稿がホームのいちばん上に出る（送信の取り消しのあいだも）", async () => {
  const me = user("e2e-postspeed-me");
  const friend = user("e2e-postspeed-friend");
  await profile(me);
  await profile(friend);
  for (let i = 0; i < 5; i++) await note(friend, `友だちの投稿 ${i}`, 60 + i * 60);
  await contacts(me, [friend]);
  const page = await open(me, { prefs: { undoSend: true } });
  await until(() => visible(page, "友だちの投稿 0"), "ホームに投稿が出ない", 15_000);
  await page.getByLabel("投稿する（のろしを上げる）").filter({ visible: true }).first().click();
  await page.getByLabel("投稿の本文").fill("速さを計る自分の投稿");
  const pressed = Date.now();
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(async () => (await page.getByLabel("投稿の本文").count()) === 0, "押しても投稿の画面が閉じない", 10_000);
  const closed = Date.now() - pressed;
  await until(() => visible(page, "速さを計る自分の投稿"), "自分の投稿がホームに出ない", 15_000);
  const shown = Date.now() - pressed;
  if (process.env.E2E_TRACE) log(`      画面が閉じる ${closed}ms・ホームに出る ${shown}ms`);
  if (closed > 1500) throw new Error(`押してから投稿の画面が閉じるまでが長い（${closed}ms）`);
  // 送信の取り消しのあいだも、自分の投稿はすぐホームに出る（リレーに上げるのは待ってから）
  if (shown > 2500) throw new Error(`自分の投稿がホームに出るまでが長い（${shown}ms）`);
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "速さを計る自分の投稿"), "リレーに届かない", 15_000);
  // 取り消すと、先に出しておいた投稿はホームから消え、リレーにも上がらない
  await page.getByLabel("投稿する（のろしを上げる）").filter({ visible: true }).first().click();
  await page.getByLabel("投稿の本文").fill("取り消す自分の投稿");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(() => visible(page, "取り消す自分の投稿"), "取り消す前の投稿がホームに出ない", 5000);
  await page.getByRole("button", { name: "取り消す" }).click();
  await until(async () => !(await visible(page, "取り消す自分の投稿")), "取り消した投稿がホームに残っている", 5000);
  // 待っているあいだにアプリが裏に回ったら（画面を消す・ほかのアプリへ）、待たずにすぐ上げる
  await page.getByLabel("投稿する（のろしを上げる）").filter({ visible: true }).first().click();
  await page.getByLabel("投稿の本文").fill("裏に回してもすぐ上がる投稿");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(() => visible(page, "裏に回してもすぐ上がる投稿"), "投稿がホームに出ない", 5000);
  const hidden = Date.now();
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "裏に回してもすぐ上がる投稿"), "裏に回しても上がらない", 4000);
  if (Date.now() - hidden > 3000) throw new Error("裏に回してから上がるまでが長い");
  await sleep(6000);
  if ((await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "取り消す自分の投稿")) throw new Error("取り消した投稿が上がった");
  return page;
});

test("投稿の速さ（リモート署名）：署名アプリの返事が遅くても、押したらすぐ投稿の画面が閉じ、返事が来たら上がる", async () => {
  const me = user("e2e-fast-bunker");
  const bunker = fakeBunker(me);
  await bunker.reconnect();
  const page = await openFresh();
  await page.getByText("リモート署名", { exact: true }).click();
  await page.getByLabel("bunker 接続文字列").fill(bunker.uri());
  await page.getByRole("button", { name: "接続", exact: true }).click();
  await until(() => visible(page, "フォロー"), "bunker:// でログインできない", 20_000);
  // 署名アプリが返事をするまで 3 秒かかる（Clave は通知で起きて署名する）
  bunker.delay.set("sign_event", 3000);
  await page.getByLabel("投稿する（のろしを上げる）").filter({ visible: true }).first().click();
  await page.getByLabel("投稿の本文").fill("署名アプリが遅くても待たない投稿");
  const pressed = Date.now();
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(async () => (await page.getByLabel("投稿の本文").count()) === 0, "押しても投稿の画面が閉じない", 10_000);
  const closed = Date.now() - pressed;
  if (closed > 1500) throw new Error(`署名アプリの返事を待って、投稿の画面が閉じない（${closed}ms）`);
  // 送っているあいだは知らせを出し、取り消せる
  await until(() => page.getByRole("button", { name: "取り消す" }).isVisible(), "送っているあいだの「取り消す」が出ない", 3000);
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "署名アプリが遅くても待たない投稿"), "署名アプリの返事のあとに上がらない", 20_000);
  // 署名を待つあいだも、取り消しの時間に数える（押してから 5 秒と、署名の 3 秒を足して待たない）
  const up = Date.now() - pressed;
  if (process.env.E2E_TRACE) log(`      画面が閉じる ${closed}ms・リレーに上がる ${up}ms`);
  if (up > 7500) throw new Error(`署名を待ったあとに、さらに 5 秒待って上げている（${up}ms）`);
  bunker.close();
  return page;
});

test("写真：置いている途中でも投稿でき、置き終わったら写真つきで上がる。何枚か選ぶと、置くための署名は 1 回にまとめる", async () => {
  const me = user("e2e-fast-photo");
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("置いている途中の写真");
  // 写真の置き場所の返事が遅い（大きな写真・遅い回線のまね）
  setBlossomDelay(3000);
  const before = blobAuthIds.length;
  try {
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByLabel("画像・動画を添付").click()]);
    await chooser.setFiles([path.join(ROOT, "assets/icon/icon-512.png"), path.join(ROOT, "scripts/e2e/fixtures/gps.jpg")]);
    await until(async () => (await page.getByLabel("添付 2 に説明を付ける").count()) > 0, "選んだ 2 枚が並ばない");
    if ((await page.getByLabel(/^添付 1（置いています）/).count()) === 0) throw new Error("確かめる前に置き終わってしまった（遅らせ方が足りない）");
    const pressed = Date.now();
    await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
    await until(async () => (await page.locator("textarea").count()) === 0, "置いている途中だと、押しても投稿の画面が閉じない", 10_000);
    const closed = Date.now() - pressed;
    if (closed > 1500) throw new Error(`写真が置き終わるまで、投稿の画面が閉じない（${closed}ms）`);
    let ev;
    await until(
      async () => {
        ev = (await query({ kinds: [1], authors: [me.pk] })).find((e) => e.content.startsWith("置いている途中の写真"));
        return !!ev;
      },
      "置き終わったあとに、写真つきの投稿が上がらない",
      20_000,
    );
    const imetas = ev.tags.filter((t) => t[0] === "imeta");
    if (imetas.length !== 2) throw new Error(`写真が 2 枚とも付いていない（${imetas.length} 枚）`);
    for (const im of imetas) {
      const url = im.find((v) => v.startsWith("url "))?.slice(4);
      if (!url || !ev.content.includes(url)) throw new Error("本文の最後に写真の URL がない");
    }
  } finally {
    setBlossomDelay(0);
  }
  const ids = blobAuthIds.slice(before);
  if (ids.length !== 2) throw new Error(`置いた写真の数が違う（${ids.length}）`);
  if (ids[0] !== ids[1]) throw new Error("2 枚の写真に別々の認可を使った（署名を 2 回頼んでいる）");
  // 置いているあいだに押したので、下書きは上がったら消える
  await page.goto(`${BASE}/drafts`);
  await sleep(800);
  if (await visible(page, "置いている途中の写真")) throw new Error("上がった投稿が下書きに残っている");
  return page;
});

test("写真：まとめた認可（x タグがいくつも）を受け取らないサーバーには、その写真だけの認可で置き直す", async () => {
  const me = user("e2e-onex-photo");
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom-onex` } });
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("古いサーバーに置く写真");
  const before = blobAuthIds.length;
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByLabel("画像・動画を添付").click()]);
  await chooser.setFiles([path.join(ROOT, "assets/icon/icon-512.png"), path.join(ROOT, "scripts/e2e/fixtures/gps.jpg")]);
  await until(async () => (await page.getByLabel("添付 2 に説明を付ける").count()) > 0, "選んだ 2 枚が並ばない");
  await until(async () => (await page.getByLabel(/（置いています）|（置けませんでした）/).count()) === 0, "写真を置き終わらない（まとめた認可を断られたまま）", 15_000);
  const ids = blobAuthIds.slice(before);
  if (ids.length !== 2 || ids[0] === ids[1]) throw new Error("断られたあと、写真ごとの認可で置き直していない");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content.startsWith("古いサーバーに置く写真") && e.tags.filter((t) => t[0] === "imeta").length === 2), "写真つきの投稿が上がらない", 15_000);
  return page;
});
