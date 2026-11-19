// 集める・育てる・続ける（collect7）：実績バッジ・育つ焚き火・gm ストリーク・今日のお題・絵文字図鑑・年間まとめ・
import fs from "node:fs";
import { BASE, contacts, goInApp, note, now, open, profile, publish, query, sleep, test, turnOnPlay, until, user, visible } from "../harness.mjs";

//    フォローおみくじ・はじめましてボタン・穴に叫ぶ・下書き供養・相性チェック

/** 端末内の統計（lib/localStats.ts）を置いて読み込み直す。days は [何日前, { posts, reactions… }] の並び */
async function collectSeedStats(page, me, days) {
  await page.evaluate(
    ([pk, days]) => {
      const pad = (n) => String(n).padStart(2, "0");
      const key = (back) => {
        const d = new Date(Date.now() - back * 86400_000);
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
      };
      const empty = { posts: 0, reactions: 0, replies: 0, zapsIn: 0, satsIn: 0, zapsOut: 0, satsOut: 0 };
      const out = {};
      for (const [back, v] of days) out[key(back)] = { ...empty, ...v };
      const t = Math.floor(Date.now() / 1000);
      localStorage.setItem(`noroshi.stats.${pk}`, JSON.stringify({ v: 1, since: t - 40 * 86400, until: t - 60, days: out, seen: [] }));
    },
    [me.pk, days],
  );
  await page.goto(BASE);
  await page.getByText("フォロー", { exact: true }).first().waitFor({ timeout: 15_000 });
}

/** 投稿画面から 1 つ上げて、リレーに届くまで待つ */
async function collectPost(page, me, text) {
  await page.goto(`${BASE}/compose`);
  // 演出の記録は、読み込み直したあとに置く（page.goto で消える）
  await page.evaluate(() => (window.__noroshiFx = []));
  await page.getByLabel("投稿の本文").fill(text);
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === text), "投稿がリレーに届かない", 20_000);
}

test("実績バッジ（初期オン）：はじめて投稿すると「はじめてののろし」を解いて知らせ、紙吹雪。実績の画面に解いた・まだが出る。リレーには出さない。オフなら画面は中身を出さない", async () => {
  const me = user("e2e-ach-me");
  await profile(me);
  const page = await open(me);
  await collectPost(page, me, "はじめての投稿です");
  await until(() => visible(page, "実績を解きました：はじめてののろし"), "投稿しても、実績を解いた知らせが出ない", 15_000);
  if (!(await page.evaluate(() => window.__noroshiFx.includes("confetti")))) throw new Error("実績を解いても、紙吹雪を出していない");
  await goInApp(page, "/achievements");
  await page.getByTestId("achievements-count").waitFor({ timeout: 10_000 });
  await until(async () => (await page.getByTestId("achievements-count").innerText()) === "1 / 15 解いた", "実績の数が 1 / 15 になっていない");
  if ((await page.getByLabel("はじめてののろし：解いた").count()) === 0) throw new Error("はじめてののろしが解いたになっていない");
  if ((await page.getByLabel("のろし 10 本：まだ（1 / 10）").count()) === 0) throw new Error("まだの実績に進みぐあいが出ていない");
  // 解いた記録は端末にだけある（アカウントごと）
  const saved = await page.evaluate((pk) => localStorage.getItem(`noroshi.play.ach.${pk}`), me.pk);
  if (!saved || !JSON.parse(saved).post1) throw new Error("解いた実績を端末に覚えていない");
  if ((await query({ kinds: [8, 30009, 30008, 10008], authors: [me.pk] })).length > 0) throw new Error("実績をリレーに出している");
  await turnOnPlay(page, { achievements: false });
  await goInApp(page, "/achievements");
  await until(() => visible(page, "「実績バッジ」はオフになっています"), "オフなのに、実績の画面が出る");
  return page;
});

