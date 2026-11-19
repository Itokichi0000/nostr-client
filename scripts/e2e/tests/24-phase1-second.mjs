// フェーズ 1（便利機能）の後半：ショート動画の画面・ブックマークのフォルダ（どちらも遊び機能。初期オフ）
import path from "node:path";
import { BASE, contacts, goInApp, note, now, open, profile, publish, query, sleep, test, turnOnPlay, until, user, visible } from "../harness.mjs";

test("ショート動画（遊び機能・初期オフ）：オンにするとメニューに出て、フォローの人の縦の短い動画だけを 1 本ずつ縦にめくって見られる。見えている 1 本だけ再生する", async () => {
  const me = user("e2e-shorts-me");
  const friend = user("e2e-shorts-friend");
  const muted = user("e2e-shorts-muted");
  await Promise.all([profile(me), profile(friend), profile(muted)]);
  await contacts(me, [friend, muted]);
  const clip = `${BASE}/e2e-media/clip.webm`;
  const thumb = `${BASE}/e2e/icon-192.png`;
  await publish(friend, { kind: 22, created_at: now() - 300, content: "一本目の縦の動画", tags: [["title", "丘の朝"], ["imeta", `url ${clip}`, "m video/webm", "dim 90x160", `image ${thumb}`]] });
  await publish(friend, { kind: 34236, created_at: now() - 200, content: "二本目の縦の動画", tags: [["d", "s2"], ["title", "丘の夜"], ["imeta", `url ${clip}?2`, "m video/webm", "dim 90x160", `image ${thumb}`]] });
  // 横の動画・ミュートした人の動画は並べない
  await publish(friend, { kind: 21, created_at: now() - 100, content: "横の動画", tags: [["title", "横の動画"], ["imeta", `url ${clip}?3`, "m video/webm", "dim 160x90"]] });
  await publish(muted, { kind: 22, created_at: now() - 50, content: "ミュートした人の動画", tags: [["imeta", `url ${clip}?4`, "m video/webm", "dim 90x160"]] });
  const page = await open(me, { prefs: { mutedPubkeys: [muted.pk] } });
  // 初期オフ：メニューに出ない・画面を開いても読み込まない
  await goInApp(page, "/me");
  await until(async () => (await page.getByLabel("機能をさがす").filter({ visible: true }).count()) > 0, "メニューが開かない", 15_000);
  if ((await page.getByRole("button", { name: /^ショート動画/ }).filter({ visible: true }).count()) > 0) throw new Error("オフなのに、メニューにショート動画がある");
  await goInApp(page, "/shorts");
  await until(() => visible(page, "ショート動画はオフになっています"), "オフのとき、わけを出していない", 10_000);

  await turnOnPlay(page, { shorts: true });
  await goInApp(page, "/me");
  const item = page.getByRole("button", { name: /^ショート動画/ }).filter({ visible: true }).first();
  await until(async () => (await item.count()) > 0, "オンにしても、メニューにショート動画が出ない", 15_000);
  await item.click();
  // 新しい順に 2 本（横の動画・ミュートした人のものは入らない）
  await until(async () => (await page.getByTestId("shorts-position").filter({ visible: true }).first().innerText().catch(() => "")) === "1 / 2", "縦の短い動画が 2 本並ばない", 20_000);
  await until(() => visible(page, "丘の夜"), "1 本目（新しいほう）の題が出ない");
  await until(() => visible(page, "e2e-shorts-friend"), "動画を上げた人の名前が出ない", 10_000);
  // 動画は枠いっぱいに出る（元の小さな大きさのまま、左上に出ない）
  await until(async () => ((await page.locator("video").first().boundingBox())?.width ?? 0) > 300, `動画が枠いっぱいに広がっていない（幅 ${(await page.locator("video").first().boundingBox())?.width}）`, 10_000);
  // 再生するのは、見えている 1 本だけ
  await until(async () => (await page.locator("video").count()) === 1, `再生の部品が 1 つでない（${await page.locator("video").count()}）`, 10_000);
  if (process.env.E2E_SHOTS) await page.screenshot({ path: path.join(process.env.E2E_SHOTS, "shorts.png") });
  // 縦にめくると次の動画
  await page.mouse.move(195, 420);
  await page.mouse.wheel(0, 900);
  await until(async () => (await page.getByTestId("shorts-position").filter({ visible: true }).first().innerText()) === "2 / 2", "縦にめくっても、次の動画に進まない", 10_000);
  await until(async () => (await page.locator("video").count()) === 1, "めくったあと、再生の部品が 1 つでない", 10_000);
  // いいねを押すと、その動画の投稿にリアクションが付く
  await page.getByRole("button", { name: /^いいね 0件$/ }).filter({ visible: true }).last().click();
  await until(async () => (await query({ kinds: [7], authors: [me.pk] })).length === 1, "ショート動画のいいねが届かない", 15_000);
  // 閉じると、もとの画面に戻る
  await page.getByRole("button", { name: "ショート動画を閉じる" }).click();
  await until(async () => (await page.getByTestId("shorts-position").filter({ visible: true }).count()) === 0, "閉じても、ショート動画の画面が残る", 10_000);
  return page;
});

