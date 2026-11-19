// 癖になる動き（2026-11-02）
import path from "node:path";
import { nip59 } from "nostr-tools";
import { BASE, RELAY, anims, contacts, fakeWallet, goInApp, lnProfile, lnurlMock, note, now, open, profile, publish, query, rumorsFor, sendRaw, sleep, test, until, user, visible, watchAnims } from "../harness.mjs";

test("癖になる動き：投稿の写真をダブルタップでいいね（押したところに大きなハート）。1 回の押しは少し待ってから全画面、付けたあとのダブルタップは取り消さない", async () => {
  const me = user("e2e-dbltap-me");
  const author = user("e2e-dbltap-author");
  await profile(author);
  const target = await note(author, `ダブルタップしてね ${BASE}/e2e/icon-512.png`, 60);
  const page = await open(me);
  await page.evaluate(() => (window.__noroshiFeel = []));
  await goInApp(page, `/thread/${target.id}`);
  const img = page.getByLabel(/^画像。タップで拡大/).filter({ visible: true }).first();
  await img.waitFor({ timeout: 15_000 });
  await sleep(1200);
  // 1 回の押し：2 回目を待ってから全画面を開く
  await img.click();
  // 全画面の上には、写真のファイルの名前が出る
  await until(() => visible(page, "icon-512.png"), "1 回押しても、全画面が開かない", 5000);
  await page.keyboard.press("Escape");
  await until(async () => !(await visible(page, "icon-512.png")), "全画面が閉じない", 5000);
  await sleep(500);
  // ダブルタップ：押したところにハートが出て、いいね（kind 7 の +）が届く。全画面は開かない
  const box = await img.boundingBox();
  await page.mouse.dblclick(box.x + box.width * 0.3, box.y + box.height * 0.4);
  await until(async () => (await page.getByTestId("double-tap-heart").count()) > 0, "ダブルタップしても、ハートが出ない", 3000);
  const at = await page.getByTestId("double-tap-heart").first().boundingBox();
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "fx-double-tap-heart.png") });
  const cx = at.x + at.width / 2;
  if (Math.abs(cx - (box.x + box.width * 0.3)) > 60) throw new Error(`ハートが押したところに出ない（押した x ${Math.round(box.x + box.width * 0.3)}・ハート ${Math.round(cx)}）`);
  await until(async () => (await query({ kinds: [7], authors: [me.pk], "#e": [target.id] })).some((e) => e.content === "+"), "ダブルタップしても、いいねが届かない", 15_000);
  await sleep(600);
  if (await visible(page, "icon-512.png")) throw new Error("ダブルタップで全画面が開いた");
  if (!(await page.evaluate(() => window.__noroshiFeel.includes("pop")))) throw new Error("ダブルタップしたのに、押した瞬間の手ごたえがない");
  await until(async () => (await page.getByTestId("double-tap-heart").count()) === 0, "ハートが消えない", 3000);
  // もう一度ダブルタップ：ハートは出るが、取り消さない（2 つ目のいいね・削除の依頼は送らない）
  await page.mouse.dblclick(box.x + box.width * 0.6, box.y + box.height * 0.5);
  await until(async () => (await page.getByTestId("double-tap-heart").count()) > 0, "2 回目のダブルタップでハートが出ない", 3000);
  await sleep(1500);
  if ((await query({ kinds: [7], authors: [me.pk], "#e": [target.id] })).length !== 1) throw new Error("付けたあとのダブルタップで、いいねをもう 1 つ送った");
  if ((await query({ kinds: [5], authors: [me.pk] })).length > 0) throw new Error("付けたあとのダブルタップで、いいねを取り消した");
  return page;
});

