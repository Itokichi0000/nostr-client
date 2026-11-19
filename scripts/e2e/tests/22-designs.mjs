// 投稿のデザインと色のテーマ（2026-11-02）
import path from "node:path";
import { BASE, contacts, goInApp, note, now, open, profile, publish, test, until, user, visible } from "../harness.mjs";

test("着せ替え：小さな iPhone の幅（375）でも、どのデザインでもスレッドのいちばん深い返信・ホームの投稿の「⋯」とスタンプがはみ出さない", async () => {
  const me = user("e2e-design-small");
  const friend = user("e2e-design-small-friend");
  const fans = [user("e2e-design-fan-1"), user("e2e-design-fan-2"), user("e2e-design-fan-3")];
  await profile(me);
  await profile(friend);
  await contacts(me, [friend]);
  const root = await note(friend, "デザインの小さな画面の確認", 120);
  let parent = root;
  for (let i = 1; i <= 4; i++) parent = await publish(i % 2 ? me : friend, { kind: 1, created_at: now() - 100 + i, content: `深い返信 ${i}`, tags: [["e", root.id, "", "root"], ["e", parent.id, "", "reply"], ["p", friend.pk]] });
  // いちばん深い返信に、いくつものスタンプと返信の数
  for (const [i, f] of fans.entries()) for (const c of ["🔥", "👏", "❤️", "😂"].slice(0, 2 + i)) await publish(f, { kind: 7, content: c, tags: [["e", parent.id], ["p", parent.pubkey]] });
  for (const [skin, line] of [["pop", "thick"], ["night", "normal"], ["soft", "normal"], ["colorful", "normal"], ["sticker", "thick"], ["classic", "normal"]]) {
    const page = await open(me, { width: 375, height: 667, prefs: { skin, skinLine: line } });
    await goInApp(page, `/thread/${root.id}`);
    await until(() => visible(page, "深い返信 4"), `「${skin}」：深い返信が出ない`, 15_000);
    await until(async () => (await page.getByLabel(/^🔥 3件/).count()) > 0, `「${skin}」：深い返信のスタンプが出ない`, 15_000);
    const right = await page.evaluate(() => {
      const els = [...document.querySelectorAll('[aria-label="その他の操作"], [aria-label^="🔥 "], [aria-label^="😂 "]')];
      return Math.max(...els.map((e) => e.getBoundingClientRect().right));
    });
    if (right > 375) throw new Error(`「${skin}」：スレッドの「⋯」かスタンプが画面の外にはみ出している（右端 ${Math.round(right)}）`);
    await goInApp(page, "/");
    await until(() => visible(page, "デザインの小さな画面の確認"), `「${skin}」：ホームに投稿が出ない`, 15_000);
    const home = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('[data-testid="post-frame-pop"]')];
      const more = [...document.querySelectorAll('[aria-label="その他の操作"]')];
      const tabs = [...document.querySelectorAll('[role="tablist"]')];
      return { cards: cards.length, right: Math.max(0, ...cards.map((e) => e.getBoundingClientRect().right), ...more.map((e) => e.getBoundingClientRect().right), ...tabs.map((e) => e.getBoundingClientRect().right)) };
    });
    if (skin !== "classic" && home.cards === 0) throw new Error(`「${skin}」：ホームの投稿がポップのカードにならない`);
    if (skin === "classic" && home.cards > 0) throw new Error("「いつもの」なのに、ポップのカードが出た");
    if (home.right > 375) throw new Error(`「${skin}」：ホームの投稿の枠か「⋯」・下のメニューが画面の外にはみ出している（右端 ${Math.round(home.right)}）`);
    if (process.env.E2E_SHOTS) await page.screenshot({ path: path.join(process.env.E2E_SHOTS, `skin-home-${skin}.png`) });
    if (page.errors.length > 0) throw new Error(`「${skin}」：画面でエラー：${page.errors[0]}`);
    await page.context().close();
  }
  return null;
});

