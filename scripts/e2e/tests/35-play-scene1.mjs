// scene1：タイムラインの景色（ブロック高の時刻表示・新ブロックの区切り線・価格で天気が変わる・時間帯で景色が変わる・半減期カウントダウン）
import path from "node:path";
import { contacts, goInApp, note, now, open, profile, publish, shotIf, sleep, test, turnOnPlay, until, user, visible } from "../harness.mjs";

// どれも初期オフ。mempool.space はまねる（オフのあいだは問い合わせないことも見る）

/** mempool.space のまね。state（height・blocks・price・dayAgo）を書き換えると、次の問い合わせから返事が変わる。返すのは、問い合わせた URL の並び */
async function sceneMempool(page, state) {
  const calls = [];
  const cors = { "access-control-allow-origin": "*" };
  await page.route("https://mempool.space/**", (route) => {
    const url = route.request().url();
    calls.push(url);
    const json = (body) => (body ? route.fulfill({ status: 200, contentType: "application/json", headers: cors, body: JSON.stringify(body) }) : route.fulfill({ status: 500, body: "x" }));
    if (url.endsWith("/api/blocks/tip/height")) return state.height ? route.fulfill({ status: 200, contentType: "text/plain", headers: cors, body: String(state.height) }) : route.fulfill({ status: 500, body: "x" });
    if (url.endsWith("/api/v1/blocks")) return json(state.blocks);
    if (url.endsWith("/api/v1/prices")) return json(state.price);
    if (url.includes("/api/v1/historical-price")) return json(state.dayAgo ? { prices: [state.dayAgo], exchangeRates: {} } : null);
    return route.fulfill({ status: 404, body: "x" });
  });
  return calls;
}
/** tip から下へ n 個のブロック（いちばん新しいものが t0 - first、その前は gap 秒ごと） */
const sceneBlocks = (tip, t0, n, first = 200, gap = 600) => Array.from({ length: n }, (_, i) => ({ height: tip - i, timestamp: t0 - first - i * gap }));
const sceneY = async (page, text) => (await page.getByText(text).filter({ visible: true }).first().boundingBox())?.y ?? -1;

