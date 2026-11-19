// 遊び機能「投稿を作る」の 2（post2）：合言葉投稿・俳句モード・語尾フィルター・酔っ払いガード・タイプライター音・投稿ルーレット・使い捨て投稿
import path from "node:path";
import { generateSecretKey, getEventHash, nip19 } from "nostr-tools";
import { BASE, contacts, goInApp, now, open, openComposeMore, profile, publish, query, sleep, test, turnOnPlay, until, user, visible } from "../harness.mjs";

/** 投稿画面の「のろしを上げる」を押す */
const post2Send = (page) => page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
/** 投稿画面の設定の札（遊びの札）を押す */
/** 投稿画面の設定の札（遊びの札）。「そのほか」を開いてから数える・押す */
const post2Chip = (page, name) => {
  const loc = () => page.getByRole("button", { name, exact: true }).filter({ visible: true }).first();
  return {
    count: async () => (await openComposeMore(page), loc().count()),
    click: async () => (await openComposeMore(page), loc().click()),
  };
};

test("合言葉投稿（遊び機能・初期オフ）：札「合言葉で包む」で本文を包んで上げ（noroshi-secret）、合言葉を入れた人だけが読める。違う合言葉では開かない", async () => {
  const me = user("e2e-secret-me");
  const friend = user("e2e-secret-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(friend, [me]);
  const page = await open(me);
  // 初期オフ：投稿画面に札がない
  await page.goto(`${BASE}/compose`);
  await page.getByLabel("投稿の本文").waitFor({ timeout: 15_000 });
  if ((await post2Chip(page, "合言葉で包む").count()) > 0) throw new Error("オフなのに、投稿画面に「合言葉で包む」の札がある");

  await turnOnPlay(page, { secretWord: true });
  await page.goto(`${BASE}/compose`);
  const secretText = "集合は 19 時、丘の上で 🔥";
  await page.getByLabel("投稿の本文").fill(secretText);
  await post2Chip(page, "合言葉で包む").click();
  await until(() => visible(page, "短い合言葉は総当たりで破られます。本当の秘密には DM を"), "札を押しても、合言葉の欄と注意が出ない");
  // 合言葉がなければ送らない（打った文は残る）
  await post2Send(page);
  await until(() => visible(page, "合言葉を 4 文字以上で入れてください"), "合言葉なしで押しても、わけを出さない");
  await page.getByLabel("合言葉", { exact: true }).fill("のろし台");
  await page.getByLabel("合言葉のヒント").fill("丘の上の台");
  await post2Send(page);
  let ev;
  await until(async () => !!(ev = (await query({ kinds: [1], authors: [me.pk] })).find((e) => e.tags.some((t) => t[0] === "noroshi-secret"))), "合言葉で包んだ投稿がリレーに届かない", 20_000);
  if (!ev.tags.some((t) => t[0] === "noroshi-secret" && t[1] === "v1")) throw new Error("印（noroshi-secret v1）が違う");
  if (ev.tags.find((t) => t[0] === "noroshi-secret-hint")?.[1] !== "丘の上の台") throw new Error("ヒントのタグが違う");
  const [notice, line, ...more] = ev.content.split("\n");
  if (notice !== "🔑 合言葉で読める投稿です（Noroshi）" || !line?.startsWith("noroshi-secret:v1:") || more.length > 0) throw new Error(`本文の形が違う：${ev.content.slice(0, 80)}`);
  if (ev.content.includes("19 時") || ev.content.includes("のろし台")) throw new Error("本文か合言葉が、そのままリレーに出ている");
  // 仕様書（docs/custom-events.md）どおりの形か：ここでは Noroshi のコードを使わずに開ける（scrypt → XChaCha20-Poly1305）
  const { scryptAsync } = await import("@noble/hashes/scrypt.js");
  const { xchacha20poly1305 } = await import("@noble/ciphers/chacha.js");
  const raw = Buffer.from(line.slice("noroshi-secret:v1:".length), "base64url");
  const enc = new TextEncoder();
  const key = await scryptAsync(enc.encode("のろし台"), raw.subarray(0, 16), { N: 2 ** 15, r: 8, p: 1, dkLen: 32 });
  const opened = new TextDecoder().decode(xchacha20poly1305(key, raw.subarray(16, 40), enc.encode("noroshi-secret:v1:")).decrypt(raw.subarray(40)));
  if (opened !== secretText) throw new Error(`仕様書どおりに開けたものが、書いた文と違う：${opened}`);

  // 読む人（機能がオン）：本文の代わりに合言葉の欄が出る。違う合言葉では開かず、正しい合言葉で読める
  const page2 = await open(friend, { play: { secretWord: true } });
  const card = page2.getByTestId("note-secret").filter({ visible: true }).first();
  await until(async () => (await card.count()) > 0, "合言葉で読める投稿の枠が出ない", 20_000);
  await until(() => visible(page2, "ヒント：丘の上の台"), "ヒントが出ない");
  if (await visible(page2, /noroshi-secret:v1:/)) throw new Error("包んだ文（読めない 1 行）が、そのまま出ている");
  const field = page2.getByLabel("合言葉を入れる").filter({ visible: true }).first();
  await field.click();
  await field.fill("ちがう合言葉");
  await page2.getByRole("button", { name: "開ける", exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page2, "合言葉が違います"), "違う合言葉で、わけを出さない", 15_000);
  if ((await page2.getByTestId("note-secret-plain").count()) > 0) throw new Error("違う合言葉で開いた");
  // 欄・ボタンを押しても、投稿（スレッド）を開かない
  if (new URL(page2.url()).pathname !== "/") throw new Error(`合言葉の欄を押したら、画面が移った（${page2.url()}）`);
  await field.fill("のろし台");
  await page2.getByRole("button", { name: "開ける", exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await page2.getByTestId("note-secret-plain").filter({ visible: true }).first().innerText().catch(() => "")) === secretText, "正しい合言葉で、本文が出ない", 15_000);
  // 合言葉・開けた本文を、端末に残さない
  const stored = await page2.evaluate(() => Object.keys(localStorage).map((k) => localStorage.getItem(k)).join("\n"));
  if (stored.includes("のろし台") || stored.includes("19 時")) throw new Error("合言葉か開けた本文が、端末に保存されている");
  // 「しまう」で、また合言葉の欄に戻る
  await page2.getByRole("button", { name: "しまう", exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await page2.getByTestId("note-secret-plain").count()) === 0, "しまっても、本文が出たまま");
  if (process.env.E2E_SHOTS) await page2.screenshot({ path: path.join(process.env.E2E_SHOTS, "post2-secret.png") });
  page.errors.push(...page2.errors);
  return page;
});

test("俳句モード（遊び機能・初期オフ）：上五・中七・下五の欄で音を数え（漢字の句は、よみで）、noroshi-verse を付けて上げると、短冊（縦書き）で出る", async () => {
  const me = user("e2e-haiku-me");
  const friend = user("e2e-haiku-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  // 印は付いているが、リンクの入った本文：短冊にせず、ふつうの本文で出す
  await publish(friend, { kind: 1, created_at: now() - 60, content: "句のあとにリンク\nhttps://example.com/haiku", tags: [["noroshi-verse", "5-7-5"]] });
  const page = await open(me, { play: { haiku: true } });
  await page.goto(`${BASE}/compose`);
  await page.getByLabel("投稿の本文").waitFor({ timeout: 15_000 });
  await post2Chip(page, "俳句・川柳にする").click();
  await page.getByLabel("上五", { exact: true }).fill("ふるいけや");
  await page.getByLabel("中七", { exact: true }).fill("かわずとびこむ");
  const count = async (i) => (await page.getByTestId(`play-haiku-count-${i}`).filter({ visible: true }).first().innerText()).trim();
  await until(async () => (await count(0)) === "5/5" && (await count(1)) === "7/7", `かなの句の音の数が違う（${await count(0)}・${await count(1)}）`);
  // 漢字の句：よみを入れるまでは数えきれない（「+」が付く）。よみを入れると数えられる
  await page.getByLabel("下五", { exact: true }).fill("水の音");
  await until(async () => (await count(2)) === "1+/5", `漢字の句の表示が違う（${await count(2)}）`);
  await until(() => visible(page, "漢字・英数字の句は、よみを入れると数えられます（このままでも送れます）"), "よみが要ることを出していない");
  await page.getByLabel("下五のよみ（かな）").fill("みずのおと");
  await until(async () => (await count(2)) === "5/5", `よみで数えた音の数が違う（${await count(2)}）`);
  await until(() => visible(page, "5・7・5 にそろっています"), "そろったことを出していない");
  // 3 つの欄は、本文の 1〜3 行目そのもの
  const body = await page.getByLabel("投稿の本文").inputValue();
  if (body !== "ふるいけや\nかわずとびこむ\n水の音") throw new Error(`欄で打った句が、本文に入っていない：${JSON.stringify(body)}`);
  if (process.env.E2E_SHOTS) await page.screenshot({ path: path.join(process.env.E2E_SHOTS, "post2-haiku-compose.png") });
  await post2Send(page);
  let ev;
  await until(async () => !!(ev = (await query({ kinds: [1], authors: [me.pk] }))[0]), "俳句がリレーに届かない", 20_000);
  if (ev.content !== "ふるいけや\nかわずとびこむ\n水の音") throw new Error(`本文が 3 行の文でない：${JSON.stringify(ev.content)}`);
  if (!ev.tags.some((t) => t[0] === "noroshi-verse" && t[1] === "5-7-5")) throw new Error("印（noroshi-verse 5-7-5）が付いていない");
  if (ev.content.includes("みずのおと")) throw new Error("よみ（数えるためだけのもの）が、本文に入っている");
  // ホーム：短冊で出る（句ごとに 1 列）。リンクの入ったものは短冊にしない
  const strip = page.getByTestId("note-tanzaku").filter({ visible: true });
  await until(async () => (await strip.count()) === 1, `短冊の数が違う（${await strip.count()}）`, 20_000);
  if ((await strip.first().getByTestId("note-tanzaku-column").count()) !== 3) throw new Error("短冊の列が 3 つでない");
  if ((await strip.first().getAttribute("aria-label")) !== "短冊：ふるいけや\nかわずとびこむ\n水の音") throw new Error(`短冊の読み上げが違う：${await strip.first().getAttribute("aria-label")}`);
  // 縦書き：1 列は幅より高い
  const box = await strip.first().getByTestId("note-tanzaku-column").nth(1).boundingBox();
  if (!box || box.height < box.width * 3) throw new Error(`句が縦に並んでいない（${box?.width}×${box?.height}）`);
  await until(() => visible(page, "句のあとにリンク"), "リンクの入った句が、ふつうの本文で出ていない");
  if (process.env.E2E_SHOTS) await page.screenshot({ path: path.join(process.env.E2E_SHOTS, "post2-haiku.png") });
  return page;
});

test("語尾フィルター（遊び機能・初期オフ）：口調を選んで「変換する」を押すと本文が変わり（リンクは変えない）、「元に戻す」で戻る。送るときに勝手には変えない", async () => {
  const me = user("e2e-dialect-me");
  await profile(me);
  const page = await open(me, { play: { dialect: true } });
  await page.goto(`${BASE}/compose`);
  const input = page.getByLabel("投稿の本文");
  const original = "今日はいい天気です。ありがとう https://example.com/desu";
  await input.fill(original);
  await post2Chip(page, "語尾を変える").click();
  await page.getByRole("radio", { name: "口調：武士語" }).filter({ visible: true }).first().click();
  await page.getByRole("button", { name: "変換する", exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await input.inputValue()) === "今日はいい天気でござる。かたじけない https://example.com/desu", `武士語に変わらない：${await input.inputValue()}`);
  // 続けて別の口調：変える前の文から変える（武士語にした文を、さらに関西弁にしない）
  await page.getByRole("radio", { name: "口調：関西弁" }).filter({ visible: true }).first().click();
  await page.getByRole("button", { name: "変換する", exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await input.inputValue()) === "今日はええ天気や。おおきに https://example.com/desu", `関西弁に変わらない：${await input.inputValue()}`);
  await page.getByRole("button", { name: "元に戻す", exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await input.inputValue()) === original, `元に戻らない：${await input.inputValue()}`);
  // 札をオンにしたままでも、送るときに勝手には変えない
  await post2Send(page);
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === original), "元の文のまま届かない", 20_000);
  return page;
});