test("癖になる動き：リポストでアイコンがくるっと回る・ブックマークの知らせにしおりと「見る」・長押しのあいだ投稿が沈んでメニューが開くとぽんと戻る", async () => {
  const me = user("e2e-fx-me");
  const author = user("e2e-fx-author");
  await profile(author);
  await contacts(me, [author]);
  await note(author, "くるっと回してね", 60);
  const page = await open(me);
  await watchAnims(page);
  await until(() => visible(page, "くるっと回してね"), "投稿が出ない", 15_000);
  // リポスト：押した瞬間にアイコンがくるっと 1 回まわる（X と同じ）
  await page.getByLabel(/^リポスト \d+件/).filter({ visible: true }).first().click();
  await page.getByText("リポスト", { exact: true }).filter({ visible: true }).last().click();
  await until(async () => (await anims(page)).some((a) => a.frames.includes("rotate(360deg)")), "リポストしても、アイコンが回らない", 3000);
  await until(async () => (await query({ kinds: [6], authors: [me.pk] })).length > 0, "リポストが届かない", 15_000);
  // ブックマーク：しおりの絵がぽんと出る知らせに「見る」。押すとブックマークの一覧
  await page.getByLabel("その他の操作").filter({ visible: true }).first().click();
  await page.getByText("ブックマーク", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "ブックマークしました"), "ブックマークの知らせが出ない", 15_000);
  await until(async () => (await anims(page)).some((a) => a.frames.includes("scale(0.6")), "知らせのしおりの絵が、ぽんと出ない", 3000);
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "fx-bookmark-toast.png") });
  await page.getByRole("button", { name: "見る", exact: true }).click();
  await until(() => page.url().includes("/saved"), "「見る」でブックマークの一覧が開かない", 5000);
  await until(() => visible(page, "くるっと回してね"), "ブックマークの一覧に投稿がない", 15_000);
  // 長押し：押しているあいだ投稿がゆっくり沈み、メニューが開くとぽんと戻る（iPhone の長押しメニューのように）
  await goInApp(page, "/");
  await until(() => visible(page, "くるっと回してね"), "ホームに戻れない", 10_000);
  const body = page.getByText("くるっと回してね", { exact: true }).filter({ visible: true }).first();
  const scaleOf = () =>
    body.evaluate((el) => {
      let min = 1;
      for (let e = el; e && e !== document.body; e = e.parentElement) {
        const t = getComputedStyle(e).transform;
        if (t && t !== "none") min = Math.min(min, new DOMMatrix(t).a);
      }
      return min;
    });
  const b = await body.boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await sleep(300);
  const sunk = await scaleOf();
  if (!(sunk < 0.99)) throw new Error(`長押ししているのに、投稿が沈まない（${sunk}）`);
  await until(() => visible(page, "共有・コピー"), "長押ししてもメニューが開かない", 3000);
  await sleep(500);
  const back = await scaleOf();
  if (Math.abs(back - 1) > 0.005) throw new Error(`メニューが開いても、投稿が元の大きさに戻らない（${back}）`);
  await page.mouse.up();
  return page;
});

