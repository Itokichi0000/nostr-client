// Amethyst・お金（ウォレットなしの Zap・ワンタップでつなぐ・名前を出さない Zap・Zap を分ける・もらった Zap・ウォレットの記録）
import path from "node:path";
import { finalizeEvent } from "nostr-tools";
import { fakeBolt11 } from "../../fake-bolt11.mjs";
import { BASE, RELAY, RELAY_PORT, composeTool, contacts, fakeWallet, forge, goInApp, lnProfile, lnurlMock, note, now, open, payableInvoice, profile, publish, query, sleep, test, until, user, visible } from "../harness.mjs";

/** SHOT=フォルダ のとき、この画面を撮って残す（見た目を確かめるため） */
const moneyShot = async (page, name, wait = 600) => {
  if (!process.env.SHOT) return;
  await sleep(wait);
  await page.screenshot({ path: path.join(process.env.SHOT, `money-${name}.png`) });
};

test("Amethyst・お金：ウォレットをつないでいなくても Zap できる（請求書の QR・ウォレットのアプリで払う・コピー。偽の受領では「送りました」にならず、本物の受領で「送りました」）", async () => {
  const me = user("e2e-zapnw-me");
  const friend = user("e2e-zapnw-friend");
  const provider = user("e2e-zapnw-ln");
  await profile(me);
  await lnProfile(friend, "friend@ln.example.com");
  const post = await note(friend, "ウォレットなしで Zap してね", 60);
  const page = await open(me);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
  const ln = await lnurlMock(page, { domain: "ln.example.com", provider });
  await goInApp(page, `/zap?event=${post.id}`);
  await until(() => visible(page, /ウォレットをつないでいません/), "ウォレットがないときの案内が出ない", 15_000);
  await page.getByLabel("金額（sats）").fill("21");
  await page.getByLabel("コメント").fill("いつもありがとう");
  await page.getByRole("button", { name: "Zap する" }).click();
  await until(() => visible(page, "21 sats の請求書"), "請求書が出ない", 25_000);
  if (!(await visible(page, "ウォレットのアプリで払う"))) throw new Error("「ウォレットのアプリで払う」がない");
  if ((await page.getByLabel(/^請求書の QR コード/).count()) === 0) throw new Error("請求書の QR コードがない");
  await moneyShot(page, "invoice");
  // 頼んだ金額・宛先の Zap のリクエストを、自分の鍵で署名している
  const inv = ln.invoices[0];
  if (!inv || inv.msat !== 21_000) throw new Error(`頼んだ金額が違う：${inv?.msat}`);
  const tag = (name) => inv.request.tags.find((t) => t[0] === name)?.[1];
  if (inv.request.kind !== 9734 || inv.request.pubkey !== me.pk || tag("e") !== post.id || tag("p") !== friend.pk || inv.request.content !== "いつもありがとう")
    throw new Error(`Zap のリクエストがおかしい：${JSON.stringify(inv.request)}`);
  if (inv.request.tags.some((t) => t[0] === "anon")) throw new Error("名前を出さないにしていないのに anon が付いた");
  await page.getByRole("button", { name: "請求書をコピー" }).click();
  await until(() => visible(page, "請求書をコピーしました"), "請求書をコピーできない");
  const copied = await page.evaluate(() => navigator.clipboard.readText()).catch(() => "");
  if (copied !== inv.pr) throw new Error("コピーした請求書が違う");
  // ほかの人が書いた受領（中のリクエストは本物）では「送りました」にしない
  await ln.receipt(inv, user("e2e-zapnw-impostor"));
  await sleep(2500);
  if (await visible(page, /送りました/)) throw new Error("ほかの人が書いた受領で「送りました」にした");
  // 相手のサーバーが書いた受領が届くと「送りました」
  await ln.receipt(inv);
  await until(() => visible(page, /送りました/), "本物の受領が届いても「送りました」にならない", 20_000);
  return page;
});