test("酔っ払いガード（遊び機能・初期オフ）：決めた時間帯に投稿すると計算問題が出て、まちがえると送らず（文は残る）、正しく答えると送る。時間帯の外では出ない", async () => {
  const me = user("e2e-drunk-me");
  await profile(me);
  const h = new Date().getHours();
  const page = await open(me, { play: { drunkGuard: true }, playOpts: { drunkGuard: { from: h, to: (h + 2) % 24 } } });
  // 設定 →「遊び機能」：オンのあいだ、時間帯の行が出る
  await goInApp(page, "/settings?section=play");
  await until(async () => (await page.getByRole("button", { name: `酔っ払いガードのはじまり：${h} 時`, exact: true }).filter({ visible: true }).count()) > 0, "設定に、酔っ払いガードの時間帯が出ない", 15_000);
  await page.goto(`${BASE}/compose`);
  const input = page.getByLabel("投稿の本文");
  await input.fill("夜おそくのひとこと");
  const quiz = async () => {
    let m = null;
    await until(async () => {
      const titles = await page.getByText(/^酔っ払いガード：\d+ ＋ \d+ は？$/).filter({ visible: true }).allInnerTexts();
      m = /：(\d+) ＋ (\d+) は/.exec(titles[0] ?? "");
      return !!m;
    }, "計算問題が出ない");
    return Number(m[1]) + Number(m[2]);
  };
  const choice = (n) => page.getByRole("button", { name: String(n), exact: true }).filter({ visible: true });
  await post2Send(page);
  let answer = await quiz();
  if ((await choice(answer).count()) !== 1) throw new Error("選択肢に、正しい答えがない");
  // まちがえる：送らない・打った文は残る
  let wrong = null;
  for (const d of [10, -10, 1, -1, 2, -2, 11, -9]) if ((await choice(answer + d).count()) > 0) wrong = answer + d;
  if (wrong === null) throw new Error("まちがいの選択肢が見つからない");
  await choice(wrong).first().click();
  await until(() => visible(page, /ちがいます。投稿は送っていません/), "まちがえたときの知らせが出ない");
  await sleep(1500);
  if ((await query({ kinds: [1], authors: [me.pk] })).length > 0) throw new Error("まちがえたのに、送った");
  if ((await input.inputValue()) !== "夜おそくのひとこと") throw new Error("まちがえたら、打った文が消えた");
  // 答えずに閉じる：送らない
  await post2Send(page);
  await quiz();
  // シートの × で閉じる（Escape は、シートが出てくる途中だと受け取られないことがある）
  await page.getByRole("button", { name: "閉じる", exact: true }).filter({ visible: true }).last().click();
  await until(async () => (await page.getByText(/^酔っ払いガード：\d+ ＋ \d+ は？$/).filter({ visible: true }).count()) === 0, "計算問題のシートが閉じない");
  await sleep(2500);
  if ((await query({ kinds: [1], authors: [me.pk] })).length > 0) throw new Error("答えずに閉じたのに、送った");
  // 正しく答える：送る
  await post2Send(page);
  answer = await quiz();
  await choice(answer).first().click();
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "夜おそくのひとこと"), "正しく答えても、届かない", 20_000);
  // 時間帯の外：問題を出さずに送る
  await page.evaluate(([from, to]) => localStorage.setItem("noroshi.play.opts.v1", JSON.stringify({ state: { opts: { drunkGuard: { from, to } } }, version: 1 })), [(h + 2) % 24, (h + 4) % 24]);
  await page.goto(`${BASE}/compose`);
  await page.getByLabel("投稿の本文").fill("昼のひとこと");
  await post2Send(page);
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "昼のひとこと"), "時間帯の外なのに、すぐ届かない", 20_000);
  if (await visible(page, /^酔っ払いガード：/)) throw new Error("時間帯の外なのに、計算問題を出した");
  return page;
});