test("癖になる動き：新しい投稿の札が上からすとんと出て書いた人の顔が並び、増えると弾む（続けて届くときは 3 秒に 1 回）。通知のタブは数がぽんと弾み、ベルが揺れる", async () => {
  const me = user("e2e-fxpill-me");
  const friends = Array.from({ length: 4 }, (_, i) => user(`e2e-fxpill-f${i}`));
  for (const f of friends) await profile(f);
  await contacts(me, friends);
  for (let i = 0; i < 24; i++) await note(friends[i % 4], `読んでいる投稿 ${i} ` + "長めの本文です。".repeat(2), 60 * (24 - i));
  const mine = await note(me, "自分の投稿", 3600);
  const page = await open(me);
  await watchAnims(page);
  await until(() => visible(page, "読んでいる投稿 23"), "投稿が出ない", 15_000);
  await page.mouse.move(195, 500);
  await page.mouse.wheel(0, 1400);
  await sleep(1200);
  await note(friends[0], "新しい投稿 A");
  await note(friends[1], "新しい投稿 B");
  await until(() => visible(page, /新しいのろし 2 件/), "下を読んでいるあいだの新着が「新しいのろし」に溜まらない", 15_000);
  await until(async () => (await anims(page)).some((a) => a.frames.includes("translateY(-2") && /新しいのろし/.test(a.text)), "新しいのろしの札が、上からすとんと出ない", 3000);
  // 出てきた直後・続けて届くときは弾まない（3 秒に 1 回まで。弾み続けない）
  await page.evaluate(() => (window.__anims.length = 0));
  await note(friends[3], "すぐ続く新しい投稿");
  await until(() => visible(page, /新しいのろし 3 件/), "新着が増えても数が変わらない", 15_000);
  if ((await page.getByTestId("new-posts-faces").count()) === 0) throw new Error("新しいのろしの札に、書いた人の顔がない");
  const faces = await page.getByTestId("new-posts-faces").first().evaluate((el) => el.childElementCount);
  if (faces !== 3) throw new Error(`書いた人の顔の数が違う（${faces}）`);
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "fx-new-posts-pill.png") });
  await sleep(500);
  if ((await anims(page)).some((a) => a.frames.includes("scale(1.38)") && /新しいのろし/.test(a.text))) throw new Error("出てきた直後に続けて届いた新着で、札がすぐ弾んだ");
  // 間をあけて届いたものは、ぽんと弾む
  await sleep(3200);
  await page.evaluate(() => (window.__anims.length = 0));
  await note(friends[2], "新しい投稿 C");
  await until(() => visible(page, /新しいのろし 4 件/), "新着が増えても数が変わらない", 15_000);
  await until(async () => (await anims(page)).some((a) => a.frames.includes("scale(1.38)") && /新しいのろし/.test(a.text)), "間をあけて届いた新着で、札が弾まない", 3000);
  // 通知：自分の投稿にいいねが届くと、タブの数がぽんと弾み、ベルが揺れる
  await page.evaluate(() => (window.__anims.length = 0));
  await publish(friends[3], { kind: 7, content: "+", tags: [["e", mine.id], ["p", me.pk]] });
  await until(async () => (await page.getByTestId("tab-badge").count()) > 0, "通知のタブに数が出ない", 15_000);
  await until(async () => (await anims(page)).some((a) => a.frames.includes("scale(1.38)") && a.testid === "tab-badge"), "通知の数が、ぽんと弾まない", 3000);
  await until(async () => (await anims(page)).some((a) => a.frames.includes("rotate(-16deg)")), "通知のベルが揺れない", 3000);
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "fx-tab-badge.png") });
  return page;
});

test("やわらかい動き：通知は、見ているあいだに届いたものだけが下からふわっと浮かぶ（開いたときにあったもの・使い回した行は動かさない）", async () => {
  const me = user("e2e-soft-alert-me");
  const friend = user("e2e-soft-alert-friend");
  await profile(friend);
  const mine = await note(me, "見ているあいだの投稿", 600);
  await publish(friend, { kind: 1, created_at: now() - 120, content: "前からある返信", tags: [["e", mine.id, RELAY, "root"], ["p", me.pk]] });
  const page = await open(me);
  await page.goto(`${BASE}/alerts`);
  await watchAnims(page);
  await until(() => visible(page, "前からある返信"), "返信の通知が出ない", 15_000);
  await sleep(800);
  // Enter.web.tsx の rise（下から 12px）
  const rise = (a) => /translateY\(1(2|1\.5)px\)/.test(a.frames);
  if ((await anims(page)).some((a) => rise(a) && a.text.includes("前からある返信"))) throw new Error("開いたときにあった通知まで浮かび上がった");
  await publish(friend, { kind: 1, content: "見ているあいだの返信", tags: [["e", mine.id, RELAY, "root"], ["p", me.pk]] });
  await until(() => visible(page, "見ているあいだの返信"), "あとから届いた返信が通知に出ない", 15_000);
  await until(async () => (await anims(page)).some((a) => rise(a) && a.text.includes("見ているあいだの返信")), "見ているあいだに届いた通知が、浮かび上がらない", 3000);
  // 届いた通知は 1 回だけ（前からある行は、そのあとも動かない）
  if ((await anims(page)).some((a) => rise(a) && a.text.includes("前からある返信") && !a.text.includes("見ているあいだの返信"))) throw new Error("前からある通知が、あとから動いた");
  return page;
});

