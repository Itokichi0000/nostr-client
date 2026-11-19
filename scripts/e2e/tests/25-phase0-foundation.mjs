// フェーズ 0（基盤）：遊び機能のフラグ・演出レイヤー・外部データ・端末内の統計（docs/roadmap.md）
import path from "node:path";
import { finalizeEvent } from "nostr-tools";
import { fakeBolt11 } from "../../fake-bolt11.mjs";
import { goInApp, note, now, open, profile, publish, query, sleep, test, until, user, visible } from "../harness.mjs";

/** 画面に出ている演出の粒の数 */
const fxParticles = (page) => page.getByTestId("fx-particle").count();
const playSwitch = (page, name) => page.getByRole("switch", { name, exact: true }).filter({ visible: true }).first();
const isOn = async (loc) => (await loc.getAttribute("aria-checked")) === "true";

test("遊び機能：設定の一覧から開け、演出をためすと粒が出て終わると消える。演出オフでは出さず（音は鳴る）、選んだ値は開き直しても残る", async () => {
  const me = user("e2e-play-me");
  await profile(me);
  const page = await open(me, { width: 375, height: 667 });
  await goInApp(page, "/settings");
  const row = page.getByRole("button", { name: "遊び機能の設定", exact: true }).filter({ visible: true }).first();
  await until(async () => (await row.count()) > 0, "設定の一覧に「遊び機能」がない", 15_000);
  await row.click();
  await until(() => playSwitch(page, "演出を出す").isVisible(), "遊び機能の画面が開かない", 15_000);
  // はじめ：演出を出す・前からある演出（Zap の花火・流れ星）はオン
  for (const name of ["演出を出す", "Zap で空に花火", "新しいブロックで流れ星"]) if (!(await isOn(playSwitch(page, name)))) throw new Error(`「${name}」がはじめからオンでない`);
  if ((await page.getByTestId("play-group-fx").count()) === 0) throw new Error("演出のまとまりのカードがない");

  // 演出をためす：粒が出る（上限まで）・記録に残る・音も鳴らす・終わると層ごと消える
  await page.evaluate(() => {
    window.__noroshiFx = [];
    window.__noroshiSound = [];
  });
  await page.getByRole("button", { name: "演出をためす：紙吹雪", exact: true }).click();
  await until(async () => (await fxParticles(page)) > 0, "紙吹雪の粒が出ない");
  const count = await fxParticles(page);
  if (count > 36) throw new Error(`粒が多すぎる（${count}）`);
  // 粒は押せない層の上（下のボタンを押すじゃまをしない）
  const blocked = await page.evaluate(() => getComputedStyle(document.querySelector('[data-testid="fx-layer"]')).pointerEvents);
  if (blocked !== "none") throw new Error(`演出の層が押せてしまう（pointer-events: ${blocked}）`);
  if (process.env.E2E_SHOTS) await page.screenshot({ path: path.join(process.env.E2E_SHOTS, "play-confetti.png") });
  const log1 = await page.evaluate(() => ({ fx: window.__noroshiFx, sound: window.__noroshiSound }));
  if (log1.fx.join() !== "confetti") throw new Error(`出した演出の記録が違う（${log1.fx}）`);
  if (!log1.sound.includes("pop")) throw new Error(`紙吹雪の音を鳴らしていない（${log1.sound}）`);
  await until(async () => (await page.getByTestId("fx-layer").count()) === 0, "演出が終わっても、層が残っている", 8000);

  // ほかの演出も、落ちずに出て消える
  for (const name of ["煙", "火", "絵文字の雨", "コイン"]) {
    await page.getByRole("button", { name: `演出をためす：${name}`, exact: true }).click();
    await until(async () => (await fxParticles(page)) > 0, `「${name}」の粒が出ない`);
  }
  // 同時に動かすのは 2 つまで（残りは順番待ち）
  const live = await fxParticles(page);
  if (live > 72) throw new Error(`同時に出ている粒が多すぎる（${live}）`);
  await until(async () => (await page.getByTestId("fx-layer").count()) === 0, "続けて出した演出が終わらない", 20_000);

  // 流れ星をオフにする：前からある設定（音と演出）と同じ値
  await playSwitch(page, "新しいブロックで流れ星").click();
  await until(async () => !(await isOn(playSwitch(page, "新しいブロックで流れ星"))), "流れ星のスイッチがオフにならない");
  const meteors = await page.evaluate(() => JSON.parse(localStorage.getItem("sats-os-nostr.prefs")).state.blockMeteors);
  if (meteors !== false) throw new Error("遊び機能の流れ星のスイッチが、前からある設定に届いていない");

  // 演出オフ：粒は出さない（音は「効果音」の設定に従って鳴る）。演出の行は押せなくなる
  await playSwitch(page, "演出を出す").click();
  await until(async () => !(await isOn(playSwitch(page, "演出を出す"))), "「演出を出す」がオフにならない");
  if ((await playSwitch(page, "Zap で空に花火").getAttribute("aria-disabled")) !== "true") throw new Error("演出オフなのに、演出の行が押せる");
  await page.evaluate(() => {
    window.__noroshiFx = [];
    window.__noroshiSound = [];
  });
  await page.getByRole("button", { name: "演出をためす：コイン", exact: true }).click();
  await sleep(500);
  if ((await fxParticles(page)) > 0) throw new Error("演出オフなのに、粒が出た");
  const log2 = await page.evaluate(() => ({ fx: window.__noroshiFx, sound: window.__noroshiSound }));
  if (log2.fx.length > 0) throw new Error("演出オフなのに、演出を出したことになっている");
  if (!log2.sound.includes("coin")) throw new Error("演出オフのとき、音まで止めている（音は効果音の設定に従う）");

  // 開き直しても残る。設定の一覧の行に「演出オフ」と出る
  await page.reload();
  await until(() => playSwitch(page, "演出を出す").isVisible(), "開き直すと、遊び機能の画面が出ない", 20_000);
  await goInApp(page, "/settings");
  await until(async () => /演出オフ/.test(await page.getByRole("button", { name: "遊び機能の設定", exact: true }).filter({ visible: true }).first().innerText().catch(() => "")), "開き直すと、演出オフが残っていない", 15_000);
  await goInApp(page, "/settings?section=play");
  await until(() => playSwitch(page, "演出を出す").isVisible(), "遊び機能の画面が開かない", 15_000);
  if (await isOn(playSwitch(page, "演出を出す"))) throw new Error("開き直すと「演出を出す」がオンに戻っている");
  if (await isOn(playSwitch(page, "新しいブロックで流れ星"))) throw new Error("開き直すと流れ星がオンに戻っている");
  // 小さな iPhone の幅からはみ出さない
  const over = await page.evaluate(() => [...document.querySelectorAll('[role="switch"], [role="button"]')].map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0 && r.right > 375.5).length);
  if (over > 0) throw new Error(`遊び機能の画面に、幅からはみ出すものがある（${over} 個）`);
  return page;
});