test("景色：どれもオフ（初期値）なら mempool.space に問い合わせず、時刻・見出し・一覧は今までどおり", async () => {
  const me = user("e2e-scene-off-me");
  const friend = user("e2e-scene-off-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  await note(friend, "景色がオフのときの投稿", 300);
  // 前からある流れ星（初期オン）も切って、どこからも問い合わせない形にする
  const page = await open(me, { prefs: { blockMeteors: false } });
  const calls = await sceneMempool(page, { height: 976300, blocks: sceneBlocks(976300, now(), 12), price: { time: now(), USD: 103000, JPY: 15450000 }, dayAgo: { time: now() - 86400, USD: 100000, JPY: 15000000 } });
  await page.reload();
  await until(() => visible(page, "景色がオフのときの投稿"), "ホームに投稿が出ない", 20_000);
  await sleep(2500);
  // オフの画面を開いても読み込まない
  await goInApp(page, "/halving");
  await until(() => visible(page, "半減期カウントダウンはオフになっています"), "オフのとき、わけを出していない", 10_000);
  await sleep(1200);
  if (calls.length > 0) throw new Error(`景色の機能がどれもオフなのに、mempool.space に問い合わせた（${calls[0]}）`);
  await page.getByLabel("戻る").filter({ visible: true }).first().click();
  await until(() => visible(page, "景色がオフのときの投稿"), "ホームに戻れない", 10_000);
  for (const id of ["block-line", "halving-card"]) if ((await page.getByTestId(id).count()) > 0) throw new Error(`オフなのに、${id} が出ている`);
  if ((await page.locator('[data-testid^="scene-sky-"], [data-testid^="price-weather-"]').count()) > 0) throw new Error("オフなのに、見出しに空の色か天気が出ている");
  // 時刻は「5分」の形のまま
  if (!(await visible(page, /^\d+分$/))) throw new Error("オフなのに、時刻が「N分」の形で出ていない");
  if (await visible(page, /#976,/)) throw new Error("オフなのに、ブロック高が出ている");
  return page;
});

test("景色・ブロック高の時刻表示（初期オフ）：オンにすると、時刻の代わりに書かれたころのブロック高が出る。表の外は「約」、押すと日時、行ごとには問い合わせない", async () => {
  const me = user("e2e-scene-bt-me");
  const friend = user("e2e-scene-bt-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  const t0 = now();
  await publish(friend, { kind: 1, created_at: t0 - 500, content: "ブロックのあいだの投稿" });
  await publish(friend, { kind: 1, created_at: t0 - 3 * 86400, content: "三日前の投稿" });
  const page = await open(me, { width: 375, height: 700, prefs: { blockMeteors: false }, play: { blockTime: true } });
  // 976,300（t0 - 200）から下へ 12 個（10 分ごと）
  const calls = await sceneMempool(page, { height: 976300, blocks: sceneBlocks(976300, t0, 12) });
  await page.reload();
  await until(() => visible(page, "ブロックのあいだの投稿"), "ホームに投稿が出ない", 20_000);
  // t0 - 500 は、976,299（t0 - 800）と 976,300（t0 - 200）のあいだ → #976,299（「約」は付かない）
  await until(() => visible(page, "#976,299"), "時刻の代わりに、ブロック高が出ない", 15_000);
  if (await visible(page, "約 #976,299")) throw new Error("対応表でわかるブロック高に「約」が付いている");
  // 3 日前は表より前：いちばん古い対応（976,289・t0 - 6800）から、10 分に 1 ブロックで推しはかる（約）
  const old = 976289 + Math.floor((t0 - 3 * 86400 - (t0 - 6800)) / 600);
  await until(() => visible(page, `約 #${old.toLocaleString("en-US")}`), `表の外の投稿に、推しはかりのブロック高（約 #${old.toLocaleString("en-US")}）が出ない`, 10_000);
  await shotIf(page, "scene-blocktime");
  // 読み上げの名前には日時が入っている。押すと日時、もう一度押すとブロック高に戻る
  const stamp = page.getByRole("button", { name: /^\d{4}\.\d{2}\.\d{2} \d{2}:\d{2}（ブロック #976,299）$/ }).filter({ visible: true }).first();
  if ((await stamp.count()) === 0) throw new Error("時刻の読み上げの名前に、日時とブロック高が入っていない");
  const box = await stamp.boundingBox();
  if (!box || box.x + box.width > 375.5) throw new Error(`ブロック高の時刻が、小さな iPhone の幅からはみ出している（右端 ${box ? box.x + box.width : "?"}）`);
  await stamp.click();
  await until(async () => /^\d{4}\.\d{2}\.\d{2} \d{2}:\d{2}$/.test((await stamp.innerText()).trim()), "ブロック高を押しても、日時にならない");
  await stamp.click();
  await until(async () => (await stamp.innerText()).trim() === "#976,299", "もう一度押しても、ブロック高に戻らない");
  // 読むのはブロック高とブロックの一覧だけ（行ごとに問い合わせない・価格は読まない）
  if (!calls.some((u) => u.endsWith("/api/v1/blocks"))) throw new Error("ブロックの一覧を読んでいない");
  const extra = calls.find((u) => /mining\/blocks\/timestamp|prices|historical/.test(u));
  if (extra) throw new Error(`行ごとの問い合わせ・使っていない外部データを読んでいる（${extra}）`);
  if (calls.length > 6) throw new Error(`mempool.space への問い合わせが多すぎる（${calls.length} 回）`);
  // オフに戻すと、ふつうの時刻
  await turnOnPlay(page, {});
  await until(() => visible(page, "ブロックのあいだの投稿"), "オフに戻すと、投稿が出ない", 20_000);
  await until(() => visible(page, /^\d+分$/), "オフに戻しても、時刻が「N分」に戻らない", 10_000);
  if (await visible(page, "#976,299")) throw new Error("オフに戻しても、ブロック高が出ている");
  return page;
});

test("景色・新ブロックの区切り線（初期オフ）：ホームの一覧の、ブロックが見つかった時刻のところに区切りが出る。読んでいるあいだは位置をずらさず、先頭に戻ると新しいブロックの線が出る", async () => {
  const me = user("e2e-scene-bl-me");
  const friend = user("e2e-scene-bl-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  const t0 = now();
  // ブロック：976,300（t0 - 200）・976,299（t0 - 800）・…（10 分ごとに 10 個。いちばん古いのは 976,291・t0 - 5600）
  await publish(friend, { kind: 1, created_at: t0 - 100, content: "いちばん新しい投稿" });
  await publish(friend, { kind: 1, created_at: t0 - 500, content: "ひとつ前のブロックのころ" });
  await publish(friend, { kind: 1, created_at: t0 - 2100, content: "四つ前のブロックのころ" });
  for (let i = 0; i < 14; i++) await publish(friend, { kind: 1, created_at: t0 - 86400 - i * 60, content: `きのうの投稿 ${i + 1}\nつづき\nつづき` });
  const page = await open(me, { prefs: { blockMeteors: false }, play: { blockLines: true }, clock: true });
  const state = { height: 976300, blocks: sceneBlocks(976300, t0, 10) };
  const calls = await sceneMempool(page, state);
  await page.reload();
  await until(() => visible(page, "いちばん新しい投稿"), "ホームに投稿が出ない", 20_000);
  // 976,300 は「いちばん新しい投稿」と「ひとつ前」のあいだ。976,297〜976,299 は「ひとつ前」と「四つ前」のあいだ（1 本にまとめる）
  await until(() => visible(page, "⛏️ ブロック #976,300"), "新しいブロックの区切りが出ない", 15_000);
  await until(() => visible(page, "⛏️ ブロック #976,297〜#976,299"), "続いたブロックが 1 本の区切りにまとまっていない", 10_000);
  const ys = [];
  for (const text of ["いちばん新しい投稿", "⛏️ ブロック #976,300", "ひとつ前のブロックのころ", "⛏️ ブロック #976,297〜#976,299", "四つ前のブロックのころ"]) ys.push(await sceneY(page, text));
  if (ys.some((y, i) => y < 0 || (i > 0 && y <= ys[i - 1]))) throw new Error(`区切りの位置が、ブロックの時刻の順になっていない（${ys.map(Math.round)}）`);
  // きのうの投稿の上には、表のいちばん古いところまで（976,291〜976,296）。それより古いブロックは作らない
  await until(() => visible(page, "⛏️ ブロック #976,291〜#976,296"), "表でわかるいちばん古いブロックまでの区切りが出ない", 10_000);
  if ((await page.getByTestId("block-line").count()) !== 3) throw new Error(`区切りの数が違う（${await page.getByTestId("block-line").count()} 本）`);
  await shotIf(page, "scene-blocklines");
  if (calls.some((u) => /mining\/blocks\/timestamp|prices|historical/.test(u))) throw new Error("区切り線のために、使っていない外部データを読んでいる");

  // 少し下へ読み進めてから、新しいブロック（976,301）が見つかる：見えている行の上に線を足さない（読んでいる位置がずれない）
  await page.mouse.move(195, 500);
  await page.mouse.wheel(0, 160);
  await sleep(900);
  const before = await sceneY(page, "四つ前のブロックのころ");
  state.height = 976301;
  state.blocks = [{ height: 976301, timestamp: t0 + 20 }, ...state.blocks];
  const asked = calls.filter((u) => u.endsWith("/api/v1/blocks")).length;
  await page.clock.fastForward(61_000);
  await until(async () => calls.filter((u) => u.endsWith("/api/v1/blocks")).length > asked, "新しいブロックのあと、ブロックの一覧を読み直さない", 15_000);
  await sleep(1200);
  if ((await page.getByText("ブロック #976,301").count()) > 0) throw new Error("読んでいるあいだに、見えている行の上へ区切りを足した（読んでいる位置がずれる）");
  const after = await sceneY(page, "四つ前のブロックのころ");
  if (Math.abs(after - before) > 1.5) throw new Error(`読んでいるあいだに新しいブロックが見つかったら、読んでいる位置がずれた（${before} → ${after}）`);
  // 先頭に戻ると（次の決め直しで）、いちばん新しい投稿の上に線が出る。行の数は変わらない
  await page.mouse.wheel(0, -5000);
  await sleep(600);
  await page.clock.fastForward(61_000);
  await until(() => visible(page, "⛏️ ブロック #976,301"), "先頭に戻っても、新しいブロックの区切りが出ない", 15_000);
  const top = await sceneY(page, "⛏️ ブロック #976,301");
  const first = await sceneY(page, "いちばん新しい投稿");
  if (!(top >= 0 && top < first)) throw new Error(`新しいブロックの区切りが、いちばん新しい投稿の上にない（${top} / ${first}）`);
  if ((await page.getByText("いちばん新しい投稿").count()) !== 1) throw new Error("区切りを足したら、投稿の行が重なった");
  return page;
});

test("景色・価格で天気が変わる（初期オフ）：24 時間の変わり方で見出しの天気が変わり、押すと変わり方が出る。価格を読めなければ何も出さない", async () => {
  const me = user("e2e-scene-pw-me");
  await profile(me);
  const t0 = now();
  const page = await open(me, { width: 375, height: 700, prefs: { blockMeteors: false }, play: { priceWeather: true }, clock: true });
  // はじめは読めない（500）：落ちず、何も出さない
  const state = { price: null, dayAgo: null };
  const calls = await sceneMempool(page, state);
  await page.reload();
  await page.getByText("フォロー", { exact: true }).first().waitFor({ timeout: 20_000 });
  await until(async () => calls.some((u) => u.endsWith("/api/v1/prices")), "オンなのに、価格を読みに行かない", 10_000);
  await sleep(800);
  if ((await page.locator('[data-testid^="price-weather-"]').count()) > 0) throw new Error("価格を読めていないのに、天気を出している");
  // 読めるようになる（10 分ごとの読み直し）：+3.0% → 晴れ
  state.price = { time: t0, USD: 103000, JPY: 15450000 };
  state.dayAgo = { time: t0 - 86400, USD: 100000, JPY: 15000000 };
  await page.clock.fastForward(10 * 60_000 + 2000);
  const sunny = page.getByTestId("price-weather-sunny").filter({ visible: true }).first();
  await until(async () => (await sunny.count()) > 0, "+3% なのに「晴れ」が出ない", 15_000);
  if ((await sunny.getAttribute("aria-label")) !== "価格の天気：晴れ。押すと 24 時間の変わり方") throw new Error(`天気の読み上げの名前が違う（${await sunny.getAttribute("aria-label")}）`);
  // 見出しが、小さな iPhone の幅からはみ出さない（天気・リレー・さがすが並ぶ）
  const right = await page.evaluate(() => Math.max(...[...document.querySelectorAll('[role="button"], [role="link"]')].map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0 && r.top < 60).map((r) => r.right)));
  if (right > 375.5) throw new Error(`見出しのボタンが、幅からはみ出している（右端 ${right}）`);
  await shotIf(page, "scene-weather");
  await sunny.click();
  await until(() => visible(page, /晴れ：ビットコインの価格は、この 24 時間で \+3\.0%/), "天気を押しても、24 時間の変わり方が出ない", 8000);
  // 大きく下げる（-7%）→ 雷雨
  state.price = { time: t0 + 600, USD: 93000, JPY: 13950000 };
  await page.clock.fastForward(10 * 60_000 + 2000);
  await until(async () => (await page.getByTestId("price-weather-storm").filter({ visible: true }).count()) > 0, "-7% なのに「雷雨」にならない", 15_000);
  // 読むのは価格だけ（ブロック高は読まない）
  const extra = calls.find((u) => !/v1\/prices|v1\/historical-price/.test(u));
  if (extra) throw new Error(`天気のために、価格のほかを読んでいる（${extra}）`);
  // 売り買いをすすめる文を出さない
  if (await page.evaluate(() => /買い時|売り時|買いましょう|売りましょう/.test(document.body.innerText))) throw new Error("天気のところに、売り買いをすすめる文がある");
  return page;
});

test("景色・時間帯で景色が変わる（初期オフ）：見出しの地が、朝・昼・夕方・夜の空の色にうすく変わる（押せない・動き続けない・どこにも問い合わせない）", async () => {
  const me = user("e2e-scene-sky-me");
  await profile(me);
  const page = await open(me, { prefs: { blockMeteors: false }, play: { timeSky: true }, clock: true });
  const calls = await sceneMempool(page, {});
  const at = (h) => {
    const d = new Date();
    d.setHours(h, 0, 0, 0);
    return d;
  };
  await page.clock.setSystemTime(at(7));
  await page.reload();
  await page.getByText("フォロー", { exact: true }).first().waitFor({ timeout: 20_000 });
  await until(async () => (await page.getByTestId("scene-sky-morning").count()) > 0, "朝の 7 時に、朝の空の色が出ない", 15_000);
  const look = await page.evaluate(() => {
    const cs = getComputedStyle(document.querySelector('[data-testid="scene-sky-morning"]'));
    return { image: cs.backgroundImage, pointer: cs.pointerEvents, anim: cs.animationName, position: cs.position };
  });
  if (!/linear-gradient/.test(look.image)) throw new Error(`空の色がグラデーションになっていない（${look.image}）`);
  // うすく重ねるだけ（どの色も半分より透けている）
  const alphas = [...look.image.matchAll(/rgba\([^)]*,\s*([\d.]+)\)/g)].map((m) => Number(m[1]));
  if (alphas.length < 2 || alphas.some((a) => !(a > 0 && a <= 0.45))) throw new Error(`空の色が濃すぎる・透けていない（${look.image}）`);
  if (look.pointer !== "none" || look.position !== "absolute") throw new Error("空の色の層が、押せてしまう・場所を取っている");
  if (look.anim !== "none") throw new Error("空の色の層が、動き続けている");
  // 見出しは今までどおり読めて押せる
  if (!(await visible(page, "Noroshi"))) throw new Error("空の色を重ねたら、見出しのロゴが見えない");
  await shotIf(page, "scene-sky-morning");
  for (const [h, name] of [[12, "day"], [17, "evening"], [22, "night"]]) {
    await page.clock.setSystemTime(at(h));
    await page.clock.runFor(16_000);
    await until(async () => (await page.getByTestId(`scene-sky-${name}`).count()) > 0, `${h} 時に、空の色が ${name} にならない`, 10_000);
    await shotIf(page, `scene-sky-${name}`);
  }
  await page.getByRole("button", { name: /^リレー \d+ 個中/ }).filter({ visible: true }).first().click();
  await until(() => visible(page, /リレーの状態|つなぎ直す|リレー/), "空の色を重ねたら、見出しのボタンが押せない", 8000);
  await page.keyboard.press("Escape");
  if (calls.length > 0) throw new Error(`時間帯の景色だけなのに、mempool.space に問い合わせた（${calls[0]}）`);
  return page;
});

test("景色・半減期カウントダウン（初期オフ）：オンにするとメニューの遊び場と右の列に出て、残りのブロック数・目安の日数・進みぐあいが出る。新しいブロックで減る", async () => {
  const me = user("e2e-scene-hv-me");
  await profile(me);
  const page = await open(me, { prefs: { blockMeteors: false }, clock: true });
  const state = { height: 976300 };
  const calls = await sceneMempool(page, state);
  // 初期オフ：メニューに出ない
  await goInApp(page, "/me");
  await until(async () => (await page.getByLabel("機能をさがす").filter({ visible: true }).count()) > 0, "メニューが開かない", 15_000);
  if ((await page.getByRole("button", { name: /^半減期カウントダウン/ }).filter({ visible: true }).count()) > 0) throw new Error("オフなのに、メニューに半減期カウントダウンがある");
  if (calls.length > 0) throw new Error("オフなのに、mempool.space に問い合わせた");

  await turnOnPlay(page, { halving: true });
  await goInApp(page, "/me");
  const item = page.getByRole("button", { name: /^半減期カウントダウン/ }).filter({ visible: true }).first();
  await until(async () => (await item.count()) > 0, "オンにしても、メニューに半減期カウントダウンが出ない", 15_000);
  await item.click();
  // 976,300 → 次は 1,050,000。残り 73,700 ブロック（10 分に 1 ブロックで 511.8 日 → 512 日）
  await until(async () => (await page.getByTestId("halving-left").filter({ visible: true }).first().innerText().catch(() => "")) === "73,700 ブロック", "残りのブロック数が出ない", 20_000);
  if (!(await visible(page, /^目安：あと約 512 日（\d{4} 年 \d{1,2} 月ごろ）$/))) throw new Error("目安の日数が出ない");
  // いまの区間（840,000 から）の 136,300 / 210,000 = 64.9%
  if (!(await visible(page, "いまの区間の 64.9%（136,300 / 210,000 ブロック）"))) throw new Error("区間の進みぐあいの文が違う");
  const bar = page.getByTestId("halving-bar").filter({ visible: true }).first();
  if ((await bar.getAttribute("aria-valuenow")) !== "64") throw new Error(`進みぐあいの棒の値が違う（${await bar.getAttribute("aria-valuenow")}）`);
  const fill = await bar.evaluate((el) => el.firstElementChild.getBoundingClientRect().width / el.getBoundingClientRect().width);
  if (Math.abs(fill - 0.649) > 0.01) throw new Error(`進みぐあいの棒の長さが違う（${fill}）`);
  for (const text of ["#976,300", "#1,050,000", "3.125 BTC → 1.5625 BTC"]) if (!(await visible(page, text))) throw new Error(`「${text}」が出ない`);
  await shotIf(page, "scene-halving");
  // 新しいブロック（1 分ごとの読み直し）で、残りが減る
  state.height = 976301;
  await page.clock.fastForward(61_000);
  await until(async () => (await page.getByTestId("halving-left").filter({ visible: true }).first().innerText().catch(() => "")) === "73,699 ブロック", "新しいブロックで、残りが減らない", 15_000);
  // 読むのはブロック高だけ
  const extra = calls.find((u) => !u.endsWith("/api/blocks/tip/height"));
  if (extra) throw new Error(`半減期のために、ブロック高のほかを読んでいる（${extra}）`);

  // パソコンの広い画面：右の列にカード
  const wide = await open(me, { width: 1280, height: 800, prefs: { blockMeteors: false }, play: { halving: true } });
  await sceneMempool(wide, state);
  await wide.reload();
  await wide.getByText("フォロー", { exact: true }).first().waitFor({ timeout: 20_000 });
  const card = wide.getByTestId("halving-card").filter({ visible: true }).first();
  await until(async () => /73,699 ブロック/.test(await card.innerText().catch(() => "")), "右の列に、半減期カウントダウンのカードが出ない", 20_000);
  if (process.env.SHOT) await wide.screenshot({ path: path.join(process.env.SHOT, "scene-halving-wide.png") });
  await card.getByRole("link", { name: "半減期カウントダウン：くわしく" }).click();
  await until(() => visible(wide, "次の半減期のブロック高"), "右の列のカードから、くわしい画面が開かない", 10_000);
  if (wide.errors.length > 0) throw new Error(`広い画面でエラー：${wide.errors[0]}`);
  await wide.context().close();
  return page;
});
