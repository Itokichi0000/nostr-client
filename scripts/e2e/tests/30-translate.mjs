// 投稿の翻訳（本文の下の「翻訳する」・自動で訳す）
import { BASE, contacts, open, profile, publish, sleep, stubTranslator, test, until, user, visible } from "../harness.mjs";

test("翻訳：日本語の画面では、英語の投稿の本文の下に「翻訳する」が出て、押すとその場で訳す・原文を表示に戻せる", async () => {
  const me = user("e2e-tr-me");
  const friend = user("e2e-tr-friend");
  await profile(friend);
  await contacts(me, [friend]);
  const english = await publish(friend, { kind: 1, content: "Good morning, friends. The sunrise over the hills was beautiful today.", tags: [] });
  const japanese = await publish(friend, { kind: 1, content: "おはようございます。今日は丘の上の朝日がきれいでした。", tags: [] });
  const page = await open(me);
  await stubTranslator(page, true);
  await page.goto(`${BASE}/thread/${english.id}`);
  await until(() => visible(page, "Good morning, friends."), "英語の投稿が出ない", 15_000);
  const link = page.getByRole("button", { name: "翻訳する", exact: true }).filter({ visible: true });
  await until(async () => (await link.count()) === 1, "英語の投稿の下に「翻訳する」が出ない");
  await link.click();
  await until(() => visible(page, "[ja] Good morning, friends."), "押しても訳が出ない");
  const pairs = await page.evaluate(() => window.__translated);
  if (!pairs.includes("en>ja")) throw new Error(`元の言葉（英語）を渡して訳していない：${pairs.join(",")}`);
  if (!(await visible(page, "英語から訳しました（この端末の中で）"))) throw new Error("どの言葉から訳したかが出ない");
  // 原文を表示：訳をしまうと、また「翻訳する」が出る（押しても訳し直さない）
  await page.getByRole("button", { name: "原文を表示" }).filter({ visible: true }).click();
  await until(async () => !(await visible(page, "[ja] Good morning, friends.")), "原文を表示を押しても訳が消えない");
  await until(async () => (await link.count()) === 1, "原文に戻したあと「翻訳する」が出ない");
  await link.click();
  await until(() => visible(page, "[ja] Good morning, friends."), "もう一度押しても訳が出ない");
  if ((await page.evaluate(() => window.__translated.length)) !== 1) throw new Error("しまった訳を出し直すときに、訳し直している");
  // 日本語の投稿には出さない
  await page.goto(`${BASE}/thread/${japanese.id}`);
  await until(() => visible(page, "今日は丘の上の朝日がきれいでした"), "日本語の投稿が出ない", 15_000);
  await sleep(800);
  if ((await link.count()) > 0) throw new Error("日本語の画面で、日本語の投稿にも「翻訳する」が出た");
  return page;
});

test("翻訳：英語の画面では、日本語の投稿の下に「Translate」が出る（端末の中で訳せないときは Google 翻訳を開く）", async () => {
  const me = user("e2e-tr-en-me");
  const friend = user("e2e-tr-en-friend");
  await profile(friend);
  await contacts(me, [friend]);
  const japanese = await publish(friend, { kind: 1, content: "おはようございます。今日は丘の上の朝日がきれいでした。", tags: [] });
  const english = await publish(friend, { kind: 1, content: "Good morning, friends. The sunrise over the hills was beautiful today.", tags: [] });
  const page = await open(me, { locale: "en-US" });
  await stubTranslator(page, false);
  await page.context().route("https://translate.google.com/**", (r) => r.fulfill({ contentType: "text/html", body: "translate" }));
  await page.goto(`${BASE}/thread/${japanese.id}`);
  await until(() => visible(page, "今日は丘の上の朝日がきれいでした"), "日本語の投稿が出ない", 15_000);
  const link = page.getByRole("button", { name: "Translate", exact: true }).filter({ visible: true });
  await until(async () => (await link.count()) === 1, "英語の画面で、日本語の投稿の下に「Translate」が出ない");
  const [popup] = await Promise.all([page.context().waitForEvent("page", { timeout: 15_000 }), link.click()]);
  await popup.waitForURL(/translate\.google\.com/, { timeout: 10_000 }).catch(() => {});
  const url = popup.url();
  if (!url.includes("sl=ja") || !url.includes("tl=en")) throw new Error(`Google 翻訳を、元の言葉（ja）と画面の言葉（en）で開いていない：${url}`);
  await popup.close();
  // 英語の投稿には出さない
  await page.goto(`${BASE}/thread/${english.id}`);
  await until(() => visible(page, "Good morning, friends."), "英語の投稿が出ない", 15_000);
  await sleep(800);
  if ((await link.count()) > 0) throw new Error("英語の画面で、英語の投稿にも「Translate」が出た");
  return page;
});

test("翻訳：自動で訳す（設定）をオンにすると、端末の中で訳せるときは、見えている投稿を押さずに訳す", async () => {
  const me = user("e2e-tr-auto-me");
  const friend = user("e2e-tr-auto-friend");
  await profile(friend);
  await contacts(me, [friend]);
  await publish(friend, { kind: 1, content: "This is an automatic translation test post from a friend.", tags: [] });
  const page = await open(me);
  await stubTranslator(page, true);
  await page.context().addInitScript(() => localStorage.setItem("noroshi.translate.v1", JSON.stringify({ state: { showLink: true, auto: true, never: [] }, version: 1 })));
  await page.goto(BASE);
  await until(() => visible(page, "[ja] This is an automatic translation test post"), "自動で訳していない", 15_000);
  // 訳さない言葉に英語を入れると、「翻訳する」も出さない
  await page.context().addInitScript(() => localStorage.setItem("noroshi.translate.v1", JSON.stringify({ state: { showLink: true, auto: false, never: ["en"] }, version: 1 })));
  await page.goto(BASE);
  await until(() => visible(page, "This is an automatic translation test post"), "投稿が出ない", 15_000);
  await sleep(800);
  if ((await page.getByRole("button", { name: "翻訳する", exact: true }).filter({ visible: true }).count()) > 0) throw new Error("訳さない言葉にした英語の投稿に「翻訳する」が出た");
  return page;
});