test("Amethyst・お金：投稿の請求書の「払う」は、ウォレットをつないでいなければウォレットのアプリ・コピー・QR コードで払う", async () => {
  const me = user("e2e-invnw-me");
  const friend = user("e2e-invnw-friend");
  await profile(friend);
  const [pr] = payableInvoice(42);
  const post = await note(friend, `この請求書をお願いします ${pr}`, 30);
  const page = await open(me);
  await goInApp(page, `/thread/${post.id}`);
  await until(() => visible(page, "この請求書をお願いします"), "投稿の画面に移れない", 15_000);
  await page.getByRole("button", { name: "払う", exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "42 sats の請求書"), "ウォレットがないのに、払い方のメニューが出ない", 10_000);
  if (!(await visible(page, "ウォレットのアプリで払う")) || !(await visible(page, "請求書をコピー"))) throw new Error("払い方の選びが足りない");
  await moneyShot(page, "pay-elsewhere");
  if (page.dialogs.some((d) => /払いますか/.test(d))) throw new Error("ウォレットがないのに NWC で払う確認を出した");
  return page;
});

test("Amethyst・お金：名前を出さない Zap は、使い捨ての鍵で署名して anon を付ける（つないだウォレットで払う）", async () => {
  const me = user("e2e-zapanon-me");
  const friend = user("e2e-zapanon-friend");
  const provider = user("e2e-zapanon-ln");
  await profile(me);
  await lnProfile(friend, "friend@ln.example.com");
  const post = await note(friend, "名前を出さずに Zap してね", 60);
  const wallet = fakeWallet();
  await wallet.start();
  const page = await open(me);
  const ln = await lnurlMock(page, { domain: "ln.example.com", provider });
  // ウォレットは、LNURL のまねが出した請求書なら払う（preimage を知っている）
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
  await until(() => visible(page, "名前を出さずに送る"), "「名前を出さずに送る」がない", 15_000);
  await moneyShot(page, "zap-wallet");
  await page.getByLabel("金額（sats）").fill("21");
  await page.getByLabel("コメント").fill("だれでしょう");
  await page.getByRole("switch", { name: "名前を出さずに送る" }).click();
  await page.getByRole("button", { name: "Zap する" }).click();
  await until(() => visible(page, "⚡ 21 sats を送りました"), "名前を出さない Zap を払えない", 30_000);
  const inv = ln.invoices[0];
  const { verifyEvent } = await import("nostr-tools/pure");
  if (!inv) throw new Error("請求書を取りに来ていない");
  if (inv.request.pubkey === me.pk) throw new Error("名前を出さない Zap なのに、自分の鍵で署名した");
  if (!inv.request.tags.some((t) => t[0] === "anon" && t.length === 1)) throw new Error(`anon タグがない：${JSON.stringify(inv.request.tags)}`);
  if (!verifyEvent(inv.request)) throw new Error("使い捨ての鍵の署名が正しくない");
  if (inv.request.content !== "だれでしょう" || inv.request.tags.find((t) => t[0] === "e")?.[1] !== post.id) throw new Error("ひとこと・投稿がリクエストに入っていない");
  if (!wallet.asks.some((a) => a.method === "pay_invoice" && a.params.invoice === inv.pr)) throw new Error("ウォレットに払いを頼んでいない");
  wallet.close();
  return page;
});