test("ブックマークのフォルダ（遊び機能・初期オフ）：投稿の「⋯」からフォルダを作って入れ（NIP-51 kind 30003）、ブックマークの画面でフォルダごとに見られる。外す・消すもできる", async () => {
  const me = user("e2e-folder-me");
  const friend = user("e2e-folder-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  const a = await note(friend, "レシピの投稿", 60);
  await note(friend, "ふつうの投稿", 30);
  const page = await open(me);
  await until(() => visible(page, "レシピの投稿"), "投稿が出ない", 15_000);
  // 初期オフ：メニューにフォルダの行がない
  await page.getByLabel("その他の操作").filter({ visible: true }).first().click();
  await page.getByText("そのほか…", { exact: true }).filter({ visible: true }).first().click();
  await sleep(500);
  if (await visible(page, "フォルダに入れる…")) throw new Error("オフなのに、メニューに「フォルダに入れる…」がある");
  await page.keyboard.press("Escape");

  await turnOnPlay(page, { bookmarkFolders: true });
  await until(() => visible(page, "レシピの投稿"), "投稿が出ない", 15_000);
  const row = page.getByLabel("その他の操作").filter({ visible: true });
  // 「レシピの投稿」（古いほう＝下の行）の「⋯」
  await row.nth(1).click();
  await page.getByText("そのほか…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("フォルダに入れる…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByLabel("新しいフォルダの名前").fill("レシピ");
  await page.getByRole("button", { name: "作って入れる" }).click();
  let set;
  await until(async () => !!(set = (await query({ kinds: [30003], authors: [me.pk] }))[0]), "フォルダ（kind 30003）がリレーに届かない", 20_000);
  if (set.tags.find((t) => t[0] === "title")?.[1] !== "レシピ") throw new Error("フォルダの名前（title）が違う");
  if (!/^noroshi-folder-[0-9a-f]{12}$/.test(set.tags.find((t) => t[0] === "d")?.[1] ?? "")) throw new Error("フォルダの d タグの形が違う");
  if (!set.tags.some((t) => t[0] === "e" && t[1] === a.id)) throw new Error("作ったフォルダに、投稿が入っていない");
  // ふだんのブックマーク（kind 10003）は書き換えない
  if ((await query({ kinds: [10003], authors: [me.pk] })).length > 0) throw new Error("フォルダに入れたら、ふだんのブックマークまで書いた");

  // ブックマークの画面：フォルダの札が出て、選ぶとその中身だけ
  await goInApp(page, "/saved");
  const tab = page.getByRole("tab", { name: "レシピ（1 件）" }).filter({ visible: true }).first();
  await until(async () => (await tab.count()) > 0, "ブックマークの画面に、フォルダの札が出ない", 15_000);
  // 「すべて」にも、フォルダに入れた投稿が並ぶ
  await until(() => visible(page, "レシピの投稿"), "「すべて」に、フォルダに入れた投稿が並ばない", 15_000);
  await tab.click();
  await until(() => visible(page, "レシピの投稿"), "フォルダを選んでも、中の投稿が出ない", 15_000);
  if (await visible(page, "ふつうの投稿")) throw new Error("フォルダに入れていない投稿が出ている");

  // 外す：もう一度メニューから
  await page.getByLabel("その他の操作").filter({ visible: true }).first().click();
  await page.getByText("そのほか…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("フォルダに入れる…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("「レシピ」から外す", { exact: true }).filter({ visible: true }).first().click();
  await until(async () => !(await query({ kinds: [30003], authors: [me.pk] }))[0]?.tags.some((t) => t[0] === "e"), "フォルダから外せない", 20_000);
  await until(() => visible(page, "このフォルダは空です"), "空のフォルダの案内が出ない", 10_000);
  // 消す（確かめが出る）：削除の依頼（kind 5）が届く
  await page.getByRole("button", { name: "フォルダ「レシピ」を消す" }).click();
  await until(async () => (await query({ kinds: [5], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "a" && t[1].startsWith(`30003:${me.pk}:noroshi-folder-`))), "フォルダの削除の依頼（kind 5）が届かない", 20_000);
  if (!page.dialogs.some((d) => d.includes("「レシピ」を消しますか"))) throw new Error("フォルダを消す前に、確かめが出ていない");
  await until(async () => (await page.getByRole("tab", { name: /^レシピ/ }).filter({ visible: true }).count()) === 0, "消したフォルダの札が残っている", 10_000);
  return page;
});