test("癖になる動き：Zap が払えたら ⚡ のまわりに光の輪が広がり「⚡+21」が浮かぶ（払う前には出さない）", async () => {
  const me = user("e2e-fxzap-me");
  const friend = user("e2e-fxzap-friend");
  const provider = user("e2e-fxzap-ln");
  await profile(me);
  await lnProfile(friend, "friend@ln.example.com");
  const post = await note(friend, "Zap してね", 60);
  const wallet = fakeWallet();
  await wallet.start();
  const page = await open(me);
  const ln = await lnurlMock(page, { domain: "ln.example.com", provider });
  wallet.onAsk = (method, params) => {
    if (method !== "pay_invoice") return;
    const inv = ln.invoices.find((i) => i.pr === params.invoice);
    if (inv) wallet.preimages.set(params.invoice, inv.preimage);
  };
  // 払うのを少し遅らせる（払っているあいだに「+21」が出ないことを見る）
  wallet.delayMs = 1500;
  await page.goto(`${BASE}/settings?section=wallet`);
  await page.getByLabel("NWC 接続文字列").fill(wallet.uri);
  await page.getByRole("button", { name: "つなぐ", exact: true }).click();
  await until(() => visible(page, "e2e wallet"), "ウォレットにつながらない", 20_000);
  await watchAnims(page);
  await goInApp(page, `/thread/${post.id}`);
  await until(() => visible(page, "Zap してね"), "投稿が出ない", 15_000);
  await page.getByLabel(/^Zap \d+ sats/).filter({ visible: true }).first().click();
  await until(() => visible(page, "Zap する"), "Zap の画面が開かない", 15_000);
  await page.getByLabel("金額（sats）").fill("21");
  await page.getByRole("button", { name: "Zap する" }).click();
  await sleep(800);
  if ((await page.getByTestId("zap-float").count()) > 0) throw new Error("まだ払えていないのに「+21」が出た");
  await until(async () => (await page.getByTestId("zap-float").count()) > 0, "払えても ⚡ から「+21」が浮かばない", 30_000);
  const text = await page.getByTestId("zap-float").first().textContent();
  if (!/⚡\s*\+21/.test(text ?? "")) throw new Error(`浮かぶ札の文が違う（${text}）`);
  await until(async () => (await anims(page)).some((a) => a.frames.includes("scale(2.1)")), "⚡ のまわりに光の輪が広がらない", 3000);
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "fx-zap-float.png") });
  await until(async () => (await page.getByTestId("zap-float").count()) === 0, "「+21」が消えない", 5000);
  wallet.close();
  return page;
});