test("着せ替え：明るさを夜にすると、ポップは夜のポップの色になる。メインの色を選べる。前の版の見た目の設定・知らない値は捨ててポップに", async () => {
  const me = user("e2e-palette-me");
  const o = user("e2e-palette-other");
  await profile(o);
  await contacts(me, [o]);
  await note(o, "色の確認の投稿", 30);
  const tokens = (pg) =>
    pg.evaluate(() => {
      const root = document.querySelector('[style*="--page"]');
      const css = root ? getComputedStyle(root) : null;
      return { page: css?.getPropertyValue("--page").trim(), accent: css?.getPropertyValue("--accent").trim() };
    });
  const page = await open(me, { prefs: { themeMode: "light" } });
  // 初めはポップの昼（クリーム色の地とピンク）
  await until(async () => (await tokens(page)).page === "255 245 214", "初めの色がポップの昼でない");
  if ((await tokens(page)).accent !== "255 61 139") throw new Error("ポップのメインの色（ピンク）にならない");
  await goInApp(page, "/look");
  // 夜にすると夜のポップ
  await page.getByRole("radio", { name: "明るさ：ダーク" }).click();
  await until(async () => (await tokens(page)).page === "23 17 42", "明るさをダークにしても、夜のポップにならない");
  await page.getByRole("radio", { name: "明るさ：ライト" }).click();
  await until(async () => (await tokens(page)).page === "255 245 214", "ライトに戻しても、ポップの昼に戻らない");
  // メインの色は、デザインの上から替えられる。デザインを選び直すと、デザインの色に戻る
  await page.getByRole("radio", { name: "メインの色：空" }).click();
  await until(async () => (await tokens(page)).accent === "47 140 240", "メインの色（空）が替わらない");
  await page.getByRole("radio", { name: "デザイン：やわらか" }).click();
  await until(async () => (await tokens(page)).page === "247 242 255", "やわらかの地にならない");
  if ((await page.getByRole("radio", { name: "メインの色：デザインの色" }).getAttribute("aria-checked")) !== "true") throw new Error("デザインを選び直しても、メインの色がデザインの色に戻らない");
  // 線の太さ・カードの色は、ポップの仲間のときだけ出る
  if ((await page.getByRole("radio", { name: "線の太さ：太い" }).count()) === 0) throw new Error("線の太さを選べない");
  await page.getByRole("radio", { name: "デザイン：いつもの" }).click();
  await until(async () => (await page.getByRole("radio", { name: "線の太さ：太い" }).count()) === 0, "「いつもの」なのに、線の太さが出ている");
  await until(async () => (await tokens(page)).page === "241 238 245", "「いつもの」の地にならない");
  await page.close();

  // 前の版の見た目の設定（色のテーマ・投稿の細かい選び方）と、知らない値は捨てる。前の初期値の炎のオレンジも、デザインの色に
  const broken = await open(user("e2e-palette-broken"), {
    prefs: { palette: "genesis", accent: "flame", themeMode: "purple", skin: "rainbow", skinLine: 3, skinCard: "x", postFrame: "window", postLayout: "hologram", actionStyle: 3, reactionStyle: null, repostStyle: "nope" },
  });
  const t2 = await tokens(broken);
  if (t2.page !== "255 245 214" || t2.accent !== "255 61 139") throw new Error(`前の版・知らない色の設定が、ポップに戻らない：${JSON.stringify(t2)}`);
  const saved = await broken.evaluate(() => JSON.parse(localStorage.getItem("sats-os-nostr.prefs") ?? "{}").state);
  for (const k of ["palette", "postFrame", "postLayout", "actionStyle", "reactionStyle", "repostStyle"]) if (saved[k] !== undefined) throw new Error(`前の版の見た目の設定（${k}）が保存に残っている`);
  if (saved.accent !== "theme") throw new Error(`前の初期値（炎）が、デザインの色に移らない：${saved.accent}`);
  await broken.close();
  // 自分で選んでいたメインの色はそのまま
  const custom = await open(user("e2e-palette-custom"), { prefs: { accent: "sky" } });
  await until(async () => (await tokens(custom)).accent === "47 140 240", "自分で選んでいたメインの色が変わった");
  return custom;
});

