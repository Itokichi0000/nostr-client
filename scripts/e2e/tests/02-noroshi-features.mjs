// Noroshi だけの機能：ここまで読んだ・焚き火・空の合図・今日のハイライト・キーワード通知・連投・星座・のろしの記録
import { BASE, contacts, note, now, open, profile, publish, query, shotIf, sleep, test, until, user, visible } from "../harness.mjs";

test("ここまで読んだ：開き直すと、前に読んだところに印が付く", async () => {
  const me = user("e2e-mark");
  const a = user("e2e-mark-a");
  await profile(a);
  for (let i = 1; i <= 3; i++) await note(a, `前に読んだ投稿 ${i}`, 600 + i * 10);
  await contacts(me, [a]);
  const page = await open(me);
  await until(() => visible(page, "前に読んだ投稿 1"), "ホームに投稿が出ない", 15_000);
  await sleep(1200);
  // 閉じているあいだに新しい投稿が 2 つ
  await note(a, "あとから来た投稿 1", 30);
  await note(a, "あとから来た投稿 2", 20);
  await page.reload();
  await until(() => visible(page, "あとから来た投稿 2"), "開き直しても新しい投稿が出ない", 15_000);
  await until(() => visible(page, "ここまで読んだ · この上に 2 件"), "「ここまで読んだ」の印が出ない");
  return page;
});

test("焚き火：フォローの 2 人が同じハッシュタグで話すと、ホームに火が付く", async () => {
  const me = user("e2e-fire");
  const a = user("e2e-fire-a");
  const b = user("e2e-fire-b");
  await Promise.all([profile(a), profile(b)]);
  await publish(a, { kind: 1, created_at: now() - 300, content: "今日は #e2efire の日", tags: [["t", "e2efire"]] });
  await publish(b, { kind: 1, created_at: now() - 200, content: "わたしも #e2efire", tags: [["t", "e2efire"]] });
  await contacts(me, [a, b]);
  const page = await open(me);
  await until(() => visible(page, "#e2efire"), "焚き火が出ない", 15_000);
  // 焚き火は、タグの付いた投稿の署名を確かめてから数える（verifyShown.ts。一覧の行より少しあとに付く）
  await until(() => visible(page, "2 人"), "焚き火の人数が出ない", 10_000);
  await page.getByLabel("#e2efire、2人").click();
  await until(() => visible(page, "わたしも #e2efire"), "焚き火を押しても話題の投稿が開かない");
  return page;
});

test("空の合図：上げるとリレーに届き、フォローの人の合図は空に灯る", async () => {
  const me = user("e2e-status");
  const friend = user("e2e-status-f");
  await profile(friend);
  await publish(friend, { kind: 30315, content: "💻 作業中", tags: [["d", "general"], ["expiration", String(now() + 3600)]] });
  await contacts(me, [friend]);
  const page = await open(me);
  await until(() => visible(page, "💻 作業中"), "フォローの人の合図が空に出ない", 15_000);
  await page.getByLabel("空に合図を上げる").click();
  await page.getByLabel("☕ 休憩中（30 分）").click();
  await until(async () => (await query({ kinds: [30315], authors: [me.pk] })).some((e) => e.content === "☕ 休憩中"), "合図がリレーに届かない");
  const [ev] = await query({ kinds: [30315], authors: [me.pk] });
  if (!ev.tags.some((t) => t[0] === "expiration")) throw new Error("合図に消える時刻（expiration）が付いていない");
  await until(() => visible(page, "☕ 休憩中"), "自分の合図が空に出ない");
  return page;
});

test("今日のハイライト：反応の多い投稿から並ぶ", async () => {
  const me = user("e2e-hl");
  const a = user("e2e-hl-a");
  const fans = [user("e2e-hl-1"), user("e2e-hl-2"), user("e2e-hl-3")];
  await profile(a);
  const quiet = await note(a, "ハイライト：少し反応", 3000);
  const loud = await note(a, "ハイライト：大人気", 2000);
  await note(a, "ハイライト：反応なし", 1000);
  for (const f of fans) await publish(f, { kind: 7, content: "+", tags: [["e", loud.id], ["p", a.pk]] });
  await publish(fans[0], { kind: 7, content: "+", tags: [["e", quiet.id], ["p", a.pk]] });
  await contacts(me, [a]);
  const page = await open(me);
  // ホームの上のボタンではなく、フィードのタブ「ハイライト」（初めから出ている）
  await until(() => visible(page, "ハイライト：反応なし"), "フォローのタイムラインが出ない", 15_000);
  if ((await page.getByLabel("今日のハイライト").count()) > 0) throw new Error("ホームの上に、タブと重なる「今日のハイライト」のボタンが残っている");
  await page.getByRole("tab", { name: "ハイライト", exact: true }).click();
  await until(() => visible(page, "ハイライト：少し反応"), "ハイライトが出ない", 15_000);
  const order = await page.evaluate(() => {
    const t = document.body.innerText;
    return [t.indexOf("ハイライト：大人気"), t.indexOf("ハイライト：少し反応"), t.indexOf("ハイライト：反応なし")];
  });
  if (!(order[0] >= 0 && order[0] < order[1])) throw new Error(`反応の多い順に並んでいない（${order}）`);
  if (order[2] >= 0) throw new Error("反応のない投稿までハイライトに出ている");
  return page;
});