test("遊び機能：端末の「視差効果を減らす」がオンなら、演出の粒を出さない", async () => {
  const me = user("e2e-play-reduced");
  await profile(me);
  const page = await open(me, { reducedMotion: "reduce" });
  await goInApp(page, "/settings?section=play");
  await until(() => playSwitch(page, "演出を出す").isVisible(), "遊び機能の画面が開かない", 15_000);
  for (const name of ["紙吹雪", "煙"]) {
    await page.getByRole("button", { name: `演出をためす：${name}`, exact: true }).click();
    await sleep(400);
    if ((await fxParticles(page)) > 0) throw new Error(`視差効果を減らすがオンなのに、「${name}」の粒が出た`);
  }
  // 頼まれた演出は、すぐ終わったことにする（あとで設定を戻したときに、古い演出が動き出さない）
  if ((await page.getByTestId("fx-layer").count()) > 0) throw new Error("視差効果を減らすがオンなのに、演出の層がある");
  return page;
});

test("遊び機能：保存してあった値が壊れていても・知らない機能があっても、落ちずに初期値で開く", async () => {
  const me = user("e2e-play-broken");
  await profile(me);
  const ctxPrefs = { skin: "pop" };
  const page = await open(me, { prefs: ctxPrefs });
  await page.evaluate(() => localStorage.setItem("noroshi.play.v1", JSON.stringify({ state: { on: { goneFeature: true, zapFireworks: "x" }, fxOff: "yes", modes: { follow: 3, "": "bbs", ok: "bbs" } }, version: 1 })));
  await page.reload();
  await page.getByText("フォロー", { exact: true }).first().waitFor({ timeout: 15_000 });
  // 知らない表示モード（bbs）を覚えていても、ホームはタイムラインのまま（モードの札は出ない）
  if ((await page.getByRole("radiogroup", { name: "表示モード" }).count()) > 0) throw new Error("選べるモードが 1 つなのに、モードの札が出ている");
  await goInApp(page, "/settings?section=play");
  await until(() => playSwitch(page, "演出を出す").isVisible(), "遊び機能の画面が開かない", 15_000);
  if (!(await isOn(playSwitch(page, "演出を出す")))) throw new Error("壊れた値（fxOff が文字）で、演出オフになった");
  if (!(await isOn(playSwitch(page, "Zap で空に花火")))) throw new Error("壊れた値で、Zap の花火がオフになった");
  return page;
});