test("Amethyst・お金：ウォレットのアプリから戻ってきたら（satsosnostr://nwc-connect）つながる。頼んでいない返事は、つなぐ前に聞く", async () => {
  const me = user("e2e-nwcdl-me");
  const wallet = fakeWallet();
  await wallet.start();
  const page = await open(me);
  // 読めない返事
  await page.goto(`${BASE}/nwc-connect?value=${encodeURIComponent("nostr+walletconnect://だめ")}`);
  await until(() => visible(page, "受け取った接続を読み取れませんでした"), "読めない返事を知らせない", 15_000);
  // このアプリから頼んでいない返事（だれかのリンク）：つなぐ前に聞く
  await page.goto(`${BASE}/nwc-connect?value=${encodeURIComponent(wallet.uri)}`);
  await until(() => visible(page, "ウォレットから接続が届きました"), "頼んでいない返事なのに、つなぐ前に聞かない", 15_000);
  await moneyShot(page, "nwc-ask");
  await sleep(1500);
  if (wallet.asks.length > 0) throw new Error("押す前にウォレットにつないだ");
  const secretHex = wallet.uri.match(/secret=([0-9a-f]+)/)[1];
  if (page.url().includes(secretHex)) throw new Error(`接続文字列が URL に残っている：${page.url()}`);
  await page.getByRole("button", { name: "つなぐ", exact: true }).click();
  await until(() => visible(page, "e2e wallet"), "「つなぐ」を押してもつながらない", 20_000);
  // 記録（list_transactions）に答えないウォレットでは、最近の出入りを出さない
  if (await visible(page, "最近の出入り")) throw new Error("記録に答えないウォレットなのに、最近の出入りを出した");

  // このアプリから頼んだ返事（合言葉が合う）：聞かずにつなぐ
  const wallet2 = fakeWallet();
  await wallet2.start();
  const page2 = await open(me);
  const state = "ab".repeat(12);
  await page2.evaluate((s) => localStorage.setItem("noroshi.nwc.pairing", JSON.stringify({ state: s, at: Date.now() })), state);
  // ウォレットによっては、callback（?state=…）のうしろにさらに「?value=」を付ける。それでも読む
  await page2.goto(`${BASE}/nwc-connect?state=${state}?value=${encodeURIComponent(wallet2.uri)}`);
  await until(() => visible(page2, "e2e wallet"), "頼んだ返事なのに、つながらない", 20_000);
  if (await visible(page2, "ウォレットから接続が届きました")) throw new Error("頼んだ返事なのに、つなぐ前に聞いた");
  if (await page2.evaluate(() => localStorage.getItem("noroshi.nwc.pairing"))) throw new Error("使った合言葉が残っている（2 回使える）");
  wallet.close();
  wallet2.close();
  return page2;
});

test("Amethyst・お金：投稿の「Zap を分ける」で人と割合を決めると、zap タグ（NIP-57 付録 G）が付く", async () => {
  const me = user("e2e-split-me");
  const friend = user("e2e-split-friend");
  await profile(me);
  await profile(friend);
  await contacts(me, [friend]);
  const page = await open(me);
  await page.getByLabel("投稿する（のろしを上げる）").filter({ visible: true }).first().click();
  await page.getByLabel("投稿の本文").fill("みんなで分ける投稿");
  await composeTool(page, "Zap を分ける");
  await until(() => visible(page, "Zap を分ける人を選ぶ"), "分ける人を選ぶ画面が出ない");
  await page.getByRole("checkbox", { name: friend.name }).click();
  await page.getByText("1 人と分ける").click();
  await until(() => visible(page, "この投稿への Zap を分けます"), "分ける人と割合が出ない");
  await until(() => visible(page, "50%"), "はじめは同じ割合（50%）で分けない");
  await page.getByRole("button", { name: `${friend.name} の割合を増やす` }).click();
  await until(() => visible(page, "67%"), "割合を増やせない");
  await moneyShot(page, "compose-split");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "みんなで分ける投稿"), "投稿がリレーに届かない", 20_000);
  const sent = (await query({ kinds: [1], authors: [me.pk] })).find((e) => e.content === "みんなで分ける投稿");
  const zaps = sent.tags.filter((t) => t[0] === "zap");
  const of = (pk) => zaps.find((t) => t[1] === pk);
  if (zaps.length !== 2 || of(me.pk)?.[3] !== "1" || of(friend.pk)?.[3] !== "2" || zaps.some((t) => t.length !== 4))
    throw new Error(`zap タグがおかしい：${JSON.stringify(zaps)}`);
  return page;
});