test("ホームのフィード：English のタブを足すと、英語の投稿だけが並ぶ（日本語・スペイン語は出さない）", async () => {
  const me = user("e2e-feed-en-me");
  const other = user("e2e-feed-en-other");
  await profile(other);
  await note(other, "This is my English feed check about the weather today and it is sunny", 30);
  await note(other, "これは英語のフィードに出てはいけない日本語の投稿です", 20);
  await note(other, "Hola amigos, esto es una prueba de la fila para el idioma", 10);
  const page = await open(me);
  if ((await page.getByRole("tab", { name: "English", exact: true }).count()) > 0) throw new Error("日本語の画面で、初めから English のタブが出ている");
  await page.getByLabel("フィードを足す・並べ替える").click();
  await page.getByLabel("English をホームに足す").click();
  await page.goto(BASE);
  await page.getByRole("tab", { name: "English", exact: true }).click();
  await until(() => visible(page, /^This is my English feed check/), "English のタブに英語の投稿が出ない", 15_000);
  if (await visible(page, "これは英語のフィードに出てはいけない日本語の投稿です")) throw new Error("English のタブに日本語の投稿が出ている");
  if (await visible(page, /^Hola amigos, esto es una prueba/)) throw new Error("English のタブにスペイン語の投稿が出ている");
  return page;
});

test("ホームのフィード：ハッシュタグを打ってタブに足すと、そのタグの投稿だけが並ぶ。空白の入ったタグは断る", async () => {
  const me = user("e2e-feed-tag-me");
  const other = user("e2e-feed-tag-other");
  await profile(other);
  await publish(other, { kind: 1, created_at: now() - 20, content: "タグのタブの確認 #E2eTagTab", tags: [["t", "e2etagtab"]] });
  await publish(other, { kind: 1, created_at: now() - 10, content: "ほかのタグの投稿 #e2eothertag", tags: [["t", "e2eothertag"]] });
  const page = await open(me);
  await page.getByLabel("フィードを足す・並べ替える").click();
  const field = page.getByLabel("足すハッシュタグ");
  await field.fill("bad tag");
  await page.getByLabel("ハッシュタグのタブを足す").click();
  await until(() => visible(page, "空白や記号は使えません"), "空白の入ったタグを断らない");
  await field.fill("#E2eTagTab");
  await page.getByLabel("ハッシュタグのタブを足す").click();
  await until(async () => (await page.getByLabel("#E2eTagTab をホームから外す").count()) > 0, "足したタグが「ホームに出している」に並ばない");
  // 同じタグ（大文字・小文字だけ違う）は足さない
  await field.fill("e2etagtab");
  await page.getByLabel("ハッシュタグのタブを足す").click();
  await until(() => visible(page, "#e2etagtab はもう足してあります"), "同じタグを 2 つ足せてしまう");
  await page.goto(BASE);
  await page.getByRole("tab", { name: "#E2eTagTab", exact: true }).click();
  await until(() => visible(page, /^タグのタブの確認/), "タグのタブに、そのタグの投稿が出ない", 15_000);
  if (await visible(page, /^ほかのタグの投稿/)) throw new Error("タグのタブに、ほかのタグの投稿が出ている");
  // 外すとタブも消える
  await page.getByLabel("フィードを足す・並べ替える").click();
  await page.getByLabel("#E2eTagTab をホームから外す").click();
  await page.goto(BASE);
  await until(async () => (await page.getByRole("tab", { name: "#E2eTagTab", exact: true }).count()) === 0, "外したタグのタブが残る");
  return page;
});

test("ホームのフィード：英語の画面では、はじめのタブが Following・Highlights・English・Plaza になる（日本語の代わりに English）", async () => {
  const me = user("e2e-feed-en-ui");
  const page = await open(me, { locale: "en-US" });
  for (const name of ["Following", "Highlights", "English", "Plaza"])
    await until(async () => (await page.getByRole("tab", { name, exact: true }).count()) > 0, `英語の画面に「${name}」のタブがない`, 15_000);
  if ((await page.getByRole("tab", { name: "日本語", exact: true }).count()) > 0) throw new Error("英語の画面のはじめのタブに「日本語」が出ている");
  // 足す画面も同じ並び（English を外せる・言葉のタブはその言葉の名前で並ぶ）
  await page.getByLabel("Add or reorder feeds").click();
  await until(async () => (await page.getByLabel("Remove English from Home").count()) > 0, "足す画面に English が並ばない");
  if ((await page.getByLabel("Add 中文 to Home").count()) === 0) throw new Error("足す画面に「中文」がない");
  return page;
});