test("育つ焚き火（初期オン）：この 7 日の記録で大きさが変わり（新しい日ほど重い）、自分のプロフィールにだけ出る。記録がなければ「消えかけ」", async () => {
  const me = user("e2e-fire-me");
  const friend = user("e2e-fire-friend");
  await Promise.all([profile(me), profile(friend)]);
  const page = await open(me);
  await page.goto(`${BASE}/user/${me.pk}`);
  await page.getByTestId("growing-fire-0").waitFor({ timeout: 15_000 });
  // 今日 5 投稿・10 リアクション = 25 点 → めらめら（3）
  await collectSeedStats(page, me, [[0, { posts: 5, reactions: 10 }]]);
  await page.goto(`${BASE}/user/${me.pk}`);
  await page.getByTestId("growing-fire-3").waitFor({ timeout: 15_000 });
  if (!(await visible(page, "めらめら"))) throw new Error("段の名前が出ない");
  // 同じ数でも 6 日前なら小さい（25 × 1/7 ≒ 3.6 → くすぶり）
  await collectSeedStats(page, me, [[6, { posts: 5, reactions: 10 }]]);
  await page.goto(`${BASE}/user/${me.pk}`);
  await page.getByTestId("growing-fire-1").waitFor({ timeout: 15_000 });
  // ほかの人のプロフィールには出さない
  await page.goto(`${BASE}/user/${friend.pk}`);
  await until(() => visible(page, "フォロワー"), "相手のプロフィールが出ない", 15_000);
  await sleep(800);
  if ((await page.locator('[data-testid^="growing-fire-"]').count()) > 0) throw new Error("ほかの人のプロフィールに焚き火が出ている");
  return page;
});

test("gm ストリーク（初期オン）：6 日続けたあと今日投稿すると 7 日の節目を祝い、マイページのカードが 7 日連続になる。同じひと続きでは 2 回祝わない", async () => {
  const me = user("e2e-gm-me");
  await profile(me);
  const page = await open(me, { play: { achievements: false } });
  await collectSeedStats(page, me, [1, 2, 3, 4, 5, 6].map((b) => [b, { posts: 1 }]));
  await page.goto(`${BASE}/user/${me.pk}`);
  await page.getByTestId("gm-streak-card").waitFor({ timeout: 15_000 });
  if ((await page.getByLabel("連続投稿 6 日").count()) === 0) throw new Error("きのうまでの 6 日が出ない");
  if (!(await visible(page, "今日はまだ投稿していません。今日のうちに投稿すると続きます"))) throw new Error("今日まだ投稿していないことを知らせない");
  await collectPost(page, me, "七日目の gm");
  await until(() => visible(page, "7 日連続でのろしを上げました！"), "7 日目に投稿しても、節目を祝わない", 15_000);
  if (!(await page.evaluate(() => window.__noroshiFx.includes("confetti")))) throw new Error("節目で紙吹雪を出していない");
  // 端末内の統計は 1.2 秒ためてから保存する（lib/localStats.ts）。保存される前に読み込み直さない
  await sleep(1800);
  await page.goto(`${BASE}/user/${me.pk}`);
  await until(async () => (await page.getByLabel("連続投稿 7 日").count()) > 0, "カードが 7 日連続にならない", 15_000);
  await collectPost(page, me, "七日目の二つ目");
  await sleep(2500);
  if (await page.evaluate(() => window.__noroshiFx.includes("confetti"))) throw new Error("同じ節目を 2 回祝った");
  return page;
});

test("今日のお題（初期オフ）：オンにすると日付で決まるお題が出て、読み込み直しても同じ。「このお題で書く」でお題の入った投稿画面（押しただけでは送らない）", async () => {
  const me = user("e2e-topic-me");
  await profile(me);
  const page = await open(me);
  await page.goto(`${BASE}/daily-topic`);
  await until(() => visible(page, "「今日のお題」はオフになっています"), "オフなのに、お題の画面が出る");
  await turnOnPlay(page, { dailyTopic: true });
  await page.goto(`${BASE}/daily-topic`);
  await page.getByTestId("daily-topic").waitFor({ timeout: 15_000 });
  const topic = (await page.getByTestId("daily-topic").innerText()).trim();
  if (!topic) throw new Error("お題が出ない");
  await page.reload();
  await page.getByTestId("daily-topic").waitFor({ timeout: 15_000 });
  if ((await page.getByTestId("daily-topic").innerText()).trim() !== topic) throw new Error("読み込み直すと、お題が変わった");
  await page.getByRole("button", { name: "このお題で書く" }).click();
  await until(async () => (await page.getByLabel("投稿の本文").inputValue().catch(() => "")).startsWith(`今日のお題：${topic}`), "投稿画面にお題が入っていない", 10_000);
  if (!(await page.getByLabel("投稿の本文").inputValue()).includes("#今日のお題")) throw new Error("お題のタグが入っていない");
  await sleep(800);
  if ((await query({ kinds: [1], authors: [me.pk] })).length > 0) throw new Error("お題で書くを押しただけで、投稿を送った");
  return page;
});

