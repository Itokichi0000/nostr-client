// 反応と通知の演出（react4）───────────────────────────────
import { finalizeEvent } from "nostr-tools";
import { fakeBolt11 } from "../../fake-bolt11.mjs";
import { BASE, RELAY, contacts, fakeWallet, goInApp, lnProfile, lnurlMock, note, noteMenuItem, now, open, profile, publish, query, shotIf, sleep, test, turnOnPlay, until, user, visible } from "../harness.mjs";

/** 自分の投稿へのリアクション（kind 7） */
const react4Like = (from, target, content = "+", extra = [], ago = 0) => publish(from, { kind: 7, created_at: now() - ago, content, tags: [["e", target.id], ["p", target.pubkey], ...extra] });
/** Zap の受領（kind 9735）。投稿・瓶（e）への Zap。comment はひとこと */
function react4Zap(from, to, eventId, sats, comment = "") {
  const request = finalizeEvent({ kind: 9734, created_at: now(), content: comment, tags: [["p", to.pk], ["e", eventId], ["amount", String(sats * 1000)]] }, from.sk);
  return publish(from, { kind: 9735, tags: [["p", to.pk], ["e", eventId], ["bolt11", fakeBolt11(sats)], ["description", JSON.stringify(request)]] });
}

test("反応・燃える投稿（初期オン）：反応の数でくすぶり中・のろし中・大炎上の段階が出る。オフにすると前からの「のろし中」だけ", async () => {
  const me = user("e2e-burn-me");
  const author = user("e2e-burn-author");
  const fan = user("e2e-burn-fan");
  await Promise.all([profile(author), profile(fan)]);
  await contacts(me, [author]);
  const small = await note(author, "くすぶる投稿", 300);
  const mid = await note(author, "のろしの投稿", 200);
  const big = await note(author, "大炎上の投稿", 100);
  for (let i = 0; i < 7; i++) await react4Like(fan, small, "+", [], i); // 時刻をずらす（同じ中身・同じ時刻だと同じ id になる）
  for (let i = 0; i < 12; i++) await react4Like(fan, mid, "+", [], i); // 時刻をずらす（同じ中身・同じ時刻だと同じ id になる）
  for (let i = 0; i < 34; i++) await react4Like(fan, big, "+", [], i); // 時刻をずらす（同じ中身・同じ時刻だと同じ id になる）
  const page = await open(me);
  await until(() => visible(page, "大炎上の投稿"), "投稿が出ない", 20_000);
  const level = (n) => page.getByTestId(`burn-level-${n}`).filter({ visible: true });
  await until(async () => (await level(1).count()) === 1 && (await level(2).count()) === 1 && (await level(3).count()) === 1, "3 つの段階（くすぶり中・のろし中・大炎上）が出ない", 20_000);
  if (!(await visible(page, /^大炎上 · 3\d 件の反応$/))) throw new Error("大炎上の札の文が違う");
  if (!(await visible(page, /^くすぶり中 · [5-9] 件の反応$/))) throw new Error("くすぶり中の札の文が違う");
  // 一覧の行の札に、ずっと動くもの（CSS のアニメーション）を置かない
  const anim = await page.evaluate(() => [...document.querySelectorAll('[data-testid^="burn-level-"]')].some((el) => getComputedStyle(el).animationName !== "none"));
  if (anim) throw new Error("炎の段階の札が動き続けている");
  await shotIf(page, "react4-burning");
  // オフ：前からの「のろし中」（3 時間で 10 件から）だけ
  await turnOnPlay(page, { burningPosts: false });
  await until(() => visible(page, "大炎上の投稿"), "投稿が出ない（オフ）", 20_000);
  await until(async () => (await level(2).count()) === 2, "オフにしたのに、のろし中が 2 つにならない", 20_000);
  if ((await level(1).count()) + (await level(3).count()) > 0) throw new Error("オフにしたのに、くすぶり中・大炎上が出ている");
  return page;
});

test("反応・リアクションの雨（初期オフ）：開いているあいだに自分の投稿へ届いた絵文字が降る。オフなら降らない", async () => {
  const me = user("e2e-rain-me");
  const fan = user("e2e-rain-fan");
  await profile(fan);
  const mine = await note(me, "雨をふらせて", 120);
  const page = await open(me);
  await page.evaluate(() => (window.__noroshiFx = []));
  await sleep(2500);
  await react4Like(fan, mine, "🔥");
  await sleep(3500);
  if ((await page.evaluate(() => window.__noroshiFx)).includes("emojiRain")) throw new Error("オフなのに、リアクションの雨が降った");
  await turnOnPlay(page, { reactionRain: true });
  await page.evaluate(() => (window.__noroshiFx = []));
  await sleep(2500);
  await react4Like(fan, mine, "🎉");
  await react4Like(user("e2e-rain-fan2"), mine, "+");
  await until(async () => (await page.evaluate(() => window.__noroshiFx)).includes("emojiRain"), "リアクションが届いても、雨が降らない", 15_000);
  // 2 つは 1 回にまとめる。降るのは届いた絵文字（+ はハート）
  const glyphs = await page.getByTestId("fx-particle").allTextContents();
  if (!glyphs.some((g) => g.includes("🎉")) || !glyphs.some((g) => g.includes("❤️"))) throw new Error(`降る絵文字が違う（${[...new Set(glyphs)].join(" ")}）`);
  if ((await page.evaluate(() => window.__noroshiFx.filter((k) => k === "emojiRain").length)) !== 1) throw new Error("まとめて届いたのに、2 回降った");
  // 昔のリアクション（開く前のもの）では降らない
  await shotIf(page, "react4-rain");
  return page;
});