test("タイプライター音（遊び機能・初期オフ）：投稿を打つたびに打鍵の音（続けて打っても 60ms に 1 回まで）、送るときにベルの音。オフでは鳴らない", async () => {
  const me = user("e2e-type-me");
  await profile(me);
  const page = await open(me);
  const sounds = () => page.evaluate(() => window.__noroshiSound ?? []);
  const listen = () => page.evaluate(() => void (window.__noroshiSound = []));
  // 初期オフ：打っても鳴らない
  await page.goto(`${BASE}/compose`);
  await listen();
  await page.getByLabel("投稿の本文").pressSequentially("abc", { delay: 90 });
  if ((await sounds()).includes("key")) throw new Error("オフなのに、打鍵の音が鳴った");

  await turnOnPlay(page, { typeSound: true });
  await page.goto(`${BASE}/compose`);
  await listen();
  const input = page.getByLabel("投稿の本文");
  // ゆっくり打つ：1 文字ごとに鳴る
  await input.pressSequentially("katakata", { delay: 110 });
  const slow = (await sounds()).filter((s) => s === "key").length;
  if (slow < 6) throw new Error(`ゆっくり打っても、打鍵の音が足りない（8 文字で ${slow} 回）`);
  // まとめて入った文（貼り付け）は 1 回だけ。すぐ続けて入れても、重ねて鳴らさない
  await listen();
  await page.evaluate(() => {
    const el = document.querySelector('textarea[aria-label="投稿の本文"]');
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
    for (const v of ["a", "ab", "abc", "abcd", "abcde", "abcdef"]) {
      set.call(el, v);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }
  });
  await sleep(300);
  const fast = (await sounds()).filter((s) => s === "key").length;
  if (fast < 1 || fast > 2) throw new Error(`続けて打ったときの打鍵の音の数が違う（6 回の入力で ${fast} 回。60ms に 1 回まで）`);
  // 送ると、ベルの音
  await input.fill("タイプライターで打った投稿");
  await listen();
  await post2Send(page);
  await until(async () => (await sounds()).includes("ding"), "送っても、ベルの音が鳴らない", 15_000);
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "タイプライターで打った投稿"), "投稿が届かない", 20_000);
  return page;
});