test("絵文字図鑑（初期オン）：タイムラインで見かけたカスタム絵文字（NIP-30）を端末に集め、同じ画像は 1 つ・おかしな名前は集めない。押すと自分のスタンプに足せる。オフなら集めない", async () => {
  const me = user("e2e-dex-me");
  const friend = user("e2e-dex-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  const img = `${BASE}/e2e/icon-192.png`;
  await publish(friend, { kind: 1, created_at: now() - 120, content: "絵文字つき :dexa: :dexb:", tags: [["emoji", "dexa", img], ["emoji", "dexb", `${BASE}/e2e/icon-512.png`], ["emoji", "bad name", `${BASE}/e2e/x.png`]] });
  await publish(friend, { kind: 1, created_at: now() - 60, content: "同じ絵文字 :dexa2:", tags: [["emoji", "dexa2", img]] });
  const page = await open(me);
  await until(() => visible(page, "同じ絵文字"), "フォローの人の投稿が出ない", 20_000);
  await sleep(2500);
  await goInApp(page, "/emoji-dex");
  await until(async () => (await page.getByTestId("emoji-dex-count").innerText().catch(() => "")) === "2 個 集めました", "図鑑に 2 個集まっていない", 15_000);
  const saved = JSON.parse((await page.evaluate(() => localStorage.getItem("noroshi.play.emojiDex.v1"))) ?? "[]");
  if (saved.length !== 2 || saved.some((e) => e.code === "bad name")) throw new Error(`集めたものがおかしい：${JSON.stringify(saved)}`);
  await page.getByRole("button", { name: ":dexb: を自分のスタンプに足す" }).click();
  await until(async () => (await query({ kinds: [10030], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "emoji" && t[1] === "dexb")), "図鑑から自分のスタンプに足せない", 15_000);
  await turnOnPlay(page, { emojiDex: false });
  await page.evaluate(() => localStorage.removeItem("noroshi.play.emojiDex.v1"));
  await page.goto(BASE);
  await until(() => visible(page, "同じ絵文字"), "フォローの人の投稿が出ない", 20_000);
  await sleep(2500);
  if (await page.evaluate(() => localStorage.getItem("noroshi.play.emojiDex.v1"))) throw new Error("オフなのに、絵文字を集めた");
  return page;
});

test("年間まとめ（初期オン）：今年の投稿の数をリレーから数えて 1 枚のカードにし（去年の投稿は数えない）、PNG で保存できる", async () => {
  const me = user("e2e-year-me");
  await profile(me);
  const t0 = now();
  const year = new Date().getFullYear();
  for (const back of [0, 1, 3]) await publish(me, { kind: 1, created_at: t0 - back * 3600 - 60, content: `今年の投稿 ${back}` });
  await publish(me, { kind: 1, created_at: Math.floor(new Date(year - 1, 5, 1).getTime() / 1000), content: "去年の投稿" });
  const page = await open(me);
  await goInApp(page, "/year-review");
  await until(async () => (await page.getByLabel(`${year} 年の投稿は 3 件`).count()) > 0, "今年の投稿の数が 3 件のカードにならない", 25_000);
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "画像を保存" }).click()]);
  if (download.suggestedFilename() !== `noroshi-${year}.png`) throw new Error(`ファイルの名前がおかしい（${download.suggestedFilename()}）`);
  const bytes = await fs.promises.readFile(await download.path());
  if (bytes.subarray(1, 4).toString() !== "PNG") throw new Error("保存した画像が PNG でない");
  return page;
});