test("外部データ：流れ星がオフなら mempool.space に問い合わせず、オンならブロック高を読んで、新しいブロックで流れ星を順番待ちに入れる（取れなくても落ちない）", async () => {
  const me = user("e2e-chain-me");
  await profile(me);
  // オフ：どこにも問い合わせない
  const off = await open(me, { prefs: { blockMeteors: false } });
  const offCalls = [];
  await off.route("https://mempool.space/**", (route) => (offCalls.push(route.request().url()), route.abort()));
  await off.reload();
  await off.getByText("フォロー", { exact: true }).first().waitFor({ timeout: 15_000 });
  await sleep(2500);
  if (offCalls.length > 0) throw new Error(`流れ星がオフなのに、mempool.space に問い合わせた（${offCalls[0]}）`);
  await off.context().close();

  // オン：はじめは取れない（500）→ 落ちない。次に 976,300 → 976,301 で流れ星
  const page = await open(me, { width: 1280, height: 800, clock: true });
  let height = null;
  const calls = [];
  await page.route("https://mempool.space/**", (route) => {
    calls.push(route.request().url());
    if (!route.request().url().endsWith("/api/blocks/tip/height") || height === null) return route.fulfill({ status: 500, body: "x" });
    return route.fulfill({ status: 200, contentType: "text/plain", headers: { "access-control-allow-origin": "*" }, body: String(height) });
  });
  await page.reload();
  await page.getByText("フォロー", { exact: true }).first().waitFor({ timeout: 15_000 });
  await until(async () => calls.some((u) => u.endsWith("/api/blocks/tip/height")), "流れ星がオンなのに、ブロック高を読みに行かない", 10_000);
  // 使っていないもの（価格・ブロックの一覧）は読まない
  if (calls.some((u) => /prices|v1\/blocks|historical/.test(u))) throw new Error(`使っていない外部データまで読んでいる（${calls.find((u) => /prices|v1\/blocks|historical/.test(u))}）`);
  height = 976300;
  await page.clock.fastForward(61_000);
  // 広い画面の右の列に、ブロック高が出る
  await until(() => visible(page, "976,300"), "読んだブロック高が、右の列に出ない", 10_000);
  // 最初に読んだ高さでは流さない
  const before = await page.evaluate(() => document.body.innerText.includes("ブロック 976,300"));
  if (before) throw new Error("最初に読んだ高さで、流れ星を流した");
  height = 976301;
  await page.clock.fastForward(61_000);
  await until(() => visible(page, "976,301"), "新しいブロック高が出ない", 10_000);
  return page;
});