test("反応・Zap コメントの吹き出し（初期オン）：スレッドの投稿の下に、Zap のひとことと額が並ぶ。ひとことのない Zap は出さない。あとから届いたものも加わる", async () => {
  const me = user("e2e-zbub-me");
  const author = user("e2e-zbub-author");
  const fan = user("e2e-zbub-fan");
  const quiet = user("e2e-zbub-quiet");
  await Promise.all([profile(author), profile(fan), profile(quiet)]);
  const post = await note(author, "吹き出しを見て", 300);
  await react4Zap(fan, author, post.id, 2100, "おめでとう！");
  await react4Zap(quiet, author, post.id, 500, "");
  const page = await open(me);
  await goInApp(page, `/thread/${post.id}`);
  await until(() => visible(page, "吹き出しを見て"), "投稿が出ない", 15_000);
  const bubbles = page.getByTestId("zap-bubble").filter({ visible: true });
  await until(async () => (await bubbles.count()) === 1, "Zap のひとことの吹き出しが出ない", 15_000);
  // 名前はプロフィールが届いてから出る
  await until(async () => /e2e-zbub-fan から ⚡ 2,100 sats：おめでとう！/.test((await bubbles.first().getAttribute("aria-label")) ?? ""), "吹き出しの中身（名前・額・ひとこと）が違う", 10_000);
  // あとから届いた Zap も加わる（新しい順）
  await react4Zap(quiet, author, post.id, 21, "ナイス");
  await until(async () => (await bubbles.count()) === 2, "あとから届いた Zap のひとことが加わらない", 15_000);
  if (!/ナイス/.test((await bubbles.first().getAttribute("aria-label")) ?? "")) throw new Error("新しい吹き出しが上に来ない");
  await shotIf(page, "react4-zap-bubbles");
  await turnOnPlay(page, { zapBubbles: false });
  await goInApp(page, `/thread/${post.id}`);
  await until(() => visible(page, "吹き出しを見て"), "投稿が出ない（オフ）", 15_000);
  await sleep(2500);
  if ((await page.getByTestId("zap-bubble").count()) > 0) throw new Error("オフなのに、Zap の吹き出しが出た");
  return page;
});