test("Amethyst・お金：Zap を分けた投稿（[\"zap\", 公開鍵, リレー, 重み]）にウォレットなしで Zap すると、重みどおり人ごとに請求書が出る", async () => {
  const me = user("e2e-splitzap-me");
  const a = user("e2e-splitzap-a");
  const b = user("e2e-splitzap-b");
  const provider = user("e2e-splitzap-ln");
  await profile(me);
  await lnProfile(a, "a@ln.example.com");
  await lnProfile(b, "b@ln.example.com");
  const post = await publish(a, { kind: 1, created_at: now() - 60, content: "分けて受け取る投稿", tags: [["zap", a.pk, RELAY, "1"], ["zap", b.pk, RELAY, "3"]] });
  const page = await open(me);
  const ln = await lnurlMock(page, { domain: "ln.example.com", provider });
  await goInApp(page, `/zap?event=${post.id}`);
  await until(() => visible(page, /ウォレットをつないでいません/), "Zap の画面が出ない", 15_000);
  await page.getByLabel("金額（sats）").fill("100");
  await page.getByRole("button", { name: "Zap する" }).click();
  await until(() => visible(page, /2 人に分けて払います/), "分けた人ごとの請求書が出ない", 25_000);
  await moneyShot(page, "invoice-split");
  const forPk = (pk) => ln.invoices.find((i) => i.request.tags.find((t) => t[0] === "p")?.[1] === pk);
  if (forPk(a.pk)?.msat !== 25_000 || forPk(b.pk)?.msat !== 75_000) throw new Error(`重みどおりに分けていない：${ln.invoices.map((i) => i.msat).join(",")}`);
  await ln.receipt(forPk(a.pk));
  await ln.receipt(forPk(b.pk));
  await until(() => visible(page, /100 sats を送りました/), "2 人とも払われても「送りました」にならない", 20_000);
  return page;
});

test("Zap：受け取る人の Lightning アドレスは、署名を確かめたいちばん新しいプロフィールから読む（押したあとの問い合わせに偽のプロフィールを返すリレーがあっても、偽のアドレスに請求書を頼まない）", async () => {
  const me = user("e2e-zapaddr-me");
  const friend = user("e2e-zapaddr-friend");
  const provider = user("e2e-zapaddr-ln");
  await profile(me);
  await lnProfile(friend, "friend@ln.example.com");
  const post = await note(friend, "本物の Lightning アドレスに Zap してね", 60);
  // 偽物：Lightning アドレスだけ差し替えた、より新しいプロフィール（悪いリレーだけが返す）
  const fake = forge(friend, { kind: 0, created_at: now() - 30, content: JSON.stringify({ name: friend.name, lud16: "friend@evil.example.com" }) });
  const page = await open(me);
  const ln = await lnurlMock(page, { domain: "ln.example.com", provider });
  const evil = await lnurlMock(page, { domain: "evil.example.com", provider: user("e2e-zapaddr-thief") });
  const evilAsked = [];
  page.on("request", (r) => {
    if (r.url().includes("evil.example.com")) evilAsked.push(r.url());
  });
  // 悪いリレーのまね：armed のあいだ、この人の kind 0 の問い合わせのうち skip 回目より後のものに、偽物を本物より先に返す
  const bad = { armed: false, skip: 0, asked: 0 };
  await page.routeWebSocket(new RegExp(`^ws://localhost:${RELAY_PORT}/?$`), (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((m) => {
      try {
        const msg = JSON.parse(String(m));
        if (bad.armed && msg[0] === "REQ" && msg.slice(2).some((f) => f?.kinds?.includes(0) && f?.authors?.includes(friend.pk))) {
          bad.asked += 1;
          if (bad.asked > bad.skip) ws.send(JSON.stringify(["EVENT", msg[1], fake]));
        }
      } catch {
        // 読めないものはそのまま渡す
      }
      server.send(m);
    });
  });
  // 読み込み直して、リレーへの接続を悪いリレーのまねに通す
  await page.goto(`${BASE}/zap?event=${post.id}`);
  await until(() => visible(page, /ウォレットをつないでいません/), "Zap の画面が出ない", 20_000);
  await page.getByLabel("金額（sats）").fill("21");
  // 1 回目：押したあとの 2 つ目からの問い合わせにだけ偽物を返す（確かめたプロフィールとは別に、宛先を読み直していないか）
  Object.assign(bad, { armed: true, skip: 1, asked: 0 });
  await page.getByRole("button", { name: "Zap する" }).click();
  await until(() => visible(page, "21 sats の請求書"), "請求書が出ない", 25_000);
  await sleep(500);
  if (evil.invoices.length > 0 || evilAsked.length > 0) throw new Error(`偽のプロフィールの Lightning アドレスに請求書を頼んだ：${evilAsked[0] ?? ""}`);
  if (ln.invoices.length !== 1 || ln.invoices[0].msat !== 21_000) throw new Error(`本物の Lightning アドレスに頼んでいない：${ln.invoices.length}`);
  // 2 回目：押したあとの問い合わせ全部に偽物を返す（偽物の署名を確かめて捨て、本物のアドレスに頼む）
  Object.assign(bad, { armed: false, skip: 0, asked: 0 });
  await goInApp(page, "/");
  await until(() => visible(page, "フォロー"), "ホームに戻れない", 10_000);
  await goInApp(page, `/zap?event=${post.id}`);
  await until(() => visible(page, /ウォレットをつないでいません/), "Zap の画面をもう一度開けない", 15_000);
  await page.getByLabel("金額（sats）").fill("42");
  bad.armed = true;
  await page.getByRole("button", { name: "Zap する" }).click();
  await until(() => visible(page, "42 sats の請求書"), "偽のプロフィールが届くと、本物にも請求書を頼まない", 25_000);
  await sleep(500);
  if (bad.asked === 0) throw new Error("押したあとに、プロフィールを問い合わせていない（偽物を返せていない）");
  if (evil.invoices.length > 0 || evilAsked.length > 0) throw new Error("偽のプロフィールの Lightning アドレスに請求書を頼んだ（2 回目）");
  if (ln.invoices.length !== 2 || ln.invoices[1].msat !== 42_000) throw new Error(`本物の Lightning アドレスに 2 回目を頼んでいない：${ln.invoices.length}`);
  return page;
});

