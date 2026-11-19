// 表示モード（modes1）。モードの札（components/modes/ModeHost.tsx の ModeSwitch）で選ぶ
import { sha256 } from "@noble/hashes/sha2.js";
import { generateSecretKey, nip19 } from "nostr-tools";
import { BASE, contacts, note, now, open, pickViewMode, profile, publish, query, shotIf, sleep, test, until, user, visible } from "../harness.mjs";

test("表示モード・Instagram（初期オフ）：オンにするとホームの上にモードの札が出て、選ぶと写真のある投稿だけが 3 列のタイルに。ミュートした人は出ず、押すとスレッド、札でタイムラインに戻せる", async () => {
  const me = user("e2e-mode-ig-me");
  const friend = user("e2e-mode-ig-friend");
  const muted = user("e2e-mode-ig-muted");
  await Promise.all([profile(me), profile(friend), profile(muted)]);
  await contacts(me, [friend, muted]);
  const img = (n) => `${BASE}/e2e/icon-${n}.png`;
  const photo = await note(friend, `モードの写真の投稿 ${img(192)}`, 300);
  await note(friend, "モードの文字だけの投稿", 200);
  await note(muted, `ミュートした人のモードの写真 ${img(512)}`, 100);
  // オフ（初期値）：札は出ない
  const off = await open(me, { prefs: { mutedPubkeys: [muted.pk] } });
  await until(() => visible(off, "モードの文字だけの投稿"), "ホームに投稿が出ない", 20_000);
  if ((await off.getByRole("radiogroup", { name: "表示モード" }).count()) > 0) throw new Error("表示モードがどれもオフなのに、モードの札が出ている");
  await off.context().close();

  const page = await open(me, { prefs: { mutedPubkeys: [muted.pk] }, play: { modeInstagram: true } });
  await until(() => visible(page, "モードの文字だけの投稿"), "モードをオンにしても、はじめはタイムラインのまま出ない", 20_000);
  const group = page.getByRole("radiogroup", { name: "表示モード" }).filter({ visible: true });
  if ((await group.count()) === 0) throw new Error("表示モードをオンにしても、モードの札が出ない");
  const timeline = page.getByRole("radio", { name: "表示モード：タイムライン" }).filter({ visible: true }).first();
  if ((await timeline.getAttribute("aria-checked")) !== "true") throw new Error("はじめにタイムラインの札が選ばれていない");
  await shotIf(page, "mode-switch");
  await pickViewMode(page, "Instagram モード");
  const tiles = page.getByTestId("mode-instagram-tile").filter({ visible: true });
  await until(async () => (await tiles.count()) === 1, "Instagram モードに、写真のある投稿のタイルが出ない", 15_000);
  await sleep(1500);
  if ((await tiles.count()) !== 1) throw new Error(`タイルの数が違う（ミュートした人の写真が出ている？ ${await tiles.count()} 枚）`);
  if (await visible(page, "モードの文字だけの投稿")) throw new Error("Instagram モードに、写真のない投稿が出ている");
  await shotIf(page, "mode-instagram");
  await tiles.first().click();
  await until(() => page.url().includes(`/thread/${photo.id}`), "タイルを押しても、その投稿のスレッドが開かない");
  await page.getByLabel("戻る").filter({ visible: true }).first().click();
  // 選んだモードはフィードごとに覚える
  await until(async () => (await tiles.count()) === 1, "戻ると、選んだモードを忘れている", 15_000);
  await pickViewMode(page, "タイムライン");
  await until(() => visible(page, "モードの文字だけの投稿"), "札でタイムラインに戻せない", 15_000);
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("表示モード・Hacker News（初期オフ）：番号つきの 1 行で、タイトルは本文の 1 行目。点（反応＋リポスト＋Zap）と新しさで並び、返信の数が出る。押すとスレッド", async () => {
  const me = user("e2e-mode-hn-me");
  const friend = user("e2e-mode-hn-friend");
  const fans = [user("e2e-mode-hn-fan1"), user("e2e-mode-hn-fan2"), user("e2e-mode-hn-fan3")];
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  const hot = await note(friend, "HN の人気の投稿\nこれは 2 行目", 900);
  await note(friend, "HN のふつうの投稿", 60);
  for (const f of fans) await publish(f, { kind: 7, content: "+", tags: [["e", hot.id], ["p", friend.pk]] });
  await publish(fans[0], { kind: 6, content: "", tags: [["e", hot.id], ["p", friend.pk]] });
  await publish(fans[1], { kind: 1, content: "返信です", tags: [["e", hot.id, "", "root"], ["p", friend.pk]] });
  const page = await open(me, { play: { modeHN: true } });
  await until(() => visible(page, "HN のふつうの投稿"), "ホームに投稿が出ない", 20_000);
  await pickViewMode(page, "Hacker News モード");
  const rows = page.getByTestId("mode-hn-row").filter({ visible: true });
  await until(async () => (await rows.count()) >= 2, "Hacker News モードに行が出ない", 15_000);
  // 人気の投稿（いいね 3・リポスト 1 → 4 点）が 1 番、1 行目だけがタイトル
  await until(async () => /^1\. HN の人気の投稿（4 点・e2e-mode-hn-friend）$/.test((await rows.first().getAttribute("aria-label")) ?? ""), `点の多い投稿が 1 番に来ない（${await rows.first().getAttribute("aria-label")}）`, 15_000);
  if (await visible(page, "これは 2 行目")) throw new Error("Hacker News モードに、本文の 2 行目まで出ている");
  await until(() => visible(page, /4 点 · e2e-mode-hn-friend · .* · 返信 1/), "点・書いた人・時刻・返信の数の行が出ない", 10_000);
  await shotIf(page, "mode-hn");
  await rows.first().click();
  await until(() => page.url().includes(`/thread/${hot.id}`), "行を押しても、その投稿のスレッドが開かない");
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("表示モード・2 ちゃんねる（初期オフ）：「1 ：名無しさん（名前）：日付 ID:xxxxxxxx」の形で古いものから番号。ID は公開鍵と日本時間の日付から決まり、返信は「>>番号」。押すとスレッド", async () => {
  const me = user("e2e-mode-2ch-me");
  const friend = user("e2e-mode-2ch-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  const first = await note(friend, "2ch の最初の書き込み", 600);
  const reply = await publish(friend, { kind: 1, created_at: now() - 300, content: "2ch の返信の書き込み", tags: [["e", first.id, "", "root"], ["p", friend.pk]] });
  const page = await open(me, { play: { mode2ch: true } });
  await until(() => visible(page, "2ch の最初の書き込み"), "ホームに投稿が出ない", 20_000);
  await pickViewMode(page, "2 ちゃんねるモード");
  const res = page.getByTestId("mode-2ch-res").filter({ visible: true });
  await until(async () => (await res.count()) === 2, "2 ちゃんねるモードに書き込みが出ない", 15_000);
  const jst = (sec) => new Date((sec + 9 * 3600) * 1000).toISOString().slice(0, 10);
  const id = Buffer.from(sha256(new TextEncoder().encode(`noroshi-2ch:${friend.pk}:${jst(first.created_at)}`))).toString("base64").slice(0, 8);
  await until(() => visible(page, `1 ：名無しさん（e2e-mode-2ch-friend）：`), "「1 ：名無しさん（名前）：」の見出しが出ない", 10_000);
  await until(() => visible(page, new RegExp(`\\d{4}/\\d{2}/\\d{2}\\(.\\) \\d{2}:\\d{2}:\\d{2} ID:${id.replace(/[+/]/g, "\\$&")}`)), `日付と ID（${id}）が出ない`, 10_000);
  await until(() => visible(page, /^>>1/), "返信に「>>1」が出ない", 10_000);
  // 古いものが上
  const boxes = await Promise.all([page.getByText("2ch の最初の書き込み").first().boundingBox(), page.getByText("2ch の返信の書き込み").first().boundingBox()]);
  if (!boxes[0] || !boxes[1] || boxes[0].y > boxes[1].y) throw new Error("2 ちゃんねるモードで、古い書き込みが上になっていない");
  await shotIf(page, "mode-2ch");
  await page.getByLabel(/^2 番：/).click();
  await until(() => page.url().includes(`/thread/${reply.id}`), "書き込みを押しても、その投稿のスレッドが開かない");
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("表示モード・LINE（初期オフ）：自分の投稿は右の吹き出し、ほかの人は左（アイコンと名前）。返信は返信先を上に小さく引用。押すとスレッド", async () => {
  const me = user("e2e-mode-line-me");
  const friend = user("e2e-mode-line-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  const mine = await note(me, "LINE の自分の投稿", 600);
  const answer = await publish(friend, { kind: 1, created_at: now() - 300, content: "LINE の友だちの返信", tags: [["e", mine.id, "", "root"], ["p", me.pk]] });
  const page = await open(me, { play: { modeLine: true } });
  await until(() => visible(page, "LINE の友だちの返信"), "ホームに投稿が出ない", 20_000);
  await pickViewMode(page, "LINE モード");
  const myBubble = page.getByTestId("mode-line-mine").filter({ visible: true });
  const theirs = page.getByTestId("mode-line-bubble").filter({ visible: true });
  await until(async () => (await myBubble.count()) === 1 && (await theirs.count()) === 1, "LINE モードに、自分と友だちの吹き出しが出ない", 15_000);
  const [a, b] = await Promise.all([myBubble.first().boundingBox(), theirs.first().boundingBox()]);
  if (!a || !b || a.x + a.width < b.x + b.width) throw new Error("自分の吹き出しが右に寄っていない");
  await until(() => visible(page, "e2e-mode-line-me：LINE の自分の投稿"), "返信の吹き出しの上に、返信先の引用が出ない", 10_000);
  await shotIf(page, "mode-line");
  await theirs.first().click();
  await until(() => page.url().includes(`/thread/${answer.id}`), "吹き出しを押しても、その投稿のスレッドが開かない");
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("表示モード・パソコン通信（初期オフ）：黒い地に等幅の文字で「No.0001 名前 日時」と本文。文字の色を緑・琥珀から選べ、押すとスレッド", async () => {
  const me = user("e2e-mode-pc-me");
  const friend = user("e2e-mode-pc-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  const post = await note(friend, "パソコン通信の書き込み", 300);
  const page = await open(me, { play: { modePasocom: true } });
  await until(() => visible(page, "パソコン通信の書き込み"), "ホームに投稿が出ない", 20_000);
  await pickViewMode(page, "パソコン通信モード");
  await until(() => visible(page, /^No\.0001 {2}e2e-mode-pc-friend {2}\d{2}\/\d{2}\/\d{2} \d{2}:\d{2}$/), "「No.0001 名前 日時」の見出しが出ない", 15_000);
  const bg = await page.getByTestId("mode-pasocom").first().evaluate((el) => getComputedStyle(el).backgroundColor);
  if (bg !== "rgb(0, 0, 0)") throw new Error(`パソコン通信モードの地が黒くない（${bg}）`);
  const amber = page.getByRole("radio", { name: "文字の色：琥珀" });
  await amber.click();
  await until(async () => (await amber.getAttribute("aria-checked")) === "true", "文字の色を琥珀にできない");
  const color = await page.getByText("パソコン通信の書き込み").first().evaluate((el) => getComputedStyle(el).color);
  if (color !== "rgb(255, 176, 0)") throw new Error(`琥珀を選んでも、文字の色が変わらない（${color}）`);
  await shotIf(page, "mode-pasocom");
  await page.getByTestId("mode-pasocom-post").first().click();
  await until(() => page.url().includes(`/thread/${post.id}`), "書き込みを押しても、その投稿のスレッドが開かない");
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("表示モード・ターミナル（初期オフ）：流れる行に番号。help・like・open が使え、post は確かめてから投稿（秘密鍵が入っていたら送らない）。zap はない", async () => {
  const me = user("e2e-mode-term-me");
  const friend = user("e2e-mode-term-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  const post = await note(friend, "ターミナルで読む投稿", 300);
  const page = await open(me, { play: { modeTerminal: true } });
  await until(() => visible(page, "ターミナルで読む投稿"), "ホームに投稿が出ない", 20_000);
  await pickViewMode(page, "ターミナルモード");
  await until(() => visible(page, "$ tail -f follow.feed"), "「$ tail -f」の行が出ない", 15_000);
  await until(async () => /^\[001\] \d{2}:\d{2} e2e-mode-term-friend> ターミナルで読む投稿$/.test((await page.getByTestId("mode-terminal-line").first().innerText().catch(() => "")).trim()), "流れる行に番号・時刻・名前・本文が出ない", 15_000);
  const input = page.getByTestId("mode-terminal-input");
  const run = async (cmd) => {
    await input.fill(cmd);
    await input.press("Enter");
  };
  await run("help");
  await until(() => visible(page, /^like <番号>/), "help でコマンドの一覧が出ない");
  await run("zap 1 21");
  await until(() => visible(page, "zap: コマンドが見つかりません（help で一覧）"), "zap のコマンドがないことを知らせない");
  await run("like 1");
  await until(async () => (await query({ kinds: [7], authors: [me.pk], "#e": [post.id] })).length > 0, "like 1 でリアクションが届かない");
  // 秘密鍵が入っていたら送らない（確かめのダイアログも出さない）
  const nsec = nip19.nsecEncode(generateSecretKey());
  await run(`post ${nsec}`);
  await until(() => visible(page, "秘密鍵が入っていたので送りませんでした"), "秘密鍵の入った post を止めない");
  if (await visible(page, nsec)) throw new Error("秘密鍵が出力に残っている");
  await run("post ターミナルからの投稿です");
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "ターミナルからの投稿です"), "post で投稿が届かない");
  if (!page.dialogs.some((m) => m.includes("この文で投稿しますか？"))) throw new Error("post の前に確かめていない");
  if ((await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content.includes("nsec1"))) throw new Error("秘密鍵の入った投稿を送った");
  await shotIf(page, "mode-terminal");
  await run("open 1");
  await until(() => page.url().includes("/thread/"), "open 1 でスレッドが開かない");
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("表示モード・RPG（初期オフ）：メッセージウィンドウに「〇〇の　ひとこと！」で 1 件ずつ。押すと次の投稿、「一覧に戻る」でタイムライン、「投稿を開く」でスレッド", async () => {
  const me = user("e2e-mode-rpg-me");
  const friend = user("e2e-mode-rpg-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  await note(friend, "RPG の一つ目の投稿", 100);
  const second = await note(friend, "RPG の二つ目の投稿", 400);
  const page = await open(me, { play: { modeRPG: true } });
  await until(() => visible(page, "RPG の一つ目の投稿"), "ホームに投稿が出ない", 20_000);
  await pickViewMode(page, "RPG モード");
  await until(() => visible(page, "e2e-mode-rpg-friendの　ひとこと！"), "メッセージウィンドウに「〇〇の　ひとこと！」が出ない", 15_000);
  const text = page.getByTestId("mode-rpg-text");
  await until(async () => (await text.innerText()).trim() === "RPG の一つ目の投稿", "はじめに新しい投稿が出ない");
  await shotIf(page, "mode-rpg");
  await page.getByTestId("mode-rpg-window").click();
  await until(async () => (await text.innerText()).trim() === "RPG の二つ目の投稿", "ウィンドウを押しても、次の投稿にならない");
  await page.getByRole("button", { name: "投稿を開く" }).click();
  await until(() => page.url().includes(`/thread/${second.id}`), "「投稿を開く」でスレッドが開かない");
  await page.getByLabel("戻る").filter({ visible: true }).first().click();
  await page.getByRole("button", { name: "一覧に戻る" }).click();
  await until(async () => (await page.getByRole("radio", { name: "表示モード：タイムライン" }).first().getAttribute("aria-checked")) === "true", "「一覧に戻る」でタイムラインに戻らない");
  await until(() => visible(page, "RPG の二つ目の投稿"), "タイムラインに戻っても投稿が出ない");
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("表示モード・朝刊（初期オフ）：きのう（日本時間）の投稿だけを紙面に。反応のいちばん多い投稿が一面の大見出し、今日の投稿は載らない。押すとスレッド", async () => {
  const me = user("e2e-mode-news-me");
  const friend = user("e2e-mode-news-friend");
  const fans = [user("e2e-mode-news-fan1"), user("e2e-mode-news-fan2")];
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  const local = now() + 9 * 3600;
  const todayStart = local - (local % 86400) - 9 * 3600;
  const start = todayStart - 86400;
  const top = await publish(friend, { kind: 1, created_at: start + 3600, content: "朝刊の一面になる投稿\n本文の続き" });
  await publish(friend, { kind: 1, created_at: start + 7200, content: "朝刊の小さな記事" });
  await publish(friend, { kind: 1, created_at: Math.max(todayStart + 1, now() - 30), content: "今日の投稿は載らない" });
  for (const f of fans) await publish(f, { kind: 7, content: "+", tags: [["e", top.id], ["p", friend.pk]] });
  const page = await open(me, { play: { modeNewspaper: true } });
  await until(() => visible(page, "今日の投稿は載らない"), "ホームに投稿が出ない", 20_000);
  await pickViewMode(page, "朝刊モード");
  await until(() => visible(page, "のろし新聞"), "題字が出ない", 15_000);
  const front = page.getByTestId("mode-newspaper-front").filter({ visible: true });
  await until(async () => /^朝刊の一面になる投稿/.test((await front.first().innerText().catch(() => "")).trim()), "反応の多い投稿が一面に来ない", 20_000);
  await until(async () => (await page.getByTestId("mode-newspaper-article").filter({ visible: true }).count()) === 1, "残りの記事が段に並ばない", 10_000);
  if (await visible(page, "今日の投稿は載らない")) throw new Error("朝刊に今日の投稿が載っている");
  await shotIf(page, "mode-newspaper");
  await front.first().click();
  await until(() => page.url().includes(`/thread/${top.id}`), "一面を押しても、その投稿のスレッドが開かない");
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});