test("投稿ルーレット（遊び機能・初期オフ）：下書きが 2 つ以上あるとボタンが出て、くじで 1 つ選んで投稿画面を開く（勝手に送らない・続けて同じものを選ばない）", async () => {
  const me = user("e2e-roulette-me");
  await profile(me);
  const page = await open(me);
  const texts = ["一つ目の下書き", "二つ目の下書き", "三つ目の下書き"];
  await page.evaluate(
    ([pk, list]) => localStorage.setItem("noroshi.drafts.v1", JSON.stringify(list.map((text, i) => ({ id: `e2e-roulette-${i}`, owner: pk, text, mentions: [], updatedAt: Date.now() - i * 1000 })))),
    [me.pk, texts],
  );
  // 初期オフ：ボタンがない
  await page.goto(`${BASE}/drafts`);
  await until(() => visible(page, "一つ目の下書き"), "下書きの一覧が出ない", 15_000);
  const spin = page.getByRole("button", { name: "ルーレットで選ぶ", exact: true }).filter({ visible: true });
  if ((await spin.count()) > 0) throw new Error("オフなのに、ルーレットのボタンがある");

  await turnOnPlay(page, { draftRoulette: true });
  let last = null;
  for (let round = 0; round < 4; round++) {
    await goInApp(page, "/drafts");
    await until(async () => (await spin.count()) > 0, "オンにしても、ルーレットのボタンが出ない", 15_000);
    await spin.first().click();
    const input = page.getByLabel("投稿の本文").filter({ visible: true }).first();
    let got = "";
    await until(async () => texts.includes((got = await input.inputValue().catch(() => ""))), "ルーレットを回しても、下書きの入った投稿画面が開かない", 15_000);
    if (got === last) throw new Error(`続けて同じ下書きを選んだ（${got}）`);
    last = got;
    // 選ぶだけで、送らない
    await sleep(400);
    if ((await query({ kinds: [1], authors: [me.pk] })).length > 0) throw new Error("ルーレットが、勝手に送った");
    await page.keyboard.press("Escape");
    await sleep(300);
  }
  // 下書きが 1 つだけなら、ボタンを出さない
  await page.evaluate(([pk]) => localStorage.setItem("noroshi.drafts.v1", JSON.stringify([{ id: "e2e-roulette-only", owner: pk, text: "ひとつだけ", mentions: [], updatedAt: Date.now() }])), [me.pk]);
  await page.goto(`${BASE}/drafts`);
  await until(() => visible(page, "ひとつだけ"), "下書きの一覧が出ない（1 つ）", 15_000);
  if ((await spin.count()) > 0) throw new Error("下書きが 1 つなのに、ルーレットのボタンがある");
  return page;
});