test("Zap を分ける投稿は、払う前に Zap の画面で受け取る人と割合を出す（⚡ の長押しの金額からも、すぐには払わずにこの画面を開く）", async () => {
  const me = user("e2e-splitshow-me");
  const a = user("e2e-splitshow-a");
  const b = user("e2e-splitshow-b");
  const provider = user("e2e-splitshow-ln");
  await profile(me);
  await lnProfile(a, "a@ln.example.com");
  await lnProfile(b, "b@ln.example.com");
  await contacts(me, [a]);
  await publish(a, { kind: 1, created_at: now() - 60, content: "分けて受け取る投稿（受け取る人を見せる）", tags: [["zap", a.pk, RELAY, "1"], ["zap", b.pk, RELAY, "3"]] });
  const wallet = fakeWallet();
  await wallet.start();
  const page = await open(me);
  await lnurlMock(page, { domain: "ln.example.com", provider });
  await page.goto(`${BASE}/settings?section=wallet`);
  await page.getByLabel("NWC 接続文字列").fill(wallet.uri);
  await page.getByRole("button", { name: "つなぐ", exact: true }).click();
  await until(() => visible(page, "e2e wallet"), "ウォレットにつながらない", 20_000);
  // タイムラインの ⚡ を長押しして金額を選ぶ：分ける投稿なので、払わずに Zap の画面を開く
  await goInApp(page, "/");
  await until(() => visible(page, "分けて受け取る投稿（受け取る人を見せる）"), "投稿がタイムラインに出ない", 15_000);
  await page.getByLabel(/長押しで金額を選んですぐ送る/).filter({ visible: true }).first().click({ delay: 800 });
  await until(() => visible(page, "すぐ Zap"), "⚡ の長押しで金額の並びが出ない", 10_000);
  await page.getByText(/^\d[\d,]* sats$/).filter({ visible: true }).first().click();
  await until(() => visible(page, "この投稿への Zap は 2 人で分けます"), "分ける投稿なのに、受け取る人を見せずに送った", 15_000);
  await until(() => visible(page, b.name), "受け取る人の名前が出ない");
  if (!(await visible(page, "75%")) || !(await visible(page, "25%"))) throw new Error("受け取る人ごとの割合が出ない");
  await sleep(1500);
  if (wallet.asks.some((x) => x.method === "pay_invoice")) throw new Error("⚡ の長押しの金額で、分ける投稿にすぐ払った");
  await moneyShot(page, "zap-split-recipients");
  wallet.close();
  return page;
});