test("端末内の統計：自分の投稿と、開いているあいだに届いた反応を数える。昔の通知は数えず、同じものは 2 回数えず、開き直しても残り、消せる", async () => {
  const me = user("e2e-stats-me");
  const fan = user("e2e-stats-fan");
  await profile(me);
  await profile(fan);
  // 開く前からある投稿と、それへの昔のいいね（記録を始める前のもの。数えない）
  const old = await note(me, "きのうの投稿", 7200);
  await publish(fan, { kind: 7, content: "+", created_at: now() - 3600, tags: [["e", old.id], ["p", me.pk]] });
  const page = await open(me);
  const STAT_IDS = { "今日の投稿": "posts", "今日もらった反応": "reactions", "今日もらった Zap": "zaps", "連続投稿": "streak" };
  const stat = async (label) => (await page.getByTestId(`play-stat-${STAT_IDS[label]}`).filter({ visible: true }).first().innerText()).replace(label, "").trim();
  await sleep(2000);
  await goInApp(page, "/settings?section=play");
  await until(() => page.getByTestId("play-local-stats").isVisible(), "遊び機能に「この端末の記録」がない", 15_000);
  if ((await stat("今日の投稿")) !== "0" || (await stat("今日もらった反応")) !== "0") throw new Error(`はじめから数が入っている（投稿 ${await stat("今日の投稿")}・反応 ${await stat("今日もらった反応")}）`);

  // 投稿する → 今日の投稿 1・連続 1 日
  await goInApp(page, "/");
  await page.getByLabel("投稿する（のろしを上げる）").filter({ visible: true }).first().click();
  await page.getByLabel("投稿の本文").fill("統計に数える投稿");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "統計に数える投稿"), "投稿がリレーに届かない", 15_000);
  const mine = (await query({ kinds: [1], authors: [me.pk] })).find((e) => e.content === "統計に数える投稿");
  // いいね・返信・Zap が届く
  await publish(fan, { kind: 7, content: "🔥", tags: [["e", mine.id], ["p", me.pk]] });
  await publish(fan, { kind: 1, content: "いいですね", tags: [["e", mine.id, "", "root"], ["p", me.pk]] });
  const request = finalizeEvent({ kind: 9734, created_at: now(), content: "", tags: [["p", me.pk], ["e", mine.id], ["amount", "21000"]] }, fan.sk);
  await publish(fan, { kind: 9735, tags: [["p", me.pk], ["e", mine.id], ["bolt11", fakeBolt11(21)], ["description", JSON.stringify(request)]] });
  await goInApp(page, "/settings?section=play");
  await until(async () => (await stat("今日の投稿")) === "1", `投稿を数えていない（${await stat("今日の投稿").catch(() => "?")}）`, 10_000);
  await until(async () => (await stat("今日もらった反応")) === "2", "いいねと返信を数えていない（2 になるはず）", 15_000);
  await until(async () => (await stat("今日もらった Zap")) === "21 sats", "もらった Zap を数えていない", 15_000);
  if ((await stat("連続投稿")) !== "1 日") throw new Error(`連続投稿が 1 日でない（${await stat("連続投稿")}）`);

  // 開き直す：通知がもう一度届いても、2 回数えない。数は残る
  await sleep(1600);
  await goInApp(page, "/");
  await page.reload();
  await page.getByText("フォロー", { exact: true }).first().waitFor({ timeout: 15_000 });
  await sleep(2500);
  await goInApp(page, "/settings?section=play");
  await until(() => page.getByTestId("play-local-stats").isVisible(), "開き直すと「この端末の記録」が出ない", 15_000);
  await until(async () => (await stat("今日の投稿")) === "1", "開き直すと、投稿の数が消えた");
  await sleep(1500);
  if ((await stat("今日もらった反応")) !== "2") throw new Error(`開き直すと、反応の数が変わった（${await stat("今日もらった反応")}。同じ通知を 2 回数えたか、消えた）`);
  if ((await stat("今日もらった Zap")) !== "21 sats") throw new Error(`開き直すと、Zap の数が変わった（${await stat("今日もらった Zap")}）`);

  // 記録を消す（確かめが出る）
  await page.getByRole("button", { name: "記録を消す", exact: true }).click();
  await until(async () => (await stat("今日の投稿")) === "0", "記録を消しても、数が残っている");
  if (!page.dialogs.some((d) => d.includes("この端末の記録を消しますか"))) throw new Error("記録を消す前に、確かめが出ていない");
  if (await page.evaluate((pk) => localStorage.getItem(`noroshi.stats.${pk}`), me.pk)) throw new Error("記録を消しても、端末に残っている");
  return page;
});