test("フォローおみくじ（初期オフ）：フォローの人が 2 人以上フォローしている人から、今日の 1 人を出す。押すとプロフィール", async () => {
  const me = user("e2e-omk-me");
  const a = user("e2e-omk-a");
  const b = user("e2e-omk-b");
  const c = user("e2e-omk-pick");
  const lone = user("e2e-omk-lone");
  await Promise.all([profile(me), profile(a), profile(b), profile(c), profile(lone)]);
  await contacts(me, [a, b]);
  await contacts(a, [c, lone]);
  await contacts(b, [c]);
  const page = await open(me, { play: { followOmikuji: true } });
  await goInApp(page, "/follow-omikuji");
  const pick = page.getByTestId("follow-omikuji-pick");
  await until(async () => /e2e-omk-pick/.test(await pick.innerText().catch(() => "")), "今日の 1 人に、フォローの人が 2 人フォローしている人が出ない", 20_000);
  if (!/フォローしている 2 人がフォローしています/.test(await pick.innerText())) throw new Error("選ばれたわけが出ない");
  await pick.getByRole("button", { name: /e2e-omk-pick のプロフィール/ }).click();
  await until(() => visible(page, "フォロワー"), "押してもプロフィールが開かない", 10_000);
  return page;
});

test("はじめましてボタン（初期オン）：自己紹介のタグの付いた投稿にだけ札が出て、選んだあいさつを返信で送る。送ったあとはあいさつ済み", async () => {
  const me = user("e2e-hello-me");
  const newbie = user("e2e-hello-newbie");
  await Promise.all([profile(me), profile(newbie)]);
  await contacts(me, [newbie]);
  const intro = await publish(newbie, { kind: 1, created_at: now() - 60, content: "はじめまして！今日から Nostr #自己紹介", tags: [["t", "自己紹介"]] });
  await note(newbie, "ふつうの投稿", 30);
  const page = await open(me);
  await until(() => visible(page, "ふつうの投稿"), "投稿が出ない", 20_000);
  const btn = page.getByTestId("hello-button").filter({ visible: true });
  await until(async () => (await btn.count()) === 1, "自己紹介の投稿だけに、はじめましての札が出ていない", 10_000);
  await btn.first().click();
  await page.getByText("ようこそ Nostr へ！", { exact: true }).filter({ visible: true }).first().click();
  let reply;
  await until(async () => !!(reply = (await query({ kinds: [1], authors: [me.pk] })).find((e) => e.tags.some((t) => t[0] === "e" && t[1] === intro.id))), "あいさつの返信がリレーに届かない", 20_000);
  if (reply.content !== "ようこそ Nostr へ！") throw new Error(`あいさつの文が違う：${reply.content}`);
  if (!reply.tags.some((t) => t[0] === "p" && t[1] === newbie.pk)) throw new Error("あいさつの返信に相手の p タグがない");
  await until(async () => (await page.getByLabel("あいさつ済み").filter({ visible: true }).count()) > 0, "送ったあと、札があいさつ済みにならない", 10_000);
  return page;
});

test("穴に叫ぶ（初期オン）：叫ぶと文が穴に吸い込まれて消え、どこにも送らず、端末にも残さない", async () => {
  const me = user("e2e-shout-me");
  await profile(me);
  const page = await open(me);
  await goInApp(page, "/shout");
  await page.getByLabel("叫ぶこと").fill("だれにも言えないひみつ e2e-shout");
  await page.getByRole("button", { name: "叫ぶ" }).click();
  await until(async () => (await page.getByLabel("叫ぶこと").inputValue()) === "", "叫んでも入力欄が空にならない", 5000);
  await until(() => visible(page, "1 回 叫びました（何も残っていません）"), "吸い込まれたあとの知らせが出ない", 8000);
  if ((await page.getByTestId("shout-flying").count()) > 0) throw new Error("吸い込まれた文が残っている");
  await sleep(1000);
  if ((await query({ authors: [me.pk] })).some((e) => e.content.includes("だれにも言えないひみつ"))) throw new Error("叫んだ文をリレーに送った");
  const stored = await page.evaluate(() => Object.keys(localStorage).map((k) => localStorage.getItem(k) ?? "").join("\n"));
  if (stored.includes("だれにも言えないひみつ")) throw new Error("叫んだ文を端末に残した");
  return page;
});