test("反応・連打リアクション（初期オフ）：「⋯」→「そのほか」→「連打する」で押した回数を 1 つの kind 7 に noroshi-count で付けて送り、札に ×N が出る", async () => {
  const me = user("e2e-rapid-me");
  const author = user("e2e-rapid-author");
  const fan = user("e2e-rapid-fan");
  await Promise.all([profile(author), profile(fan)]);
  await contacts(me, [author]);
  const post = await note(author, "連打してね", 120);
  // ほかの人の連打（30 回）
  await react4Like(fan, post, "+", [["noroshi-count", "30"]]);
  const page = await open(me);
  await until(() => visible(page, "連打してね"), "投稿が出ない", 15_000);
  // 初期オフ：メニューに出ない・×N も出ない
  await page.getByLabel("その他の操作").filter({ visible: true }).first().click();
  await page.getByText("そのほか…", { exact: true }).filter({ visible: true }).first().click();
  await sleep(500);
  if (await visible(page, "連打する")) throw new Error("オフなのに「連打する」がある");
  if ((await page.getByTestId("rapid-mark").count()) > 0) throw new Error("オフなのに ×N が出ている");
  await page.keyboard.press("Escape");
  await turnOnPlay(page, { rapidReact: true });
  await until(() => visible(page, "連打してね"), "投稿が出ない（オン）", 15_000);
  await until(async () => (await page.getByTestId("rapid-mark").filter({ visible: true }).first().textContent().catch(() => "")) === "×30", "ほかの人の連打（×30）が札に出ない", 15_000);
  await noteMenuItem(page, "連打する", true);
  const pad = page.getByTestId("rapid-pad").filter({ visible: true }).first();
  await pad.waitFor({ timeout: 8000 });
  for (let i = 0; i < 7; i++) await pad.click();
  await until(async () => (await page.getByTestId("rapid-count").filter({ visible: true }).first().textContent()) === "×7", "押した回数が数えられない", 5000);
  await shotIf(page, "react4-rapid-pad");
  await page.getByRole("button", { name: "7 回ぶん送る" }).click();
  await until(async () => (await query({ kinds: [7], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "noroshi-count" && t[1] === "7")), "noroshi-count の付いたリアクションが届かない", 20_000);
  const sent = (await query({ kinds: [7], authors: [me.pk] })).filter((e) => e.tags.some((t) => t[0] === "e" && t[1] === post.id));
  if (sent.length !== 1) throw new Error(`連打が 1 つのリアクションにまとまっていない（${sent.length} 件）`);
  if (sent[0].content !== "+") throw new Error(`中身が違う（${sent[0].content}）`);
  await until(async () => (await page.getByTestId("rapid-mark").filter({ visible: true }).first().textContent().catch(() => "")) === "×37", "自分の連打が札の ×N に足されない", 10_000);
  return page;
});

test("反応・合いの手（初期オン）：リアクションを選ぶところに文字の並びが出て、押すとその文字で kind 7 を送る。並びは設定で変えられる", async () => {
  const me = user("e2e-chime-me");
  const author = user("e2e-chime-author");
  await profile(author);
  await contacts(me, [author]);
  const post = await note(author, "合いの手してね", 120);
  const page = await open(me);
  await until(() => visible(page, "合いの手してね"), "投稿が出ない", 15_000);
  await page.getByLabel(/^リアクション \d+件。押すと絵文字/).filter({ visible: true }).first().click();
  const chime = page.getByRole("button", { name: "合いの手「わかる」を送る" });
  await until(async () => (await chime.count()) > 0, "合いの手の並びが出ない", 8000);
  await shotIf(page, "react4-chime");
  await chime.click();
  await until(async () => (await query({ kinds: [7], authors: [me.pk] })).some((e) => e.content === "わかる" && e.tags.some((t) => t[0] === "e" && t[1] === post.id)), "合いの手の文字のリアクションが届かない", 20_000);
  // 「最近」の絵文字には入れない
  const recent = await page.evaluate(() => JSON.parse(localStorage.getItem("sats-os-nostr.prefs") ?? "{}").state?.recentEmojis ?? []);
  if (JSON.stringify(recent).includes("わかる")) throw new Error("合いの手が「最近」の絵文字に入った");
  // 設定で変えた並び
  const page2 = await open(me, { playOpts: { chimeIn: { list: ["それだ", "すごい", ""] } } });
  await until(() => visible(page2, "合いの手してね"), "投稿が出ない（2）", 15_000);
  await page2.getByLabel(/^リアクション \d+件。押すと絵文字/).filter({ visible: true }).first().click();
  await until(async () => (await page2.getByRole("button", { name: "合いの手「それだ」を送る" }).count()) > 0, "設定で変えた合いの手が出ない", 8000);
  if ((await page2.getByRole("button", { name: "合いの手「わかる」を送る" }).count()) > 0) throw new Error("変えたのに、はじめの並びが出ている");
  await page2.context().close();
  return page;
});

test("反応・伝書鳩（初期オフ）：開いているあいだに返信が届くと、画面の端から鳩が飛んでくる（続けては飛ばない）", async () => {
  const me = user("e2e-pigeon-me");
  const friend = user("e2e-pigeon-friend");
  await profile(friend);
  const mine = await note(me, "返事を待っています", 120);
  const page = await open(me, { play: { pigeon: true } });
  await page.evaluate(() => (window.__noroshiFx = []));
  await sleep(2500);
  await publish(friend, { kind: 1, content: "お返事です", tags: [["e", mine.id, "", "root"], ["p", me.pk]] });
  await until(async () => (await page.evaluate(() => window.__noroshiFx)).includes("pigeon"), "返信が届いても、鳩が飛んでこない", 15_000);
  const glyphs = await page.getByTestId("fx-particle").allTextContents();
  if (!glyphs.some((g) => g.includes("🕊️"))) throw new Error(`飛んでくるのが鳩でない（${glyphs.join(" ")}）`);
  await shotIf(page, "react4-pigeon");
  await publish(friend, { kind: 1, content: "もう 1 つ", tags: [["e", mine.id, "", "root"], ["p", me.pk]] });
  await sleep(2500);
  if ((await page.evaluate(() => window.__noroshiFx.filter((k) => k === "pigeon").length)) !== 1) throw new Error("続けて届いた返信で、鳩が 2 羽飛んだ");
  return page;
});

test("反応・Zap の着信音と振動（初期オン）：受け取った額で震え方が 3 段階（3・7・9 回）、大きいとコインの音も。オフならいつもの通知の音", async () => {
  const me = user("e2e-chime-zap-me");
  const fan = user("e2e-chime-zap-fan");
  await profile(fan);
  const mine = await note(me, "Zap を待っています", 120);
  const page = await open(me);
  await page.evaluate(() => {
    window.__noroshiFeel = [];
    window.__noroshiSound = [];
  });
  await sleep(2500);
  const feels = () => page.evaluate(() => [...window.__noroshiFeel]);
  const sounds = () => page.evaluate(() => [...window.__noroshiSound]);
  await react4Zap(fan, me, mine.id, 21, "a");
  await until(async () => (await feels()).includes("zap:3"), "21 sats で 3 回のビリビリにならない", 15_000);
  await react4Zap(fan, me, mine.id, 2100, "b");
  await until(async () => (await feels()).includes("zap:7"), "2,100 sats で 7 回のビリビリにならない", 15_000);
  await react4Zap(fan, me, mine.id, 21000, "c");
  await until(async () => (await feels()).includes("zap:9"), "21,000 sats で 9 回のビリビリにならない", 15_000);
  await until(async () => (await sounds()).includes("coin"), "大きな Zap でコインの音が鳴らない", 5000);
  if ((await sounds()).includes("alert")) throw new Error("Zap なのに、いつもの通知の音が鳴った");
  if ((await sounds()).filter((s) => s === "zap").length !== 3) throw new Error(`Zap の音の数が違う（${(await sounds()).join(",")}）`);
  // オフ：いつもの通知の音
  await turnOnPlay(page, { zapChime: false });
  await page.evaluate(() => {
    window.__noroshiFeel = [];
    window.__noroshiSound = [];
  });
  await sleep(2500);
  await react4Zap(fan, me, mine.id, 21000, "d");
  await until(async () => (await sounds()).includes("alert"), "オフにしたのに、いつもの通知の音にならない", 15_000);
  if ((await feels()).some((f) => f.startsWith("zap:"))) throw new Error("オフなのに、Zap のビリビリが出た");
  return page;
});

test("反応・今日の焚き火（初期オン）：メニューの遊び場から開け、その日に届いた反応・Zap が 1 枚のカードに出る。オフなら「オフになっています」", async () => {
  const me = user("e2e-daily-me");
  const fan = user("e2e-daily-fan");
  await profile(fan);
  const mine = await note(me, "今日の投稿", 120);
  const page = await open(me);
  await sleep(2500);
  await react4Like(fan, mine, "+");
  await react4Zap(fan, me, mine.id, 210, "おつかれ");
  await sleep(1500);
  await goInApp(page, "/me");
  const item = page.getByRole("button", { name: /^今日の焚き火/ }).filter({ visible: true }).first();
  await until(async () => (await item.count()) > 0, "メニューに今日の焚き火が出ない", 15_000);
  await item.click();
  const card = page.getByTestId("daily-fire-card").filter({ visible: true }).first();
  await until(async () => /反応 1、返信 0、もらった Zap 210 sats/.test((await card.getAttribute("aria-label").catch(() => "")) ?? ""), "その日の反応・Zap がカードに出ない", 15_000);
  if (!(await visible(page, "1 回 · 210 sats"))) throw new Error("もらった Zap の行が出ない");
  if ((await page.getByTestId(/^daily-fire-heat-[1-4]$/).count()) === 0) throw new Error("火の絵が出ない");
  await shotIf(page, "react4-daily-fire");
  // 前の日へ（数はない）
  await page.getByRole("button", { name: "前の日" }).click();
  await until(async () => (await page.getByTestId("daily-fire-heat-0").count()) > 0, "前の日に移れない", 5000);
  await turnOnPlay(page, { dailyFire: false });
  await goInApp(page, "/daily-fire");
  await until(() => visible(page, "今日の焚き火はオフになっています"), "オフなのに、今日の焚き火の画面が出る", 10_000);
  return page;
});

test("反応・割り勘 Zap（初期オフ）：Zap の画面から人を足して割合を決め、だれにいくらかを確かめてから、1 人ずつ払う", async () => {
  const me = user("e2e-wari-me");
  const author = user("e2e-wari-author");
  const friend = user("e2e-wari-friend");
  const provider = user("e2e-wari-ln");
  await profile(me);
  await lnProfile(author, "author@ln.example.com");
  await lnProfile(friend, "friend@ln.example.com");
  await contacts(me, [author, friend]);
  const post = await note(author, "割り勘してね", 60);
  const wallet = fakeWallet();
  await wallet.start();
  const page = await open(me, { play: { splitZap: true } });
  const ln = await lnurlMock(page, { domain: "ln.example.com", provider });
  wallet.onAsk = (method, params) => {
    if (method !== "pay_invoice") return;
    const inv = ln.invoices.find((i) => i.pr === params.invoice);
    if (inv) wallet.preimages.set(params.invoice, inv.preimage);
  };
  await page.goto(`${BASE}/settings?section=wallet`);
  await page.getByLabel("NWC 接続文字列").fill(wallet.uri);
  await page.getByRole("button", { name: "つなぐ", exact: true }).click();
  await until(() => visible(page, "e2e wallet"), "ウォレットにつながらない", 20_000);
  await goInApp(page, `/zap?event=${post.id}`);
  const link = page.getByRole("button", { name: "割り勘で送る（ほかの人にも分ける）" });
  await until(async () => (await link.count()) > 0, "Zap の画面に割り勘の入り口がない", 15_000);
  await link.click();
  await page.getByLabel("合計の額（sats）").waitFor({ timeout: 10_000 });
  await page.getByLabel("合計の額（sats）").fill("101");
  await page.getByLabel("割り勘のひとこと").fill("みんなで");
  await page.getByRole("button", { name: "分ける人を足す" }).click();
  await until(() => visible(page, "割り勘で分ける人を選ぶ"), "分ける人を選ぶ画面が出ない");
  await page.getByRole("checkbox", { name: friend.name }).click();
  await page.getByText("1 人を足す").click();
  // 1 人目は 51、2 人目は 50（足すと 101）
  await until(async () => (await page.getByLabel("e2e-wari-author に 51 sats").count()) > 0 && (await page.getByLabel("e2e-wari-friend に 50 sats").count()) > 0, "割り勘の額が出ない", 8000);
  await page.getByRole("button", { name: "e2e-wari-friend の割合を増やす" }).click();
  // 1 : 2 → 34 と 67
  await until(async () => (await page.getByLabel("e2e-wari-friend に 67 sats").count()) > 0, "割合を変えても額が変わらない", 5000);
  await shotIf(page, "react4-split-zap");
  await page.getByRole("button", { name: "101 sats を割り勘で送る" }).click();
  await until(() => visible(page, "⚡ 2 人に合わせて 101 sats を送りました"), "割り勘 Zap を送れない", 40_000);
  // 送る前に、だれにいくらかを確かめた
  const ask = page.dialogs.find((d) => d.includes("割り勘で 101 sats を送りますか？"));
  if (!ask || !ask.includes("e2e-wari-author：34 sats") || !ask.includes("e2e-wari-friend：67 sats")) throw new Error(`確かめの文が違う（${ask}）`);
  const sats = ln.invoices.map((i) => i.msat / 1000).sort((a, b) => a - b);
  if (JSON.stringify(sats) !== "[34,67]") throw new Error(`請求書の額が違う（${sats}）`);
  const toAuthor = ln.invoices.find((i) => i.msat === 34000);
  if (toAuthor.request.tags.find((t) => t[0] === "e")?.[1] !== post.id) throw new Error("1 人目（もとの相手）への Zap が投稿への Zap になっていない");
  if (ln.invoices.some((i) => i.request.content !== "みんなで")) throw new Error("ひとことが Zap に入っていない");
  if (wallet.asks.filter((a) => a.method === "pay_invoice").length !== 2) throw new Error("2 人ぶん払っていない");
  wallet.close();
  return page;
});

test("反応・投げ銭の瓶（初期オフ）：自分のプロフィールに瓶（NIP-75 の kind 9041）を置き、瓶への Zap がたまる（同じリクエストは 1 回）。しまえる", async () => {
  const me = user("e2e-jar-me");
  const fan = user("e2e-jar-fan");
  await profile(me);
  await profile(fan);
  const page = await open(me, { play: { zapJar: true } });
  await goInApp(page, `/user/${me.pk}`);
  const put = page.getByRole("button", { name: "瓶を置く", exact: true }).filter({ visible: true }).first();
  await until(async () => (await put.count()) > 0, "自分のプロフィールに「瓶を置く」が出ない", 20_000);
  await put.click();
  await page.getByLabel("瓶の題").waitFor({ timeout: 10_000 });
  await page.getByLabel("瓶の題").fill("新しいマイク");
  await page.getByLabel("目標の額（sats）").fill("1000");
  await page.getByRole("button", { name: "1 週間" }).click();
  await page.getByRole("button", { name: "瓶を置く", exact: true }).filter({ visible: true }).last().click();
  await until(async () => (await query({ kinds: [9041], authors: [me.pk] })).length > 0, "瓶（kind 9041）が届かない", 20_000);
  const goal = (await query({ kinds: [9041], authors: [me.pk] }))[0];
  const tag = (n) => goal.tags.find((t) => t[0] === n);
  if (goal.content !== "新しいマイク" || tag("amount")?.[1] !== "1000000" || !tag("relays") || tag("relays").length < 2) throw new Error(`瓶のイベントの形が違う（${JSON.stringify(goal)}）`);
  if (Math.abs(Number(tag("closed_at")?.[1]) - (now() + 7 * 86400)) > 120) throw new Error("締め切り（closed_at）が 1 週間後でない");
  await goInApp(page, `/user/${me.pk}`);
  const raised = page.getByTestId("zap-jar-raised").filter({ visible: true }).first();
  await until(async () => (await raised.textContent().catch(() => "")) === "0 / 1,000 sats（0%）", "瓶のカードが出ない", 20_000);
  // 瓶への Zap（同じ Zap リクエストを包み直した受領は 1 回だけ数える）
  const request = finalizeEvent({ kind: 9734, created_at: now(), content: "がんばれ", tags: [["p", me.pk], ["e", goal.id], ["amount", "300000"]] }, fan.sk);
  const receipt = { kind: 9735, tags: [["p", me.pk], ["e", goal.id], ["bolt11", fakeBolt11(300)], ["description", JSON.stringify(request)]] };
  await publish(fan, receipt);
  await publish(fan, { ...receipt, created_at: now() + 1 });
  await until(async () => (await raised.textContent().catch(() => "")) === "300 / 1,000 sats（30%）", "瓶への Zap がたまらない（同じリクエストを 2 回数えていないか）", 20_000);
  await shotIf(page, "react4-jar");
  // ほかの人のプロフィールからも見える
  const other = await open(fan, { play: { zapJar: true } });
  await goInApp(other, `/user/${me.pk}`);
  await until(async () => (await other.getByTestId("zap-jar-raised").filter({ visible: true }).first().textContent().catch(() => "")) === "300 / 1,000 sats（30%）", "ほかの人のプロフィールで瓶が見えない", 20_000);
  if ((await other.getByRole("button", { name: "瓶をしまう" }).count()) > 0) throw new Error("ほかの人の瓶に「瓶をしまう」が出ている");
  await other.context().close();
  // しまう（NIP-09 の削除依頼。確かめのダイアログは自動で受ける）
  await page.getByRole("button", { name: "瓶をしまう" }).filter({ visible: true }).first().click();
  await until(async () => (await query({ kinds: [5], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "e" && t[1] === goal.id)), "瓶を消す依頼が届かない", 20_000);
  await until(async () => (await page.getByRole("button", { name: "瓶を置く", exact: true }).filter({ visible: true }).count()) > 0, "しまっても、瓶のカードが残る", 20_000);
  return page;
});

/** group9：部屋（NIP-29）の準備。host がリレーの代わりに部屋の一覧（39000・39001・39002・39003）を出す */
async function g9Room(id, { admins = [], members = [], roles } = {}) {
  const host = user(`e2e-g9-${id}-relay`);
  await publish(host, { kind: 39000, content: "", tags: [["d", id], ["name", `部屋 ${id}`], ["public"], ["open"]] });
  await publish(host, { kind: 39001, content: "", tags: [["d", id], ...admins.map((u) => ["p", u.pk, "admin"])] });
  await publish(host, { kind: 39002, content: "", tags: [["d", id], ...[...admins, ...members].map((u) => ["p", u.pk])] });
  if (roles) await publish(host, { kind: 39003, content: "", tags: [["d", id], ...roles.map((r) => ["role", r])] });
  return host;
}

/** 部屋の発言の行の中のボタン（ラベル）を、発言の文から探す */
const g9RowButton = (page, text, label) =>
  page.getByText(text, { exact: true }).locator(`xpath=ancestor::div[.//*[@aria-label='${label}']][1]`).getByLabel(label, { exact: true }).first();

test("グループ（NIP-29）：管理者は発言をピン留めでき（kind 9010）、部屋の上にピン留めの帯が出る。メンバーには管理のメニューを出さない", async () => {
  const me = user("e2e-g9-pin-me");
  const friend = user("e2e-g9-pin-friend");
  await profile(friend);
  await g9Room("g9pin", { admins: [me], members: [friend] });
  const msg = await publish(friend, { kind: 9, created_at: now() - 60, content: "集合は 19 時です", tags: [["h", "g9pin"]] });
  await publish(friend, { kind: 9, created_at: now() - 30, content: "ふつうの雑談", tags: [["h", "g9pin"]] });
  const page = await open(me);
  await page.goto(`${BASE}/group/g9pin?relay=${encodeURIComponent(RELAY)}`);
  await until(() => visible(page, "集合は 19 時です"), "部屋の発言が出ない", 15_000);
  if ((await page.getByLabel(/^ピン留め：/).count()) > 0) throw new Error("ピン留めする前から帯が出ている");
  await g9RowButton(page, "集合は 19 時です", "管理のメニュー").click();
  await page.getByText("ピン留めする", { exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await query({ kinds: [9010], authors: [me.pk], "#h": ["g9pin"] })).some((e) => e.tags.some((t) => t[0] === "e" && t[1] === msg.id)), "ピン留めの一覧（kind 9010、h と e）が届かない", 15_000);
  if (!page.dialogs.some((d) => d.includes("この発言をピン留めしますか"))) throw new Error("ピン留めする前に確かめていない");
  await until(async () => (await page.getByLabel("ピン留め：集合は 19 時です").count()) > 0, "部屋の上にピン留めの帯が出ない", 15_000);
  // リレーが作り直した 39005 からも読める（開き直しても帯が出る）
  await until(async () => (await query({ kinds: [39005], "#d": ["g9pin"] })).length > 0, "テスト用リレーが 39005 を作り直さない", 10_000);
  await page.goto(`${BASE}/group/g9pin?relay=${encodeURIComponent(RELAY)}`);
  await until(async () => (await page.getByLabel("ピン留め：集合は 19 時です").count()) > 0, "開き直すとピン留めの帯が出ない（39005 を読んでいない）", 15_000);
  // メンバー（管理者でない人）の画面：帯は出るが、管理のメニューは出さない
  const other = await open(friend);
  await other.goto(`${BASE}/group/g9pin?relay=${encodeURIComponent(RELAY)}`);
  await until(() => visible(other, "集合は 19 時です"), "メンバーの画面に発言が出ない", 15_000);
  await until(async () => (await other.getByLabel(/^ピン留め：/).count()) > 0, "メンバーの画面にピン留めの帯が出ない", 15_000);
  if ((await other.getByLabel("管理のメニュー").count()) > 0) throw new Error("管理者でない人に管理のメニューを出している");
  await other.close();
  return page;
});

test("グループ（NIP-29）：管理者は発言を消し（kind 9005）、役を付け（kind 9000）、人を外せる（kind 9001）。どれも確かめてから送る", async () => {
  const me = user("e2e-g9-mod-me");
  const friend = user("e2e-g9-mod-friend");
  const troll = user("e2e-g9-mod-troll");
  await profile(friend);
  await profile(troll);
  await g9Room("g9mod", { admins: [me], members: [friend, troll], roles: ["admin", "moderator"] });
  await publish(friend, { kind: 9, created_at: now() - 90, content: "よろしくお願いします", tags: [["h", "g9mod"]] });
  await publish(troll, { kind: 9, created_at: now() - 60, content: "荒らしの書き込み 1", tags: [["h", "g9mod"]] });
  const spam = await publish(troll, { kind: 9, created_at: now() - 30, content: "荒らしの書き込み 2", tags: [["h", "g9mod"]] });
  const page = await open(me);
  await page.goto(`${BASE}/group/g9mod?relay=${encodeURIComponent(RELAY)}`);
  await until(() => visible(page, "荒らしの書き込み 2"), "部屋の発言が出ない", 15_000);
  // 消す
  await g9RowButton(page, "荒らしの書き込み 2", "管理のメニュー").click();
  await page.getByText("発言を消す（管理者）", { exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await query({ kinds: [9005], authors: [me.pk], "#h": ["g9mod"] })).some((e) => e.tags.some((t) => t[0] === "e" && t[1] === spam.id)), "発言を消す（kind 9005、h と e）が届かない", 15_000);
  if (!page.dialogs.some((d) => d.includes("この発言を消しますか"))) throw new Error("消す前に確かめていない");
  await until(async () => !(await visible(page, "荒らしの書き込み 2")), "消した発言が画面に残っている", 15_000);
  // 役を付ける（部屋の役の一覧 39003 から選ぶ）
  await g9RowButton(page, "よろしくお願いします", "管理のメニュー").click();
  await page.getByText("役を付ける…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("moderator", { exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await query({ kinds: [9000], authors: [me.pk], "#h": ["g9mod"] })).some((e) => e.tags.some((t) => t[0] === "p" && t[1] === friend.pk && t[2] === "moderator")), "役を付ける（kind 9000、p と役）が届かない", 15_000);
  if (!page.dialogs.some((d) => d.includes("moderator"))) throw new Error("役を付ける前に確かめていない");
  // 人を外す
  await g9RowButton(page, "荒らしの書き込み 1", "管理のメニュー").click();
  await page.getByText("この人を部屋から外す", { exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await query({ kinds: [9001], authors: [me.pk], "#h": ["g9mod"] })).some((e) => e.tags.some((t) => t[0] === "p" && t[1] === troll.pk)), "人を外す（kind 9001、p）が届かない", 15_000);
  // テスト用リレーがメンバーの一覧（39002）・管理者の一覧（39001）を作り直す
  await until(
    async () => {
      const members = (await query({ kinds: [39002], "#d": ["g9mod"] })).sort((a, b) => b.created_at - a.created_at)[0];
      const admins = (await query({ kinds: [39001], "#d": ["g9mod"] })).sort((a, b) => b.created_at - a.created_at)[0];
      return !!members && !members.tags.some((t) => t[1] === troll.pk) && !!admins?.tags.some((t) => t[1] === friend.pk && t[2] === "moderator");
    },
    "テスト用リレーが、外した人・付けた役を部屋の一覧に入れない",
    10_000,
  );
  return page;
});

test("グループ（NIP-29）：部屋で使われたカスタム絵文字（NIP-30）を、リアクションのピッカーの先頭に出し、選ぶと emoji タグ付きで送る", async () => {
  const me = user("e2e-g9-emoji-me");
  const friend = user("e2e-g9-emoji-friend");
  await profile(friend);
  await g9Room("g9emoji", { members: [me, friend] });
  const msg = await publish(friend, { kind: 9, created_at: now() - 60, content: "おつかれさま", tags: [["h", "g9emoji"], ["emoji", "g9neko", "https://example.com/g9neko.png"]] });
  // ほかの部屋の絵文字・http の絵文字は出さない
  await publish(friend, { kind: 9, created_at: now() - 50, content: "よその部屋", tags: [["h", "elsewhere"], ["emoji", "g9other", "https://example.com/other.png"]] });
  await publish(friend, { kind: 9, created_at: now() - 40, content: "古い書き方", tags: [["h", "g9emoji"], ["emoji", "g9http", "http://example.com/http.png"]] });
  const page = await open(me);
  await page.goto(`${BASE}/group/g9emoji?relay=${encodeURIComponent(RELAY)}`);
  await until(() => visible(page, "おつかれさま"), "部屋の発言が出ない", 15_000);
  await g9RowButton(page, "おつかれさま", "リアクションを選ぶ").click();
  await until(async () => (await page.getByLabel("この部屋の絵文字（たたむ）").count()) > 0, "ピッカーに「この部屋の絵文字」が出ない", 10_000);
  const lead = await page.getByLabel("この部屋の絵文字（たたむ）").first().boundingBox();
  const moji = await page.getByLabel("文字スタンプ（たたむ）").first().boundingBox();
  if (!lead || !moji || lead.y > moji.y) throw new Error("部屋の絵文字がピッカーの先頭にない");
  if ((await page.getByLabel(":g9other:").count()) > 0 || (await page.getByLabel(":g9http:").count()) > 0) throw new Error("ほかの部屋・http の絵文字を出している");
  await page.getByLabel(":g9neko:").first().click();
  await until(
    async () =>
      (await query({ kinds: [7], authors: [me.pk], "#h": ["g9emoji"] })).some(
        (e) => e.content === ":g9neko:" && e.tags.some((t) => t[0] === "emoji" && t[1] === "g9neko" && t[2] === "https://example.com/g9neko.png") && e.tags.some((t) => t[0] === "e" && t[1] === msg.id),
      ),
    "部屋の絵文字のリアクション（kind 7、:name: と emoji タグ）が届かない",
    15_000,
  );
  return page;
});

test("グループ（NIP-29）：部屋の話題（kind 11）を上の札（チャンネル）に並べ、選ぶとその話題の返信だけを出して返信できる", async () => {
  const me = user("e2e-g9-ch-me");
  const friend = user("e2e-g9-ch-friend");
  await profile(friend);
  await g9Room("g9ch", { members: [me, friend] });
  await publish(friend, { kind: 9, created_at: now() - 120, content: "チャットのほうの発言", tags: [["h", "g9ch"]] });
  const topic = await publish(friend, { kind: 11, created_at: now() - 100, content: "薪の話をしよう", tags: [["h", "g9ch"], ["title", "薪のチャンネル"]] });
  await publish(friend, {
    kind: 1111,
    created_at: now() - 80,
    content: "広葉樹がいいよ",
    tags: [["h", "g9ch"], ["E", topic.id, "", friend.pk], ["K", "11"], ["P", friend.pk], ["e", topic.id, "", friend.pk], ["k", "11"], ["p", friend.pk]],
  });
  const page = await open(me);
  await page.goto(`${BASE}/group/g9ch?relay=${encodeURIComponent(RELAY)}`);
  await until(() => visible(page, "チャットのほうの発言"), "部屋の発言が出ない", 15_000);
  await until(async () => (await page.getByRole("tab", { name: "チャンネル：薪のチャンネル" }).count()) > 0, "話題がチャンネルの札に出ない", 15_000);
  await page.getByRole("tab", { name: "チャンネル：薪のチャンネル" }).click();
  await until(() => visible(page, "広葉樹がいいよ"), "チャンネルを選んでも、話題の返信が出ない", 15_000);
  if (await visible(page, "チャットのほうの発言")) throw new Error("チャンネルを選んでも、チャットの発言が出ている");
  await page.getByLabel("話題に返信する").fill("針葉樹もよく燃える");
  await page.getByLabel("返信を送る").click();
  await until(
    async () => (await query({ kinds: [1111], authors: [me.pk], "#h": ["g9ch"] })).some((e) => e.content === "針葉樹もよく燃える" && e.tags.some((t) => t[0] === "E" && t[1] === topic.id)),
    "チャンネルからの返信（kind 1111、h と E）が届かない",
    15_000,
  );
  await until(() => visible(page, "針葉樹もよく燃える"), "送った返信がチャンネルに出ない");
  await page.getByRole("tab", { name: "チャンネル：チャット" }).click();
  await until(() => visible(page, "チャットのほうの発言"), "「チャット」に戻ってもチャットの発言が出ない");
  if ((await page.getByLabel("この部屋の話題（スレッド）を見る").count()) === 0) throw new Error("話題の一覧への入り口がなくなった");
  return page;
});

test("イベント（NIP-52）：月の表示で予定のある日に印が出て、日を押すとその日の予定が出る。前・次の月へ動ける", async () => {
  const me = user("e2e-g9-cal-me");
  const host = user("e2e-g9-cal-host");
  await profile(host);
  await contacts(me, [host]);
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const at15 = Math.floor(new Date(d.getFullYear(), d.getMonth(), 15, 12).getTime() / 1000);
  await publish(host, { kind: 31923, content: "", tags: [["d", "g9a"], ["title", "月なかの勉強会"], ["start", String(at15)], ["end", String(at15 + 3600)]] });
  await publish(host, { kind: 31922, content: "", tags: [["d", "g9b"], ["title", "まる一日の祭り"], ["start", `${d.getFullYear()}-${pad(d.getMonth() + 1)}-20`]] });
  const page = await open(me);
  await page.goto(`${BASE}/events`);
  await page.getByRole("tab", { name: "月の表示" }).click({ timeout: 15_000 });
  await until(async () => (await page.getByLabel("15 日：予定 1 件").count()) > 0, "予定のある日（15 日）に印が出ない", 15_000);
  await until(async () => (await page.getByLabel("20 日：予定 1 件").count()) > 0, "日付の予定（20 日）に印が出ない", 15_000);
  await page.getByLabel("15 日：予定 1 件").click();
  await until(() => visible(page, "月なかの勉強会"), "日を押しても、その日の予定が出ない");
  if (await visible(page, "まる一日の祭り")) throw new Error("ほかの日の予定まで出ている");
  await page.getByLabel("次の月").click();
  await until(async () => (await page.getByLabel("15 日：予定 1 件").count()) === 0, "次の月にも、この月の予定の印が出ている");
  await page.getByLabel("前の月").click();
  await until(async () => (await page.getByLabel("15 日：予定 1 件").count()) > 0, "前の月に戻っても印が出ない");
  return page;
});

test("ライブ（NIP-53）：始まる時刻を 1 日以上過ぎたまま更新のない「予定」の配信は、一覧に残さない", async () => {
  const me = user("e2e-g9-live-me");
  const host = user("e2e-g9-live-host");
  await profile(host);
  await contacts(me, [host]);
  const old = now() - 3 * 86400;
  await publish(host, { kind: 30311, created_at: old, content: "", tags: [["d", "g9old"], ["title", "昔のまま残った予定"], ["status", "planned"], ["starts", String(old + 3600)]] });
  await publish(host, { kind: 30311, content: "", tags: [["d", "g9next"], ["title", "明日の配信の予定"], ["status", "planned"], ["starts", String(now() + 86400)]] });
  const page = await open(me);
  await page.goto(`${BASE}/live`);
  await until(() => visible(page, "明日の配信の予定"), "これからの予定の配信が出ない", 15_000);
  await sleep(800);
  if (await visible(page, "昔のまま残った予定")) throw new Error("昔の予定の配信が、一覧に残っている");
  return page;
});