test("使い捨て投稿（遊び機能・初期オフ・ブラウザと Mac アプリだけ）：確かめてから、その場で作った鍵で上げて鍵を捨てる。p タグを付けない・秘密鍵の入った文は送らない・1 分に 1 回まで", async () => {
  const me = user("e2e-burner-me");
  const friend = user("e2e-burner-friend");
  await Promise.all([profile(me), profile(friend)]);
  const page = await open(me);
  // 初期オフ：メニューに出ない・画面を開いても使えない
  await goInApp(page, "/me");
  await until(async () => (await page.getByLabel("機能をさがす").filter({ visible: true }).count()) > 0, "メニューが開かない", 15_000);
  if ((await page.getByRole("button", { name: /^使い捨て投稿/ }).filter({ visible: true }).count()) > 0) throw new Error("オフなのに、メニューに使い捨て投稿がある");
  await goInApp(page, "/burner");
  await until(() => visible(page, "使い捨て投稿はオフになっています"), "オフのとき、わけを出していない", 10_000);

  await turnOnPlay(page, { burner: true });
  await goInApp(page, "/me");
  const item = page.getByRole("button", { name: /^使い捨て投稿/ }).filter({ visible: true }).first();
  await until(async () => (await item.count()) > 0, "オンにしても、メニューに使い捨て投稿が出ない", 15_000);
  await item.click();
  await until(() => visible(page, "だれが書いたかは残りませんが、リレーには IP が見えます。消すことはできません。"), "注意の文が出ない", 10_000);
  const input = page.getByLabel("使い捨て投稿の本文").filter({ visible: true }).first();
  const send = page.getByRole("button", { name: "使い捨ての鍵で上げる", exact: true }).filter({ visible: true }).first();
  // このテストのあいだに届いた投稿（使い捨ての鍵はだれのものかわからないので、書いた人では絞れない）
  const recent = () => query({ kinds: [1], since: now() - 600 });
  // 秘密鍵の入った文は送らない（打った文は残る）
  const nsec = nip19.nsecEncode(generateSecretKey());
  await input.fill(`まちがえて貼った ${nsec}`);
  await send.click();
  await until(() => page.dialogs.some((d) => d.includes("秘密鍵が入っています")), "秘密鍵の入った文を、止めていない");
  await sleep(800);
  if ((await recent()).some((e) => e.content.includes("まちがえて貼った"))) throw new Error("秘密鍵の入った文を送った");
  // 上げる：確かめが出て、だれのものでもない鍵で届く
  const text = `名前のないひとこと nostr:${nip19.npubEncode(friend.pk)} #burner`;
  await input.fill(text);
  await send.click();
  let ev;
  await until(async () => !!(ev = (await recent()).find((e) => e.content === text)), "使い捨ての投稿がリレーに届かない", 20_000);
  if (!page.dialogs.some((d) => d.includes("使い捨ての鍵で上げますか"))) throw new Error("送る前に、確かめが出ていない");
  if (ev.pubkey === me.pk) throw new Error("自分の鍵で署名している");
  if (getEventHash(ev) !== ev.id) throw new Error("id が中身と合わない");
  if (ev.tags.some((t) => t[0] === "p" || t[0] === "e" || t[0] === "imeta")) throw new Error(`付けないはずのタグが付いている：${JSON.stringify(ev.tags)}`);
  await until(() => visible(page, "使い捨ての鍵で上げました。鍵は捨てました"), "上げた知らせが出ない");
  // 鍵を残さない：端末の保存に、使い捨ての公開鍵も nsec もない（ログインしているアカウントも増えない）
  const stored = await page.evaluate(() => Object.keys(localStorage).map((k) => `${k}=${localStorage.getItem(k)}`).join("\n"));
  if (stored.includes(ev.pubkey) || /nsec1[0-9a-z]{20,}/.test(stored)) throw new Error("使い捨ての鍵が、端末に残っている");
  // 1 分に 1 回まで
  await input.fill("続けてもうひとこと");
  await send.click();
  await until(() => visible(page, /使い捨て投稿は 1 分に 1 回までです/), "続けて上げようとしても、止めない");
  await sleep(1000);
  if ((await recent()).some((e) => e.content === "続けてもうひとこと")) throw new Error("1 分たたずに、2 つ目を上げた");
  // 開き直しても、1 分に 1 回までを守る
  await page.goto(`${BASE}/burner`);
  await page.getByLabel("使い捨て投稿の本文").filter({ visible: true }).first().fill("開き直してもうひとこと");
  await page.getByRole("button", { name: "使い捨ての鍵で上げる", exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, /使い捨て投稿は 1 分に 1 回までです/), "開き直すと、続けて上げられる");
  if (process.env.E2E_SHOTS) await page.screenshot({ path: path.join(process.env.E2E_SHOTS, "post2-burner.png") });
  return page;
});