test("下書き供養（初期オン）：下書きの一覧の炎のボタンで、確かめてから炎の演出で消す。「元に戻す」で戻せる。オフならボタンは出ない", async () => {
  const me = user("e2e-funeral-me");
  const page = await open(me);
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("供養する下書き");
  await sleep(700);
  await page.getByLabel("戻る").first().click();
  await page.goto(`${BASE}/drafts`);
  await until(() => visible(page, "供養する下書き"), "下書きの一覧に出ない");
  await page.evaluate(() => (window.__noroshiFx = []));
  page.dialogs.length = 0;
  await page.getByRole("button", { name: "この下書きを供養する" }).click();
  await until(async () => !(await visible(page, "供養する下書き")), "供養しても下書きが消えない", 8000);
  if (!page.dialogs.some((m) => m.includes("この下書きを供養しますか？"))) throw new Error("供養する前に確かめていない");
  if (!(await page.evaluate(() => window.__noroshiFx.includes("fire")))) throw new Error("供養しても炎の演出を出していない");
  await page.getByText("元に戻す", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "供養する下書き"), "「元に戻す」で下書きが戻らない");
  await turnOnPlay(page, { draftFuneral: false });
  await page.goto(`${BASE}/drafts`);
  await until(() => visible(page, "供養する下書き"), "下書きの一覧に出ない");
  if ((await page.getByRole("button", { name: "この下書きを供養する" }).count()) > 0) throw new Error("オフなのに供養のボタンがある");
  return page;
});

test("相性チェック（初期オフ）：人のプロフィールの「そのほか」から開き、共通のフォロー・タグ・やりとりで相性（%）を出す。何も送らない", async () => {
  const me = user("e2e-compat-me");
  const friend = user("e2e-compat-friend");
  const x = user("e2e-compat-x");
  const y = user("e2e-compat-y");
  await Promise.all([profile(me), profile(friend), profile(x), profile(y)]);
  await contacts(me, [friend, x, y]);
  await contacts(friend, [me, x, y]);
  await publish(me, { kind: 1, created_at: now() - 300, content: "焚き火の話 #nostr #campfire", tags: [["t", "nostr"], ["t", "campfire"]] });
  await publish(friend, { kind: 1, created_at: now() - 200, content: "わたしも焚き火 #nostr #campfire", tags: [["t", "nostr"], ["t", "campfire"], ["p", me.pk]] });
  const page = await open(me);
  await page.goto(`${BASE}/user/${friend.pk}`);
  await until(() => visible(page, "フォロワー"), "プロフィールが開かない", 15_000);
  await page.getByLabel(/^そのほかの操作（/).filter({ visible: true }).first().click();
  await page.getByText("そのほか…", { exact: true }).filter({ visible: true }).first().click();
  await sleep(400);
  if (await visible(page, "相性チェック")) throw new Error("オフなのに相性チェックが出ている");
  await turnOnPlay(page, { compat: true });
  await page.goto(`${BASE}/user/${friend.pk}`);
  await until(() => visible(page, "フォロワー"), "プロフィールが開かない", 15_000);
  const before = (await query({ authors: [me.pk] })).length;
  await page.getByLabel(/^そのほかの操作（/).filter({ visible: true }).first().click();
  await page.getByText("そのほか…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("相性チェック", { exact: true }).filter({ visible: true }).first().click();
  const score = page.getByTestId("compat-score");
  await until(async () => /^\d+%$/.test((await score.innerText().catch(() => "")).trim()), "相性の % が出ない", 20_000);
  // 共通のフォロー 2 人（x・y）2/5×40=16・共通のタグ 2/5×30=12・やりとり 1/10×30=3 → 31%
  if ((await score.innerText()).trim() !== "31%") throw new Error(`相性の数がおかしい（${await score.innerText()}）`);
  if (!(await visible(page, "共通のフォロー（2 人）")) || !(await visible(page, "共通のタグ（2 個）"))) throw new Error("共通のフォロー・タグが出ない");
  await sleep(800);
  if ((await query({ authors: [me.pk] })).length !== before) throw new Error("相性チェックで何かを送った");
  return page;
});