test("キーワード通知：決めた言葉を含む投稿が、知らない人のものでも通知に出る", async () => {
  const me = user("e2e-kw");
  const stranger = user("e2e-kw-s");
  await profile(stranger);
  const page = await open(me, { prefs: { alertWords: ["のろしテスト語"] } });
  await sleep(1500);
  await note(stranger, "今日は のろしテスト語 について話します");
  await note(stranger, "関係のない投稿");
  await page.getByLabel(/^通知/).filter({ visible: true }).first().click();
  await until(() => visible(page, "今日は のろしテスト語 について話します"), "言葉を含む投稿が通知に出ない");
  await page.getByText("言葉", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "が「のろしテスト語」について"), "「言葉」の絞り込みに出ない");
  if (await visible(page, "関係のない投稿")) throw new Error("言葉を含まない投稿まで通知に出た");
  return page;
});

test("連投：長い文を分けて、返信でつなげて上げる", async () => {
  const me = user("e2e-thread");
  const page = await open(me);
  const long = Array.from({ length: 4 }, (_, i) => `第${i + 1}段落。` + "のろしは丘から丘へ運ばれていく。".repeat(10)).join("\n\n");
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill(long);
  await page.getByRole("switch", { name: /連投にする/ }).click();
  const button = page.getByText(/^\d つ連投する$/).filter({ visible: true }).first();
  const label = await button.textContent();
  const n = Number(label.match(/\d/)[0]);
  if (n < 2) throw new Error(`分ける数がおかしい：${label}`);
  await button.click();
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).length === n, `${n} つの投稿がリレーに届かない`, 20_000);
  const events = (await query({ kinds: [1], authors: [me.pk] })).sort((a, b) => a.created_at - b.created_at || 0);
  const first = events.find((e) => e.content.includes(`(1/${n})`));
  if (!first || first.tags.some((t) => t[0] === "e")) throw new Error("1 つ目が返信になっている");
  for (let i = 2; i <= n; i++) {
    const ev = events.find((e) => e.content.includes(`(${i}/${n})`));
    const prev = events.find((e) => e.content.includes(`(${i - 1}/${n})`));
    if (!ev?.tags.some((t) => t[0] === "e" && t[1] === prev?.id)) throw new Error(`${i} つ目が ${i - 1} つ目への返信になっていない`);
  }
  if (events.some((e) => [...e.content].length > 320)) throw new Error("長すぎる投稿がある");
  return page;
});

test("星座：よく反応しあう人が、星として出る", async () => {
  const me = user("e2e-star");
  const close = user("e2e-star-close");
  const far = user("e2e-star-far");
  await Promise.all([profile(close), profile(far)]);
  const c = await note(close, "仲よし", 500);
  const f = await note(far, "たまに", 500);
  for (let i = 0; i < 3; i++) await publish(me, { kind: 7, content: "+", created_at: now() - 100 - i, tags: [["e", c.id], ["p", close.pk]] });
  await publish(me, { kind: 7, content: "+", tags: [["e", f.id], ["p", far.pk]] });
  await publish(close, { kind: 7, content: "+", tags: [["e", (await note(me, "わたしの投稿", 400)).id], ["p", me.pk]] });
  const page = await open(me);
  await page.goto(`${BASE}/constellation`);
  await until(() => visible(page, "あなたから 3 · あなたへ 1"), "よく反応しあう人が星座に出ない", 15_000);
  // 名前は読み込めたものから出るので、両方の名前が出てから並びを見る
  await until(async () => {
    const t = await page.evaluate(() => document.body.innerText);
    return t.includes("e2e-star-far") && t.indexOf("e2e-star-close") < t.indexOf("e2e-star-far");
  }, "反応の多い人が先に並んでいない");
  return page;
});

test("のろしの記録：プロフィールに、曜日ごと・時間帯ごと・曜日 × 時間帯の投稿の数が出る（日記のタブはない）", async () => {
  const me = user("e2e-diary");
  await profile(me);
  /** いちばん近い過去の「その曜日（月曜が 0）の h 時 m 分」（端末の時刻）が何秒前か */
  const agoAt = (weekday, h, m) => {
    const d = new Date();
    d.setHours(h, m, 0, 0);
    while ((d.getDay() + 6) % 7 !== weekday || d.getTime() > Date.now() - 60_000) d.setDate(d.getDate() - 1);
    return Math.floor((Date.now() - d.getTime()) / 1000);
  };
  await note(me, "水曜の夜 1", agoAt(2, 21, 10));
  await note(me, "水曜の夜 2", agoAt(2, 21, 40));
  await note(me, "月曜の朝", agoAt(0, 7, 15));
  const page = await open(me);
  await page.goto(`${BASE}/user/${me.pk}`);
  await until(() => visible(page, "のろしの記録"), "のろしの記録が出ない", 15_000);
  await until(() => visible(page, "20 週で 3 投稿"), "投稿した数が出ない");
  await until(() => visible(page, "水曜日"), "よく投稿する曜日が出ない");
  await until(() => visible(page, "21 時台"), "よく投稿する時間が出ない");
  await until(() => visible(page, "2 / 140 日"), "投稿した日の数が出ない");
  for (const l of ["水曜日：2 投稿", "月曜日：1 投稿", "日曜日：0 投稿", "21 時台：2 投稿", "7 時台：1 投稿", "水曜の夜おそく：2 投稿", "月曜の朝：1 投稿"])
    if ((await page.getByLabel(l, { exact: true }).count()) === 0) throw new Error(`「${l}」がない`);
  await page.getByText("曜日 × 時間帯", { exact: true }).first().scrollIntoViewIfNeeded();
  await shotIf(page, "noroshi-record");
  if ((await page.getByRole("tab", { name: "日記" }).count()) > 0) throw new Error("のろしの記録と重なる「日記」のタブが残っている");
  return page;
});