test("癖になる動き：投稿画面の文字数の輪（連投の長さに近づくと残りの数、こえるとぽんと弾んでコトッ）・絵文字のピッカーは順にぽんっと出る", async () => {
  const me = user("e2e-fxring-me");
  const author = user("e2e-fxring-author");
  await profile(author);
  const target = await note(author, "スタンプを付けてね", 60);
  const page = await open(me);
  await watchAnims(page);
  await page.evaluate(() => (window.__noroshiFeel = []));
  await page.getByLabel("投稿する（のろしを上げる）").filter({ visible: true }).first().click();
  const field = page.getByLabel("投稿の本文");
  await field.fill("あ".repeat(10));
  const ring = page.getByTestId("char-ring").filter({ visible: true }).first();
  await until(async () => /あと 290 文字/.test((await ring.getAttribute("aria-label")) ?? ""), "文字数の輪が出ない", 5000);
  await field.fill("あ".repeat(285));
  await until(async () => (await ring.textContent()) === "15", "連投の長さに近づいても、残りの数が出ない", 5000);
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "fx-char-ring-near.png") });
  await page.evaluate(() => (window.__noroshiFeel.length = 0));
  await field.fill("あ".repeat(305));
  await until(async () => (await ring.textContent()) === "×2", "こえても、いくつに分かれるかが出ない", 5000);
  if (!(await page.evaluate(() => window.__noroshiFeel.includes("snap")))) throw new Error("こえた瞬間に「コトッ」と返さない");
  await until(async () => (await anims(page)).some((a) => a.frames.includes("scale(1.38)") && a.testid === "char-ring"), "こえた瞬間に、輪が弾まない", 3000);
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "fx-char-ring-over.png") });
  await field.fill("");
  await page.keyboard.press("Escape");
  // 絵文字のピッカー：よく使うものが、左から順にぽんっと出る（遅れの違う動きがいくつも）
  await goInApp(page, `/thread/${target.id}`);
  await until(() => visible(page, "スタンプを付けてね"), "投稿が出ない", 15_000);
  await page.evaluate(() => (window.__anims.length = 0));
  await page.getByLabel(/^リアクション \d+件。押すと絵文字/).filter({ visible: true }).first().click();
  await until(() => visible(page, "よく使う"), "ピッカーが開かない", 5000);
  await sleep(600);
  const delays = new Set((await anims(page)).filter((a) => a.frames.includes("scale(0.6")).map((a) => a.delay));
  if (delays.size < 5) throw new Error(`よく使う絵文字が、順に出ていない（遅れの種類 ${delays.size}）`);
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "fx-picker.png") });
  return page;
});

test("癖になる動き：DM の吹き出しをダブルタップすると大きなハートがぽんっと出て、送ったメッセージは下からすっと上がって入る。フォローが本当に済むとボタンがぷにっと弾む", async () => {
  const me = user("e2e-fxdm-me");
  const friend = user("e2e-fxdm-friend");
  await profile(friend);
  await contacts(me, []);
  await sendRaw(nip59.wrapEvent({ kind: 14, created_at: now() - 30, content: "ハートしてね", tags: [["p", me.pk]] }, friend.sk, me.pk));
  const page = await open(me);
  await watchAnims(page);
  await goInApp(page, `/dm/${friend.pk}`);
  await until(() => visible(page, "ハートしてね"), "届いた DM が出ない", 15_000);
  await page.getByLabel(/：ハートしてね$/).first().dblclick();
  await until(async () => (await page.getByTestId("dm-heart").count()) > 0, "ダブルタップしても、ハートが出ない", 3000);
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "fx-dm-heart.png") });
  await until(async () => (await rumorsFor(friend, (r) => r.kind === 7 && r.content === "❤️")).length > 0, "ダブルタップで ❤️ が付かない", 15_000);
  // 送ったメッセージは、下からすっと上がって入る
  await page.evaluate(() => (window.__anims.length = 0));
  await page.getByLabel("メッセージ", { exact: true }).fill("すっと上がるメッセージ");
  await page.getByLabel("送信", { exact: true }).click();
  await until(() => visible(page, "すっと上がるメッセージ"), "送ったメッセージが出ない", 10_000);
  await until(async () => (await anims(page)).some((a) => /translateY\([1-3]\d(\.\d+)?px\)/.test(a.frames) && a.text.includes("すっと上がるメッセージ")), "送ったメッセージが、すっと上がって入らない", 3000);
  // フォロー：フォロー一覧がリレーに届いて「フォロー中」になったら、ボタンがぷにっと弾み、チェックがぽんと跳ねる
  await goInApp(page, `/user/${friend.pk}`);
  await until(() => visible(page, friend.name), "プロフィールが出ない", 15_000);
  await page.evaluate(() => (window.__anims.length = 0));
  await page.getByRole("button", { name: "フォロー", exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await page.getByRole("button", { name: "フォロー中", exact: true }).filter({ visible: true }).count()) > 0, "フォロー中にならない", 15_000);
  await until(async () => (await anims(page)).some((a) => a.frames.includes("scale(1.07)") && a.text.includes("フォロー中")), "フォロー中になっても、ボタンが弾まない", 3000);
  return page;
});