test("Amethyst・お金：プロフィールの「Zap」タブに、もらった Zap（金額・送った人・ひとこと）。名前を出さない Zap はそう出し、ほかの人が書いた受領は出さない", async () => {
  const me = user("e2e-rzap-me");
  const friend = user("e2e-rzap-friend");
  const sender = user("e2e-rzap-sender");
  const provider = user("e2e-rzap-ln");
  await profile(sender);
  await lnProfile(friend, "friend@ln.example.com");
  const request = (from, sats, content, extra = []) =>
    finalizeEvent({ kind: 9734, created_at: now() - 120, content, tags: [["p", friend.pk], ["amount", String(sats * 1000)], ["relays", RELAY], ...extra] }, from.sk);
  const receipt = (from, req, sats, ago) =>
    publish(from, { kind: 9735, created_at: now() - ago, tags: [["p", friend.pk], ["bolt11", fakeBolt11(sats)], ["description", JSON.stringify(req)]] });
  await receipt(provider, request(sender, 21, "おめでとう！"), 21, 300);
  await receipt(provider, request(user("e2e-rzap-throwaway"), 210, "ないしょの応援", [["anon"]]), 210, 200);
  // ほかの人が書いた受領（中のリクエストは本物の署名）：100 万 sats もらったように見せる
  await receipt(user("e2e-rzap-impostor"), request(sender, 1_000_000, "水増し"), 1_000_000, 100);
  const page = await open(me);
  await lnurlMock(page, { domain: "ln.example.com", provider });
  await goInApp(page, `/user/${friend.pk}`);
  await page.getByRole("tab", { name: "Zap", exact: true }).click();
  await until(() => visible(page, "おめでとう！"), "もらった Zap のひとことが出ない", 15_000);
  await until(() => visible(page, sender.name), "送った人の名前が出ない");
  await until(() => visible(page, "名前を出さない Zap"), "名前を出さない Zap がそう出ない");
  await until(() => visible(page, "ないしょの応援"), "名前を出さない Zap のひとことが出ない");
  await until(() => visible(page, /もらった Zap 2 件 · 231 sats/), "件数と合計が出ない（ほかの人が書いた受領を数えた？）", 10_000);
  if (await visible(page, "水増し")) throw new Error("ほかの人が書いた受領を出した");
  await page.mouse.move(195, 500);
  await page.mouse.wheel(0, 900);
  await moneyShot(page, "received-zaps");
  return page;
});

test("Amethyst・お金：ウォレットが記録（list_transactions）に答えるなら、設定に最近の出入りを出す", async () => {
  const me = user("e2e-walletlog-me");
  const wallet = fakeWallet();
  await wallet.start();
  // ふだんの答え（記録のない get_info）は遅らせ、下の答え（記録つき）を先に届ける
  wallet.delayMs = 1200;
  wallet.onAsk = (method, _params, req) => {
    if (method === "get_info")
      wallet.reply(req, { result_type: "get_info", result: { alias: "e2e 記録つき", methods: ["pay_invoice", "get_balance", "get_info", "list_transactions"] } });
    if (method === "list_transactions")
      wallet.reply(req, {
        result_type: "list_transactions",
        result: {
          transactions: [
            { type: "incoming", amount: 2_100_000, created_at: now() - 60, settled_at: now() - 60, description: "Zap のお礼", payment_hash: "aa".repeat(32) },
            { type: "outgoing", amount: 21_000, fees_paid: 1000, created_at: now() - 3600, settled_at: now() - 3600, payment_hash: "bb".repeat(32) },
            { type: "incoming", amount: 5_000, state: "expired", created_at: now() - 7200, description: "払われなかった請求書" },
          ],
        },
      });
  };
  const page = await open(me);
  await page.goto(`${BASE}/settings?section=wallet`);
  await page.getByLabel("NWC 接続文字列").fill(wallet.uri);
  await page.getByRole("button", { name: "つなぐ", exact: true }).click();
  await until(() => visible(page, "e2e 記録つき"), "ウォレットにつながらない", 20_000);
  await until(() => visible(page, "最近の出入り"), "記録に答えるウォレットなのに、最近の出入りが出ない", 15_000);
  await until(() => visible(page, "受け取り +2,100 sats"), "受け取りの行が出ない", 15_000);
  await until(() => visible(page, "支払い −21 sats"), "支払いの行が出ない");
  await until(() => visible(page, /手数料 1 sats/), "手数料が出ない");
  await until(() => visible(page, /Zap のお礼/), "説明が出ない");
  if (await visible(page, /払われなかった請求書/)) throw new Error("期限の切れた請求書を出した");
  await moneyShot(page, "wallet-history");
  wallet.close();
  return page;
});
