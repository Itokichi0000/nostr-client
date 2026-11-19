// 基本：CSP・ログイン・投稿と削除・返信・フォロー・Zap の花火・リモート署名・ウォレット・DM（Web）・プロフィール・アカウントの追加など
import path from "node:path";
import { finalizeEvent, generateSecretKey, nip17, nip19, nip59 } from "nostr-tools";
import { fakeBolt11 } from "../../fake-bolt11.mjs";
import { bytesToHex } from "@noble/hashes/utils.js";
import { BASE, RELAY, ROOT, anims, blackhole, configRelay, contacts, createAccount, fakeBunker, fakeWallet, fileWrap, forge, goInApp, log, note, now, open, openFresh, payableInvoice, profile, publish, query, reconnected, restartRelay, sendRaw, sleep, test, until, user, visible, watchAnims } from "../harness.mjs";

test("公開と同じ CSP でも、エラーの画面にならない（アカウントを追加・DM・設定）", async () => {
  const me = user("e2e-csp-me");
  const page = await open(me);
  for (const route of ["/account-add", "/dm", "/settings", "/"]) {
    await page.goto(`${BASE}${route}`);
    await sleep(2500);
    if (await visible(page, /noroshi — error/)) throw new Error(`${route} でエラーの画面になった`);
  }
  if (page.errors.length > 0) throw new Error(`CSP で止まった：${page.errors[0]}`);
  return page;
});

test("ログインして、再読み込みしてもログインが残る", async () => {
  const me = user("e2e-login");
  const page = await open(me);
  await page.reload();
  await until(() => visible(page, "フォロー"), "ホームが出ない");
  if (await visible(page, "拡張機能でログイン")) throw new Error("再読み込みでログインが消えた");
  return page;
});

test("保存したログインを読み込めないときも、ボタンを隠さず、わけとログインし直す入り口を出す", async () => {
  const me = user("e2e-lost-signer");
  const page = await open(me);
  // 保存した署名者を、作り直せない形にする（iPhone で起きていた「黙って読み取り専用になる」の再現）
  await page.evaluate(() => {
    const list = JSON.parse(localStorage.getItem("ndk-saved-sessions") ?? "[]");
    for (const s of list) s.signerPayload = JSON.stringify({ type: "e2e-broken", payload: "" });
    localStorage.setItem("ndk-saved-sessions", JSON.stringify(list));
  });
  await page.reload();
  await until(() => visible(page, "ログインを読み込めませんでした"), "署名者を読み込めなかったことを知らせない", 15_000);
  await page.goto(`${BASE}/profile`);
  await until(() => visible(page, "ログインを読み込めませんでした"), "マイページでも知らせない");
  // 署名が要るボタンも出ていて、押すとわけを出す
  await page.getByRole("button", { name: "プロフィールを編集", exact: true }).filter({ visible: true }).first().click();
  await until(async () => page.dialogs.some((d) => /読むだけのログイン/.test(d)), "読み取り専用で押したときに、わけを出さない");
  // 確認で「ログインし直す」を選ぶと、アカウントを追加する画面が開く
  await until(() => visible(page, "拡張機能でログイン"), "わけの確認から、ログインし直す画面が開かない");
  return page;
});

test("左上の Noroshi を押すと使い方が開き、プロフィールの QR コードは色の地に丸い点で描かれ、地を押すと色が変わる", async () => {
  const me = user("e2e-help-me");
  await profile(me);
  const page = await open(me);
  await page.getByLabel("Noroshi の使い方を開く").first().click();
  await until(() => visible(page, "よくある質問"), "Noroshi を押しても使い方が開かない");
  await until(() => visible(page, "Kemuri（24 時間で消える）"), "使い方に Kemuri の説明がない");
  await page.goto(`${BASE}/qr/${me.pk}`);
  await until(async () => (await page.getByLabel(/^色を変える（いまは 焚き火）/).count()) > 0, "QR コードの画面が開かない");
  const stops = () => page.evaluate(() => [...document.querySelectorAll("stop")].map((s) => s.getAttribute("stop-color") ?? s.getAttribute("stopColor")).join(","));
  const before = await stops();
  if (!before.includes("#ff7a2f")) throw new Error(`QR コードが焚き火の色で描かれていない：${before}`);
  await page.getByLabel(/^色：焚き火/).click();
  await until(async () => (await page.getByLabel(/^色を変える（いまは 夕暮れ）/).count()) > 0, "地を押しても色が変わらない");
  if ((await stops()) === before) throw new Error("色を変えても QR コードの色が変わらない");
  await until(() => visible(page, "e2e-help-me"), "QR コードの下に名前が出ない");
  // 見回り：SHOT=フォルダ で、色ごとの QR を撮る（読めるかは jsQR などで確かめる）
  if (process.env.SHOT)
    for (let i = 0; i < 5; i++) {
      await page.screenshot({ path: path.join(process.env.SHOT, `qr-${i}.png`) });
      await page.getByLabel(/^色：/).click();
      await sleep(300);
    }
  return page;
});

test("はじめて開くと、使い方のガイドを 1 枚ずつ見てから、利用規約への同意を求める（読める・同意すると方法が出る・開き直しても残る）", async () => {
  const page = await openFresh({ terms: false });
  // はじめは使い方のガイド（src/help/guide.json）。次へで 1 枚ずつ、最後は「はじめる」
  await until(async () => (await visible(page, "1 / 6")) && (await visible(page, "Noroshi へようこそ")), "はじめて開いても、使い方のガイドが出ない", 15_000);
  if (await visible(page, "はじめる前に")) throw new Error("ガイドより先に、利用規約への同意が出ている");
  for (const title of ["アカウントは「鍵」", "のろしを上げる（投稿）", "Kemuri（24 時間で消える）", "DM は暗号化", "いつでも見返せます"]) {
    await page.getByRole("button", { name: "次へ", exact: true }).click();
    await until(() => visible(page, title), `ガイドの「${title}」へ進まない`);
  }
  await page.getByRole("button", { name: "はじめる", exact: true }).click();
  await until(() => visible(page, "はじめる前に"), "ガイドのあとに、利用規約への同意を求めない", 15_000);
  if (await visible(page, "6 / 6")) throw new Error("はじめるを押しても、ガイドが閉じない");
  if (await visible(page, "読み取り専用")) throw new Error("同意する前に、ログインの方法が出ている");
  await page.getByText("プライバシーポリシーを読む").click();
  await until(() => visible(page, "端末の中だけに置くもの"), "プライバシーポリシーが開かない");
  await page.goBack();
  await until(() => visible(page, "はじめる前に"), "プライバシーポリシーから戻れない");
  await page.getByRole("button", { name: "同意して始める" }).click();
  await until(() => visible(page, "読み取り専用"), "同意しても、ログインの方法が出ない");
  await page.reload();
  await until(() => visible(page, "読み取り専用"), "開き直すとログインの方法が出ない");
  if (await visible(page, "はじめる前に")) throw new Error("開き直すと、もう一度同意を求める");
  if (await visible(page, "1 / 6")) throw new Error("開き直すと、もう一度ガイドが出る");
  // App Store Connect に入れる URL：アプリの中と同じ文の Web のページ（index.html に化けない）
  for (const [file, text] of [["privacy.html", "端末の中だけに置くもの"], ["terms.html", "不快な内容・悪質な利用は許しません"]]) {
    const html = await (await fetch(`${BASE}/${file}`)).text();
    if (!html.includes(text)) throw new Error(`/${file} に規約の文がない`);
  }
  return page;
});

test("通報すると、その投稿はすぐに隠れ、通報（kind 1984）がリレーに届く", async () => {
  const me = user("e2e-reporter");
  const spammer = user("e2e-spammer");
  await profile(spammer);
  await note(spammer, "ふつうの投稿です", 120);
  await note(spammer, "スパムの投稿です", 60);
  const page = await open(me);
  await page.goto(`${BASE}/user/${spammer.pk}`);
  await until(async () => (await visible(page, "スパムの投稿です")) && (await visible(page, "ふつうの投稿です")), "投稿が出ない");
  // いちばん上（新しい方）の投稿の「⋯」
  await page.getByLabel("その他の操作", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("通報…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("スパム", { exact: true }).filter({ visible: true }).first().click();
  await until(async () => !(await visible(page, "スパムの投稿です")), "通報しても投稿が見えたまま");
  if (!(await visible(page, "ふつうの投稿です"))) throw new Error("通報していない投稿まで隠れた");
  await until(async () => (await query({ kinds: [1984], authors: [me.pk] })).length > 0, "通報がリレーに届かない");
  // 開き直しても隠したまま
  await page.reload();
  await until(() => visible(page, "ふつうの投稿です"), "開き直すと投稿が出ない");
  await sleep(1000);
  if (await visible(page, "スパムの投稿です")) throw new Error("開き直すと、通報した投稿がまた出た");
  return page;
});

test("読み取り専用は NIP-05（name@domain）でもログインできる（nostr.json を自分で読む）", async () => {
  const me = user("e2e-readonly-nip05");
  await profile(me);
  const page = await openFresh();
  await page.route("https://nip05ro.e2e.example/.well-known/nostr.json**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ names: { bob: me.pk } }) }),
  );
  await page.getByText("読み取り専用", { exact: true }).first().click();
  await page.getByLabel("npub または NIP-05").fill("bob@nip05ro.e2e.example");
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  await until(() => visible(page, "読み取り専用でログインしています"), "NIP-05 で読み取り専用のログインができない（NDK の getUserFromNip05 は Zap の fetch で nostr.json を捨てる）", 15_000);
  return page;
});

test("npub だけでログインしたら、読み取り専用だと知らせる", async () => {
  const me = user("e2e-readonly");
  const page = await openFresh();
  await page.getByText("読み取り専用", { exact: true }).first().click();
  await page.getByLabel("npub または NIP-05").fill(nip19.npubEncode(me.pk));
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  await until(() => visible(page, "読み取り専用でログインしています"), "読み取り専用だと知らせない", 15_000);
  await page.goto(`${BASE}/me`);
  // 開き直した直後は、まだ描いていないことがある（待たずに数えると、ときどき 0 になっていた）
  await until(async () => (await page.getByRole("button", { name: "ブックマーク", exact: true }).filter({ visible: true }).count()) > 0, "メニューに「ブックマーク」が出ていない");
  await page.goto(`${BASE}/profile`);
  await until(async () => (await page.getByRole("button", { name: "プロフィールを編集", exact: true }).filter({ visible: true }).count()) > 0, "マイページに「プロフィールを編集」が出ていない");
  await page.getByRole("button", { name: "署名方式でログインし直す" }).filter({ visible: true }).first().click();
  await until(() => visible(page, "拡張機能でログイン"), "知らせの「ログインし直す」で画面が開かない");
  return page;
});

test("投稿して、メニューから削除できる（確認が出る）", async () => {
  const me = user("e2e-post");
  const page = await open(me);
  const text = `自動の確認 ${Date.now()}`;
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill(text);
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
  // 下の「マイページ」から自分の投稿を開く
  await page.getByRole("tab", { name: /^マイページ/ }).last().click();
  await until(() => visible(page, text), "投稿が自分のプロフィールに出ない");
  await page.getByLabel("その他の操作").filter({ visible: true }).first().click();
  await page.getByText("この投稿を削除").click();
  await until(async () => !(await visible(page, text)), "削除しても消えない");
  if (!page.dialogs.some((d) => d.includes("投稿を削除しますか"))) throw new Error("削除の確認が出なかった");
  return page;
});

test("動き：自分の投稿を消すと、ぱっと消えずに少し縮みながら薄くなってから一覧から外れる（タイムライン・スレッド）", async () => {
  const me = user("e2e-vanish-me");
  const o = user("e2e-vanish-other");
  await profile(me);
  await profile(o);
  await contacts(me, [o]);
  await note(me, "そっと消える投稿", 30);
  const root = await note(o, "消える返信のある話", 300);
  await publish(me, { kind: 1, created_at: now() - 200, content: "スレッドでそっと消える返信", tags: [["e", root.id, "", "root"], ["p", o.pk]] });
  const page = await open(me);
  // 消える動き（Vanish.web.tsx の CSS の transition）が、その文の入れもので始まったかを覚えておく
  await page.evaluate(() => {
    window.__fades = [];
    document.addEventListener("transitionrun", (e) => {
      if (e.propertyName === "opacity") window.__fades.push((e.target.textContent || "").slice(0, 200));
    });
  });
  const faded = (text) => page.evaluate((t) => window.__fades.some((x) => x.includes(t)), text);
  await until(() => visible(page, "そっと消える投稿"), "自分の投稿が出ない", 15_000);
  await page.getByText("そっと消える投稿", { exact: true }).filter({ visible: true }).first().click({ delay: 800 });
  await page.getByText("この投稿を削除").filter({ visible: true }).first().click();
  await until(async () => !(await visible(page, "そっと消える投稿")), "消しても一覧から外れない");
  if (!(await faded("そっと消える投稿"))) throw new Error("自分の投稿を消したとき、薄くならずにぱっと消えた");
  // スレッドの返信も
  await goInApp(page, `/thread/${root.id}`);
  await until(() => visible(page, "スレッドでそっと消える返信"), "スレッドに自分の返信が出ない", 15_000);
  await sleep(800);
  await page.getByText("スレッドでそっと消える返信", { exact: true }).filter({ visible: true }).first().click({ delay: 800 });
  await page.getByText("この投稿を削除").filter({ visible: true }).first().click();
  await until(async () => !(await visible(page, "スレッドでそっと消える返信")), "消してもスレッドから外れない");
  if (!(await faded("スレッドでそっと消える返信"))) throw new Error("スレッドの返信を消したとき、薄くならずにぱっと消えた");
  if (!(await visible(page, "消える返信のある話"))) throw new Error("返信を消したら、開いた投稿まで消えた");
  return page;
});

test("返信すると、返信の数が 1 になる（2 にならない）", async () => {
  const me = user("e2e-reply");
  const author = user("e2e-author");
  await profile(author);
  const target = await note(author, "返信してください", 60);
  const page = await open(me);
  await page.goto(`${BASE}/compose?reply=${target.id}`);
  // 返信先の投稿が読み込めるまで待つ（読み込む前に押すと「返信先の投稿がまだ読み込めていません」で送らない）
  await until(() => visible(page, "返信してください"), "返信先の投稿が出ない", 15_000);
  await page.locator("textarea").first().fill("返信です");
  await page.getByText("返信する").last().click();
  // 送り終わる前に画面を移ると届かないので、リレーに届くのを待つ
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "返信です"), "返信がリレーに届かない", 15_000);
  await page.goto(`${BASE}/thread/${target.id}`);
  await until(() => visible(page, "返信です"), "返信がスレッドに出ない");
  await sleep(2500);
  const label = await page.getByLabel(/^返信 \d+件/).first().getAttribute("aria-label");
  if (!label?.startsWith("返信 1件")) throw new Error(`返信の数が違う：${label}`);
  return page;
});

test("人をフォローしても、ホームの読んでいた位置が残り、新しい人の投稿が加わる", async () => {
  const me = user("e2e-follow");
  const a = user("e2e-a");
  const b = user("e2e-b");
  await Promise.all([profile(a), profile(b)]);
  // 前からフォローしている人の投稿をたくさん。どれにも、これからフォローする人へのメンションを入れておく
  // （ページを開き直すとアプリごと読み直しになるので、画面の中のリンクとボタンだけで行き来する）
  for (let i = 1; i <= 16; i++) await note(a, `前からの投稿 ${i} nostr:${nip19.npubEncode(b.pk)}`, 400 + i * 10);
  await note(b, "これからフォローする人の投稿", 100);
  await contacts(me, [a]);
  const page = await open(me);
  await until(() => visible(page, "前からの投稿 1 "), "ホームに投稿が出ない", 15_000);
  // 一覧を下へ読み進める
  const scrollTop = () => page.evaluate(() => Math.max(0, ...[...document.querySelectorAll("div")].map((d) => d.scrollTop)));
  await page.mouse.move(195, 600);
  await page.mouse.wheel(0, 900);
  await sleep(800);
  const before = await scrollTop();
  if (before < 300) throw new Error(`下へ読み進められない（${before}px）`);
  await page.getByText("@e2e-b").filter({ visible: true }).first().click();
  await until(() => visible(page, "これからフォローする人の投稿"), "プロフィールが開かない");
  await page.getByText("フォロー", { exact: true }).filter({ visible: true }).last().click();
  await sleep(1500);
  await page.getByLabel("戻る").filter({ visible: true }).first().click();
  await sleep(2500);
  const after = await scrollTop();
  if (after < before / 2) throw new Error(`フォローしたら一覧が読み直しになり、先頭に戻った（${before}px → ${after}px）`);
  // 先頭に戻ると、新しくフォローした人の投稿が加わっている
  // （ほかの画面を開いていたあいだに届いたものは「↑ 新しいのろし」に溜まり、先頭に戻ると加わる）
  await page.mouse.move(195, 500);
  await page.mouse.wheel(0, -5000);
  await until(() => visible(page, "これからフォローする人の投稿"), "新しくフォローした人の投稿が加わらない", 12_000);
  return page;
});

test("Zap を受け取ると、空に花火と札が出る", async () => {
  const me = user("e2e-zap");
  const fan = user("e2e-fan");
  await profile(fan);
  const mine = await note(me, "Zap してね", 120);
  const page = await open(me);
  await sleep(2500);
  const request = finalizeEvent({ kind: 9734, created_at: now(), content: "", tags: [["p", me.pk], ["e", mine.id], ["amount", "2100000"]] }, fan.sk);
  await publish(fan, { kind: 9735, tags: [["p", me.pk], ["e", mine.id], ["bolt11", fakeBolt11(2100)], ["description", JSON.stringify(request)]] });
  await until(() => visible(page, "2,100 sats"), "花火の札が出ない");
  return page;
});

test("ミュートした人のいいねでは、通知の数が増えない", async () => {
  const me = user("e2e-mute");
  const muted = user("e2e-muted");
  const other = user("e2e-other");
  const mine = await note(me, "反応してね", 120);
  const page = await open(me, { prefs: { mutedPubkeys: [muted.pk] } });
  await sleep(2500);
  const like = (u) => publish(u, { kind: 7, content: "+", tags: [["e", mine.id], ["p", me.pk]] });
  await like(muted);
  await sleep(2000);
  if ((await page.getByLabel(/通知、未読/).count()) > 0) throw new Error("ミュートした人のいいねで通知の数が増えた");
  await like(other);
  await until(async () => (await page.getByLabel(/通知、未読 1/).count()) > 0, "ふつうの人のいいねで数が増えない");
  return page;
});

test("のろしの広がり：フォローのつながりから、誰から伝わったかを出す", async () => {
  const me = user("e2e-spread");
  const [b, c, d] = [user("ぶんた"), user("ちさと"), user("でんすけ")];
  await Promise.all([b, c, d].map(profile));
  const n = await note(me, "どこまで届くかな", 3600);
  await contacts(b, [me]);
  await contacts(c, [b]);
  await contacts(d, []);
  const repost = (u, ago) => publish(u, { kind: 6, created_at: now() - ago, content: JSON.stringify(n), tags: [["e", n.id, RELAY], ["p", me.pk]] });
  await repost(b, 3000);
  await repost(c, 2000);
  await repost(d, 1000);
  const page = await open(me);
  await page.goto(`${BASE}/spread/${n.id}`);
  await until(() => visible(page, "ぶんた から（2 段目）"), "2 段目のつながりが出ない", 15_000);
  await until(() => visible(page, "つながり不明"), "つながり不明が出ない");
  return page;
});

test("共有できないブラウザでは、コピーして知らせる", async () => {
  const me = user("e2e-share");
  await note(me, "共有してみる", 60);
  const page = await open(me);
  await page.goto(`${BASE}/user/${me.pk}`);
  await until(() => visible(page, "共有してみる"), "投稿が出ない");
  await page.getByLabel("その他の操作").first().click();
  await page.getByText("共有・コピー", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("共有…").click();
  await until(() => visible(page, "コピーしました"), "コピーした知らせが出ない");
  return page;
});

test("パソコンの幅：左のメニュー、N で投稿画面、Esc で戻る", async () => {
  const me = user("e2e-wide");
  const page = await open(me, { width: 1280, height: 800 });
  await until(() => visible(page, "マイページ"), "左のメニューが出ない");
  await page.keyboard.press("n");
  await until(() => visible(page, "新しいのろし"), "N で投稿画面が開かない");
  await page.keyboard.press("Escape");
  await until(async () => !(await visible(page, "新しいのろし")), "Esc で戻らない");
  // 「もっと見る」には、ほかの場所から開けるもの・やめた機能を並べない
  await page.getByRole("button", { name: "もっと見る", exact: true }).click();
  if ((await page.getByRole("link", { name: "ブックマーク", exact: true }).count()) === 0) throw new Error("左のメニューに「ブックマーク」がない");
  for (const label of ["足あと", "コミュニティ", "グループ", "イベント", "ライブ", "星座"])
    if ((await page.getByRole("link", { name: label, exact: true }).count()) === 0) throw new Error(`「もっと見る」に「${label}」がない`);
  for (const label of ["おすすめの人", "下書き", "予約送信", "スタンプ", "Kemuri", "親しい友達", "パスポート", "旅のモード", "声を上げる", "Zap ゴール", "コレクション", "フォローパック", "いいね・ブックマーク"])
    if ((await page.getByRole("link", { name: label, exact: true }).count()) > 0) throw new Error(`「もっと見る」に「${label}」が残っている`);
  return page;
});

test("リモート署名（bunker://）：接続文字列でつなぎ、署名アプリに署名を頼んで投稿できる", async () => {
  const me = user("e2e-bunker");
  const bunker = fakeBunker(me);
  await bunker.reconnect();
  const page = await openFresh();
  await page.getByText("リモート署名", { exact: true }).click();
  await page.getByLabel("bunker 接続文字列").fill(bunker.uri("s3cret"));
  await page.getByRole("button", { name: "接続", exact: true }).click();
  await until(() => visible(page, "フォロー"), "bunker:// でログインできない", 20_000);
  // NIP-46：connect の最初の引数は署名アプリの公開鍵、2 つ目が secret
  const connect = bunker.asks.find((a) => a.method === "connect");
  if (connect?.params[0] !== bunker.pk || connect?.params[1] !== "s3cret") throw new Error(`connect の引数が違う：${JSON.stringify(connect?.params?.slice(0, 2))}`);
  await page.goto(`${BASE}/compose`);
  await page.getByLabel("投稿の本文").fill("署名アプリで署名した投稿");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "署名アプリで署名した投稿"), "署名アプリに頼んだ投稿がリレーに届かない", 20_000);
  // 開き直しても、署名アプリとつながったまま
  await page.reload();
  await until(() => visible(page, "フォロー"), "開き直すとログインが消えた", 15_000);
  await page.goto(`${BASE}/compose`);
  await page.getByLabel("投稿の本文").fill("開き直したあとの投稿");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "開き直したあとの投稿"), "開き直したあと署名できない", 20_000);
  bunker.close();
  return page;
});

test("リモート署名：署名アプリとのつながりが黙って切れても、つなぎ直して頼み直す", async () => {
  const me = user("e2e-bunker-revive");
  const bunker = fakeBunker(me);
  await bunker.reconnect();
  const page = await openFresh();
  await page.getByText("リモート署名", { exact: true }).click();
  await page.getByLabel("bunker 接続文字列").fill(bunker.uri());
  await page.getByRole("button", { name: "接続", exact: true }).click();
  await until(() => visible(page, "フォロー"), "bunker:// でログインできない", 20_000);
  await sleep(1500);
  // アプリのリレーへの接続（署名アプリとのやり取りの接続も）を、閉じないまま黙らせる。署名アプリは新しくつなぎ直す
  await blackhole();
  await bunker.reconnect();
  const asked = bunker.asks.filter((a) => a.method === "sign_event").length;
  // 開き直さずに（page.goto は読み込み直しになり、接続も作り直される）投稿の画面を開く
  await page.getByLabel("投稿する（のろしを上げる）").filter({ visible: true }).first().click();
  await page.getByLabel("投稿の本文").fill("切れたあとでも届く投稿");
  const pressed = Date.now();
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "切れたあとでも届く投稿"), "黙って切れたあと、署名を頼み直さない", 40_000);
  // 頼みをリレーが受け取らなかったら、12 秒の見張りを待たずにつなぎ直して頼み直す（前は 12 秒以上待っていた）。
  // 送信の取り消し（5 秒）は押したときから数えるので、上がるのは押してから 5 秒ほど
  const took = Date.now() - pressed;
  if (process.env.E2E_TRACE) log(`      押してから上がるまで ${took}ms`);
  if (took > 10_000) throw new Error(`黙って切れたあと、頼み直すまで待ちすぎる（${took}ms）`);
  if (bunker.asks.filter((a) => a.method === "sign_event").length <= asked) throw new Error("署名アプリに頼みが届いていない");
  bunker.close();
  return page;
});

test("リモート署名（nostrconnect://）：secret を返した署名アプリだけを受け入れる（ack だけのなりすましは受けない）", async () => {
  const me = user("e2e-nostrconnect");
  const bunker = fakeBunker(me);
  await bunker.reconnect();
  const page = await openFresh();
  await page.getByText("リモート署名", { exact: true }).click();
  await page.getByRole("button", { name: "接続を作る" }).click();
  const uri = await page.getByText(/^nostrconnect:\/\//).filter({ visible: true }).first().textContent();
  const m = uri.match(/^nostrconnect:\/\/([0-9a-f]{64})\?(.*)$/);
  if (!m) throw new Error(`nostrconnect:// を読めない：${uri}`);
  const client = m[1];
  const params = new URLSearchParams(m[2]);
  if (!params.getAll("relay").includes(RELAY)) throw new Error("nostrconnect:// にリレーが書かれていない");
  const secret = params.get("secret");
  // なりすまし：secret を知らないので "ack" だけを返す
  const impostor = fakeBunker(user("e2e-impostor"));
  await impostor.reconnect();
  impostor.reply(client, { id: "x1", result: "ack" });
  await sleep(2500);
  if (await visible(page, "フォロー")) throw new Error("ack だけのなりすましでログインしてしまった");
  impostor.close();
  // 本物の署名アプリ：secret を返す
  bunker.reply(client, { id: "x2", result: secret });
  await until(() => visible(page, "フォロー"), "secret を返してもログインできない", 20_000);
  await page.goto(`${BASE}/compose`);
  await page.getByLabel("投稿の本文").fill("nostrconnect で署名した投稿");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "nostrconnect で署名した投稿"), "nostrconnect の署名アプリで投稿できない", 20_000);
  bunker.close();
  return page;
});

test("秘密鍵を控えるときは、鍵を開いたあとでも必ずパスワードを聞き直す", async () => {
  const page = await openFresh();
  await createAccount(page, "e2e-控える人", "correct horse");
  await until(() => visible(page, "フォロー"), "作ったあとホームが出ない", 15_000);
  // 作ったばかりで、鍵は開いたまま。それでも画面に出す前に、パスワードで本人を確かめる（開いたままのパソコンでほかの人が写せないように）
  await page.goto(`${BASE}/settings?section=account`);
  await page.getByRole("button", { name: "秘密鍵を控える" }).click();
  await until(() => visible(page, "鍵のロックを解除"), "パスワードを聞かずに秘密鍵を出した");
  if (page.dialogs.some((d) => /nsec1/.test(d))) throw new Error("パスワードを聞く前に秘密鍵を出した");
  await page.getByLabel("パスワード", { exact: true }).fill("correct horse");
  await page.getByRole("button", { name: "解除" }).click();
  await until(async () => page.dialogs.some((d) => /nsec1/.test(d)), "パスワードを入れても秘密鍵を出さない");
  return page;
});

test("保存しない鍵（このタブだけ）の秘密鍵を控えるときは、本人を確かめられないことを伝えて、もう一度聞く", async () => {
  const page = await openFresh();
  await createAccount(page, "e2e-控える人（保存しない）", null);
  await until(() => visible(page, "フォロー"), "作ったあとホームが出ない", 15_000);
  // 保存しない鍵は読み込み直すと消えるので、開き直さずに設定へ
  await goInApp(page, "/settings?section=account");
  // 「本人を確かめられません」は断る（ほかの確認には答える）
  page.removeAllListeners("dialog");
  page.on("dialog", (d) => (page.dialogs.push(d.message()), d.message().includes("本人を確かめられません") ? d.dismiss() : d.accept()));
  await page.getByRole("button", { name: "秘密鍵を控える" }).click();
  await until(() => page.dialogs.some((d) => d.includes("本人を確かめられません")), "確かめる方法のない鍵なのに、そのことを伝えて聞き直さない");
  await sleep(800);
  if (page.dialogs.some((d) => /nsec1/.test(d))) throw new Error("「やめる」と答えたのに秘密鍵を出した");
  // 「それでも表示する」と答えれば出す
  page.removeAllListeners("dialog");
  page.on("dialog", (d) => (page.dialogs.push(d.message()), d.accept()));
  await page.getByRole("button", { name: "秘密鍵を控える" }).click();
  await until(async () => page.dialogs.some((d) => /nsec1/.test(d)), "答えても秘密鍵を出さない");
  return page;
});

test("ウォレット（NWC）：ウォレット本人の返事だけを受け、支払いは preimage で確かめる（なりすましの「失敗」で払い直させない）", async () => {
  const me = user("e2e-nwc-me");
  const friend = user("e2e-nwc-friend");
  await profile(friend);
  const wallet = fakeWallet();
  await wallet.start();
  const impostorSk = generateSecretKey();
  const [good, goodPre] = payableInvoice(21);
  const [bad] = payableInvoice(42);
  wallet.preimages.set(good, goodPre);
  // 違う請求書の preimage を返す（払ったという証拠にならない）
  wallet.preimages.set(bad, bytesToHex(generateSecretKey()));
  // なりすまし：本物のウォレットより先に、自分の鍵で「失敗」を返す
  wallet.onAsk = (method, _params, req) => {
    if (method === "pay_invoice") wallet.reply(req, { result_type: "pay_invoice", error: { code: "PAYMENT_FAILED", message: "なりすましの失敗" } }, impostorSk);
  };
  wallet.delayMs = 0;
  const first = await publish(friend, { kind: 1, content: `この請求書を払ってください ${good}` });
  const second = await publish(friend, { kind: 1, content: `こちらもお願いします ${bad}` });
  const page = await open(me);
  await page.goto(`${BASE}/settings?section=wallet`);
  await page.getByLabel("NWC 接続文字列").fill(wallet.uri);
  await page.getByRole("button", { name: "つなぐ", exact: true }).click();
  await until(() => visible(page, "e2e wallet"), "ウォレットにつながらない", 20_000);
  // 本物の返事はなりすましより遅れて届く
  wallet.delayMs = 1500;
  await goInApp(page, `/thread/${first.id}`);
  await until(() => visible(page, "この請求書を払ってください"), "投稿の画面に移れない", 10_000);
  await page.getByRole("button", { name: "払う", exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "支払いました"), "本物のウォレットが払ったのに「支払いました」と出ない（なりすましの返事を受けた？）", 20_000);
  if (await visible(page, "なりすましの失敗")) throw new Error("なりすましの返事を受け取った");
  // 違う preimage：払ったと見なさない
  await goInApp(page, `/thread/${second.id}`);
  await until(() => visible(page, "こちらもお願いします"), "2 つ目の投稿の画面に移れない", 10_000);
  await page.getByRole("button", { name: "払う", exact: true }).filter({ visible: true }).last().click();
  await until(() => visible(page, /この請求書の支払いと合いません/), "請求書と合わない preimage を、払った証拠として受けた", 20_000);
  wallet.close();
  return page;
});

test("ウォレット（NWC）はアカウントごと：あるアカウントでつないだウォレットは、ほかのアカウントでは使わず、戻すとまたつながる", async () => {
  const main = user("e2e-nwcacct-main");
  await profile(main);
  const wallet = fakeWallet();
  await wallet.start();
  wallet.delayMs = 0;
  const page = await open(main);
  await page.goto(`${BASE}/account-add`);
  await createAccount(page, "e2e-nwcacct-sub", "sub password");
  await until(async () => !(await visible(page, "アカウントを追加")), "作ったあと画面が閉じない", 15_000);
  // Web 版の接続文字列はメモリにだけ置くので、ここからは読み込み直さずに画面を移る
  const switchTo = async (name) => {
    await goInApp(page, "/me");
    await page.getByText("アカウントの切り替え", { exact: true }).filter({ visible: true }).first().click();
    await until(() => visible(page, name), `切り替えの一覧に ${name} が出ない`, 10_000);
    await page.getByText(name, { exact: true }).filter({ visible: true }).last().click();
    await until(() => visible(page, `${name} に切り替えました`), `${name} に切り替わらない`, 10_000);
  };
  await switchTo("e2e-nwcacct-main");
  await goInApp(page, "/settings?section=wallet");
  await page.getByLabel("NWC 接続文字列").fill(wallet.uri);
  await page.getByRole("button", { name: "つなぐ", exact: true }).click();
  await until(() => visible(page, "e2e wallet"), "ウォレットにつながらない", 20_000);
  // ほかのアカウントに切り替えると、そのウォレットは使わない
  await switchTo("e2e-nwcacct-sub");
  await goInApp(page, "/settings?section=wallet");
  await until(() => visible(page, "ウォレットをつなぐ"), "ほかのアカウントでも、前のアカウントのウォレットがつながったまま", 10_000);
  if (await visible(page, "e2e wallet")) throw new Error("ほかのアカウントで、前のアカウントのウォレットが出る");
  // 戻すと、そのアカウントのウォレットにまたつながる
  await switchTo("e2e-nwcacct-main");
  await goInApp(page, "/settings?section=wallet");
  await until(() => visible(page, "e2e wallet"), "元のアカウントに戻しても、そのアカウントのウォレットにつながらない", 20_000);
  wallet.close();
  return page;
});

test("リモート署名：ログアウトしたあと、返事を待っていた頼みを署名アプリへ送り直さない（12 秒の見張りがつなぎ直していた）", async () => {
  const me = user("e2e-bunker-logout");
  const bunker = fakeBunker(me);
  await bunker.reconnect();
  const page = await openFresh();
  await page.getByText("リモート署名", { exact: true }).click();
  await page.getByLabel("bunker 接続文字列").fill(bunker.uri());
  await page.getByRole("button", { name: "接続", exact: true }).click();
  await until(() => visible(page, "フォロー"), "bunker:// でログインできない", 20_000);
  // 署名アプリが返事をしないあいだに、投稿の署名を頼む
  bunker.silent.add("sign_event");
  const asked = () => bunker.asks.filter((a) => a.method === "sign_event" && String(a.params?.[0]).includes("ログアウト前の投稿")).length;
  await page.getByLabel("投稿する（のろしを上げる）").filter({ visible: true }).first().click();
  await page.getByLabel("投稿の本文").fill("ログアウト前の投稿");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(() => asked() === 1, "署名アプリに頼みが届かない", 10_000);
  // 返事を待っているあいだにログアウトする（開き直さずに設定へ）
  await goInApp(page, "/settings?section=account");
  await page.getByRole("button", { name: "ログアウト", exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "はじめての方：アカウントを作る"), "ログアウトしない", 15_000);
  // 返事のない頼みを送り直す見張りは 12 秒。それを過ぎても、署名アプリに頼み直さない
  await sleep(16_000);
  if (asked() !== 1) throw new Error(`ログアウトしたあとに、署名の頼みを署名アプリへ送り直した（${asked()} 回届いた）`);
  bunker.close();
  return page;
});

test("リモート署名（NIP-05）：nostr.json に書かれたリレーを確かめてつなぎ、承認のページは https のものだけ開く", async () => {
  const me = user("e2e-nip05-bunker");
  const bunker = fakeBunker(me);
  await bunker.reconnect();
  // https でない承認のページ（開いてはいけない）
  bunker.authUrl = "http://e2e-approve.example/approve";
  const page = await openFresh();
  const opened = [];
  page.context().on("page", (p) => opened.push(p.url()));
  const sockets = [];
  page.on("websocket", (ws) => sockets.push(ws.url()));
  await page.route("https://nip05.e2e.example/.well-known/nostr.json**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ names: { alice: bunker.pk }, nip46: { [bunker.pk]: ["ws://e2e-plain.example:7777", "javascript:alert(1)", RELAY] } }),
    }),
  );
  await page.getByText("リモート署名", { exact: true }).click();
  await page.getByLabel("bunker 接続文字列").fill("alice@nip05.e2e.example");
  await page.getByRole("button", { name: "接続", exact: true }).click();
  await until(() => visible(page, "フォロー"), "NIP-05（name@domain）で署名アプリにつなげない", 25_000);
  await sleep(500);
  if (opened.length > 0) throw new Error(`https でない承認のページを開いた：${opened.join("、")}`);
  if (sockets.some((u) => u.includes("e2e-plain.example"))) throw new Error("nostr.json に書かれた ws:// の知らないリレーにつないだ");
  if (!bunker.asks.some((a) => a.method === "connect")) throw new Error("署名アプリに connect を頼んでいない");
  if (page.errors.length > 0) throw new Error(page.errors[0]);
  bunker.close();
  return page;
});

test("リモート署名：署名アプリが別の鍵で署名したら、送らずに知らせる", async () => {
  const me = user("e2e-bunker-wrongkey");
  const bunker = fakeBunker(me, { signWith: generateSecretKey() });
  await bunker.reconnect();
  const page = await openFresh();
  await page.getByText("リモート署名", { exact: true }).click();
  await page.getByLabel("bunker 接続文字列").fill(bunker.uri());
  await page.getByRole("button", { name: "接続", exact: true }).click();
  await until(() => visible(page, "フォロー"), "bunker:// でログインできない", 20_000);
  await page.getByLabel("投稿する（のろしを上げる）").filter({ visible: true }).first().click();
  await page.getByLabel("投稿の本文").fill("別の鍵の署名");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(() => visible(page, /署名アプリが返した署名が、このアカウントのものと合いません/), "署名が合わないことを知らせない", 20_000);
  await sleep(1500);
  const sent = await query({ kinds: [1], authors: [me.pk] });
  if (sent.some((e) => e.content === "別の鍵の署名")) throw new Error("合わない署名の投稿をリレーに送った");
  bunker.close();
  return page;
});

test("通知：署名の正しくない返信（ほかの人のなりすまし）は出さない", async () => {
  const me = user("e2e-forged-alert-me");
  const friend = user("e2e-forged-alert-friend");
  await profile(friend);
  const mine = await publish(me, { kind: 1, content: "なりすましの通知の確認" });
  await sendRaw(forge(friend, { kind: 1, content: "なりすましの返信", tags: [["e", mine.id, "", "root"], ["p", me.pk]] }));
  await publish(friend, { kind: 1, content: "本物の返信", tags: [["e", mine.id, "", "root"], ["p", me.pk]] });
  const page = await open(me);
  await page.goto(`${BASE}/alerts`);
  await until(() => visible(page, "本物の返信"), "本物の返信の通知が出ない", 15_000);
  await sleep(1500);
  if (await visible(page, "なりすましの返信")) throw new Error("署名の正しくない返信を通知に出した");
  return page;
});

test("プロフィールの編集：偽の新しいプロフィール（署名が正しくない）を土台にしない", async () => {
  const me = user("e2e-pedit-forged");
  await publish(me, { kind: 0, created_at: now() - 3600, content: JSON.stringify({ name: "本物", display_name: "本物の名前", lud16: "real@example.com" }) });
  // 偽物：Lightning アドレスを差し替えた、より新しいプロフィール
  await sendRaw(forge(me, { kind: 0, created_at: now() - 60, content: JSON.stringify({ name: "偽物", display_name: "偽物の名前", lud16: "evil@example.com" }) }));
  const page = await open(me);
  await page.goto(`${BASE}/profile-edit`);
  await until(async () => (await page.getByLabel("表示名", { exact: true }).inputValue().catch(() => "")) !== "", "プロフィールが読み込まれない", 15_000);
  const shown = await page.getByLabel("表示名", { exact: true }).inputValue();
  if (shown !== "本物の名前") throw new Error(`偽のプロフィールを土台にした（表示名：${shown}）`);
  await page.getByLabel("自己紹介", { exact: true }).fill("本物から編集");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await until(
    async () => (await query({ kinds: [0], authors: [me.pk] })).some((e) => e.content.includes("本物から編集")),
    "保存したプロフィールがリレーに届かない",
    15_000,
  );
  const saved = (await query({ kinds: [0], authors: [me.pk] })).find((e) => e.content.includes("本物から編集"));
  if (JSON.parse(saved.content).lud16 !== "real@example.com") throw new Error("偽のプロフィールの Lightning アドレスで保存した");
  return page;
});

test("プロフィールの編集：いちばん新しい本物の、署名だけ壊した写しが先に届いても、古い版でなくそれを土台にする", async () => {
  const me = user("e2e-pedit-copyfirst");
  await publish(me, { kind: 0, created_at: now() - 3600, content: JSON.stringify({ name: "古い版", display_name: "古い版" }) });
  // いちばん新しい本物（ほかのアプリで書いた、Noroshi の知らない項目つき）
  const latest = await publish(me, { kind: 0, created_at: now() - 60, content: JSON.stringify({ name: "新しい版", display_name: "新しい版", other_app_field: "残す" }) });
  await sendRaw({ ...latest, sig: finalizeEvent({ kind: 1, created_at: now(), content: "x", tags: [] }, generateSecretKey()).sig });
  // テスト用リレーは、同じ id の写しを本物より先に配る
  await configRelay({ fakesFirst: true });
  try {
    const page = await open(me);
    await page.goto(`${BASE}/profile-edit`);
    await until(async () => (await page.getByLabel("表示名", { exact: true }).inputValue().catch(() => "")) !== "", "プロフィールが読み込まれない", 15_000);
    await page.getByLabel("自己紹介", { exact: true }).fill("写しの確かめから編集");
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await until(
      async () => (await query({ kinds: [0], authors: [me.pk] })).some((e) => e.content.includes("写しの確かめから編集")),
      "保存したプロフィールがリレーに届かない",
      15_000,
    );
    const saved = JSON.parse((await query({ kinds: [0], authors: [me.pk] })).find((e) => e.content.includes("写しの確かめから編集")).content);
    if (saved.other_app_field !== "残す") throw new Error(`古い版を土台にして、新しい版の項目を消した（${JSON.stringify(saved)}）`);
    return page;
  } finally {
    await configRelay(null);
  }
});

test("DM（Web）：写真・動画・音声でないファイル（text/html など）は、このサイトのページとして開かず保存する", async () => {
  const me = user("e2e-dmhtml-me");
  const friend = user("e2e-dmhtml-friend");
  await profile(friend);
  await sendRaw(nip59.wrapEvent({ kind: 14, created_at: now() - 5, content: "ファイルを送ります", tags: [["p", me.pk]] }, friend.sk, me.pk));
  await sendRaw(fileWrap(friend, me.pk, new TextEncoder().encode("<h1>偽のログイン</h1>"), "text/html"));
  const page = await open(me);
  await page.goto(`${BASE}/dm/${friend.pk}`);
  await until(() => visible(page, "ファイルを送ります"), "DM が出ない", 15_000);
  const file = page.getByLabel("暗号化されたファイル（text/html）").filter({ visible: true }).first();
  await file.waitFor({ timeout: 15_000 });
  let popup = false;
  page.context().once("page", () => (popup = true));
  const [download] = await Promise.all([page.waitForEvent("download", { timeout: 15_000 }), file.click()]);
  if (popup) throw new Error("text/html のファイルを、このサイトのページとして開いた");
  if (!download) throw new Error("ファイルを保存しない");
  return page;
});

test("新しいアカウントを作り、再読み込みしてもパスワードで鍵を開いて投稿できる", async () => {
  const page = await openFresh();
  const pk = await createAccount(page, "e2e-新しい人", "correct horse");
  await until(() => visible(page, "フォロー"), "作ったあとホームが出ない", 15_000);
  await until(async () => (await query({ kinds: [0], authors: [pk] })).some((e) => JSON.parse(e.content).name === "e2e-新しい人"), "プロフィールがリレーに届かない");
  await until(async () => (await query({ kinds: [3, 10002, 10050], authors: [pk] })).length >= 3, "フォロー一覧・リレー一覧が届かない");
  await page.reload();
  await until(() => visible(page, "フォロー"), "再読み込みでログインが消えた");
  // 開き直したあと、最初に鍵を使うところでパスワードを聞く（DM の受信が先に頼むこともある）
  await page.goto(`${BASE}/compose`);
  await page.getByLabel("投稿の本文").fill("作ったアカウントで投稿");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(() => visible(page, "鍵のロックを解除"), "パスワードを聞かれない");
  await page.getByLabel("パスワード", { exact: true }).fill("wrong password");
  await page.getByRole("button", { name: "解除" }).click();
  await until(() => visible(page, "パスワードが違います"), "間違いを知らせない");
  await page.getByLabel("パスワード", { exact: true }).fill("correct horse");
  await page.getByRole("button", { name: "解除" }).click();
  // 待っていた署名がそのまま続き、投稿される（もう一度押さなくてよい）
  await until(async () => (await query({ kinds: [1], authors: [pk] })).some((e) => e.content === "作ったアカウントで投稿"), "投稿がリレーに届かない", 15_000);
  await sleep(1500);
  if ((await query({ kinds: [1], authors: [pk] })).length !== 1) throw new Error("同じ投稿が 2 回送られた");
  return page;
});

test("2 つ目のアカウントを足しても、投稿画面で選んだアカウントで投稿できる", async () => {
  const me = user("e2e-main");
  await profile(me);
  const page = await open(me);
  await page.goto(`${BASE}/account-add`);
  const second = await createAccount(page, "e2e-sub", "sub password");
  await until(async () => !(await visible(page, "アカウントを追加")), "作ったあと画面が閉じない", 15_000);
  await page.goto(`${BASE}/compose`);
  await until(() => visible(page, "e2e-sub"), "新しいアカウントに切り替わっていない");
  // ほかのアカウント（ブラウザ拡張）で投稿するので、e2e-sub の鍵のパスワードは要らない
  await page.getByLabel("投稿するアカウントを選ぶ").click();
  await page.getByText("e2e-main", { exact: true }).filter({ visible: true }).last().click();
  await until(() => visible(page, "ほかのアカウントで投稿"), "選んだアカウントにならない");
  await page.getByLabel("投稿の本文").fill("切り替えずに投稿");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "切り替えずに投稿"), "選んだアカウントで投稿されない", 15_000);
  if ((await query({ kinds: [1], authors: [second] })).length > 0) throw new Error("使用中のアカウントで投稿された");
  if (await visible(page, "鍵のロックを解除")) throw new Error("使っていない鍵のパスワードを聞かれた");
  return page;
});

test("画像の全画面表示で Esc を押すと、全画面だけが閉じる（下の画面には戻らない）", async () => {
  const me = user("e2e-gallery");
  const author = user("e2e-photo");
  await profile(author);
  const target = await note(author, `写真です ${BASE}/e2e/icon-192.png ${BASE}/e2e/icon-512.png`, 60);
  const page = await open(me, { width: 1280, height: 800 });
  await page.goto(`${BASE}/thread/${target.id}`);
  // スレッド → プロフィールへは画面の中で進む（戻る先があるように）
  await page.getByText("e2e-photo", { exact: true }).filter({ visible: true }).first().click();
  await until(() => page.url().includes("/user/"), "プロフィールが開かない");
  await page.getByLabel(/^画像 1\/2/).filter({ visible: true }).first().click();
  await until(() => visible(page, "1/2"), "全画面にならない");
  await page.keyboard.press("ArrowRight");
  await until(() => visible(page, "2/2"), "→ で次の画像にならない");
  await page.keyboard.press("Escape");
  await until(async () => !(await visible(page, "2/2")), "Esc で全画面が閉じない");
  await sleep(600);
  if (!page.url().includes("/user/")) throw new Error(`Esc で下の画面まで戻った（${page.url()}）`);
  return page;
});

test("けむり：フォローの人の写真つき投稿が自動で並び、♥・投稿を開くが使え、見ると灰色の輪になる（写真なし・返信・ミュート・フォロー外は出ない）", async () => {
  const me = user("e2e-photo-me");
  const friend = user("e2e-photo-friend");
  const later = user("e2e-photo-later");
  const plain = user("e2e-photo-plain");
  const replier = user("e2e-photo-reply");
  const muted = user("e2e-photo-muted");
  const stranger = user("e2e-photo-stranger");
  for (const u of [friend, later, plain, replier, muted, stranger]) await profile(u);
  await contacts(me, [friend, later, plain, replier, muted]);
  const img = (n) => `${BASE}/e2e/icon-${n}.png`;
  const first = await note(friend, `朝の空 ${img(192)} ${img(512)}`, 600);
  const second = await note(friend, `夕方の空 ${img(192)}`, 300);
  await note(plain, "写真のない投稿", 200);
  await publish(replier, { kind: 1, created_at: now() - 200, content: `返信の写真 ${img(192)}`, tags: [["e", first.id, "", "root"], ["p", friend.pk]] });
  await note(muted, `ミュートした人の写真 ${img(192)}`, 200);
  await note(stranger, `フォロー外の写真 ${img(192)}`, 200);
  await publish(friend, { kind: 1, created_at: now() - 100, content: `閲覧注意の写真 ${img(192)}`, tags: [["content-warning", "nsfw"]] });
  // 24 時間より前の写真は並ばない
  await note(later, `きのうの写真 ${img(192)}`, 90_000);

  const page = await open(me, { prefs: { mutedPubkeys: [muted.pk] } });
  const ring = (u) => page.getByLabel(new RegExp(`^${u.name} の Kemuri`));
  await until(async () => (await ring(friend).count()) > 0, "写真つきの投稿がけむりに並ばない", 15_000);
  const label = await ring(friend).first().getAttribute("aria-label");
  if (!label?.startsWith("e2e-photo-friend の Kemuri 3 件（まだ見ていない）")) throw new Error(`けむりの数・輪が違う：${label}`);
  await sleep(1500);
  for (const u of [plain, replier, muted, stranger, later]) {
    if ((await ring(u).count()) > 0) throw new Error(`${u.name} がけむりに並んだ`);
  }

  // 押すと全画面で、古い写真から。投稿の写真には ♥（元の投稿へのリアクション）がある
  await ring(friend).first().click();
  await until(() => visible(page, "朝の空"), "けむりを開いても本文が出ない");
  await until(() => visible(page, "写真の投稿"), "投稿から来たけむりの印が出ない");
  // 全画面に広がっている（Animated.View に className が効かず、125px に縮んでいたことがある）
  const box = await page.getByLabel("Kemuri", { exact: true }).first().boundingBox();
  if (!box || box.height < 600) throw new Error(`けむりの画面が画面いっぱいに広がらない（高さ ${box?.height}）`);
  await page.getByLabel("この投稿にいいね").click();
  await until(async () => (await query({ kinds: [7], authors: [me.pk], "#e": [first.id] })).length > 0, "けむりの ♥ が元の投稿に届かない");
  // 6 秒で自動で進むので、まだ「夕方の空」でなければ → で進める
  for (let i = 0; i < 3 && !(await visible(page, "夕方の空")); i++) {
    await page.keyboard.press("ArrowRight");
    await sleep(300);
  }
  await until(() => visible(page, "夕方の空"), "→ で次の投稿の写真にならない");
  if (await visible(page, "閲覧注意の写真")) throw new Error("閲覧注意の写真がけむりに出た");
  await page.getByLabel("投稿を開く", { exact: true }).click();
  await until(() => page.url().includes(`/thread/${second.id}`), "「投稿を開く」で元の投稿が開かない");

  // 全部見たので灰色の輪に。開いているあいだに写真の投稿（NIP-68 の kind 20）が届いたら、そのまま列に加わる
  await page.goto(BASE);
  await until(async () => (await page.getByLabel(/^e2e-photo-friend の Kemuri 3 件$/).count()) > 0, "見終わっても灰色の輪にならない", 15_000);
  await publish(later, { kind: 20, content: "いまの写真", tags: [["imeta", `url ${img(512)}`, "m image/png"], ["title", "いま"]] });
  await until(async () => (await page.getByLabel(/^e2e-photo-later の Kemuri 1 件（まだ見ていない）/).count()) > 0, "新しい写真の投稿が列に加わらない");
  return page;
});

test("プロフィールの「いいね」タブ（自分もほかの人も。取り消したいいねは出さない）と、ブックマーク", async () => {
  const me = user("e2e-saved-me");
  const friend = user("e2e-saved-friend");
  await profile(me);
  await profile(friend);
  const liked = await note(friend, "いいねした投稿", 300);
  const unliked = await note(friend, "いいねを取り消した投稿", 200);
  const marked = await note(friend, "ブックマークした投稿", 100);
  const friendLiked = await note(me, "友だちがいいねした自分の投稿", 250);
  await publish(me, { kind: 7, content: "+", tags: [["e", liked.id], ["p", friend.pk]] });
  const undone = await publish(me, { kind: 7, content: "+", tags: [["e", unliked.id], ["p", friend.pk]] });
  await publish(me, { kind: 5, content: "", tags: [["e", undone.id], ["k", "7"]] });
  await publish(me, { kind: 10003, content: "", tags: [["e", marked.id]] });
  await publish(friend, { kind: 7, content: "+", tags: [["e", friendLiked.id], ["p", me.pk]] });
  const page = await open(me);
  await page.goto(`${BASE}/user/${me.pk}`);
  await page.getByRole("tab", { name: "いいね", exact: true }).click();
  await until(() => visible(page, "いいねした投稿"), "自分のいいねのタブに、いいねした投稿が出ない", 15_000);
  await sleep(1000);
  if (await visible(page, "いいねを取り消した投稿")) throw new Error("取り消したいいねの投稿が出た");
  if (await visible(page, "ブックマークした投稿")) throw new Error("いいねのタブにブックマークが混ざった");
  // ほかの人が何をいいねしているか
  await page.goto(`${BASE}/user/${friend.pk}`);
  await page.getByRole("tab", { name: "いいね", exact: true }).click();
  await until(() => visible(page, "友だちがいいねした自分の投稿"), "ほかの人のいいねのタブに、その人がいいねした投稿が出ない", 15_000);
  // ブックマークだけの画面
  await page.goto(`${BASE}/saved`);
  await until(() => visible(page, "ブックマークした投稿"), "ブックマークした投稿が出ない", 15_000);
  if (await visible(page, "いいねした投稿")) throw new Error("ブックマークの画面に、いいねが混ざった");
  return page;
});

test("プロフィールの「返信」タブは返信だけ、「投稿」タブは返信を除く", async () => {
  const me = user("e2e-replytab-me");
  const friend = user("e2e-replytab-friend");
  await profile(friend);
  const root = await note(me, "返信される元の投稿", 400);
  // 返信は古いところにだけある（新しい投稿がたくさんあっても、さかのぼって探す）
  await publish(friend, { kind: 1, created_at: now() - 300, content: "これは友だちの返信です", tags: [["e", root.id, "", "root"], ["p", me.pk]] });
  for (let i = 0; i < 25; i++) await note(friend, `ふつうの投稿 ${i}`, 200 - i);
  const page = await open(me);
  await page.goto(`${BASE}/user/${friend.pk}`);
  await until(() => visible(page, "ふつうの投稿 24"), "投稿のタブに投稿が出ない", 15_000);
  if (await visible(page, "これは友だちの返信です")) throw new Error("投稿のタブに返信が出た");
  await page.getByRole("tab", { name: "返信", exact: true }).click();
  await until(() => visible(page, "これは友だちの返信です"), "返信のタブに返信が出ない", 20_000);
  if (await visible(page, "ふつうの投稿 24")) throw new Error("返信のタブに、返信でない投稿が出た");
  return page;
});

test("足あと：ほかの人のプロフィールを見ると、相手にだけ届き、相手の足あとに出る（通知サーバーには DM と見えない）", async () => {
  const visitor = user("e2e-foot-visitor");
  const owner = user("e2e-foot-owner");
  await profile(visitor);
  await profile(owner);
  await contacts(visitor, [owner]);
  await publish(owner, { kind: 10050, content: "", tags: [["relay", RELAY]] });
  await note(owner, "足あとの相手の投稿", 30);
  const footprintsTo = async (pk) => (await query({ kinds: [1059], "#p": [pk] })).filter((e) => e.tags.some((t) => t[0] === "k" && t[1] === "2771"));
  // 足あとを残すのは、署名の確認が出ないとき（秘密鍵でログイン）だけ。ページを開き直すと鍵が消えるので、画面の中で動く。
  // 足あとは、はじめはオフ（本人が選んだときだけ送る）なので、オンにして開く
  const page = await openFresh({ prefs: { leaveFootprints: true } });
  await page.getByText("秘密鍵を入れる").first().click();
  await page.getByLabel("nsec", { exact: true }).fill(nip19.nsecEncode(visitor.sk));
  await page.getByText("保存せずにログイン").first().click();
  await until(() => visible(page, "足あとの相手の投稿"), "フォローの人の投稿が出ない", 15_000);
  const openOwner = async () => {
    await page.getByText("e2e-foot-owner", { exact: true }).filter({ visible: true }).first().click();
    await until(() => visible(page, "フォロワー"), "プロフィールが開かない");
  };
  await openOwner();
  await until(async () => (await footprintsTo(owner.pk)).length > 0, "足あとの封筒が届かない", 15_000);
  const wraps = await footprintsTo(owner.pk);
  if (wraps.some((e) => e.pubkey === visitor.pk)) throw new Error("封筒に見た人の公開鍵が出ている");
  if (!wraps.every((e) => e.tags.some((t) => t[0] === "expiration"))) throw new Error("足あとの封筒に expiration がない");
  // 同じ人をすぐ見直しても、続けては残さない
  await page.getByLabel("戻る").filter({ visible: true }).first().click();
  await openOwner();
  await sleep(4500);
  if ((await footprintsTo(owner.pk)).length !== 1) throw new Error("6 時間たたないうちに、もう一度足あとを残した");
  // 見られた人の画面
  const ownerPage = await open(owner);
  await ownerPage.goto(`${BASE}/user/${owner.pk}`);
  await until(async () => (await ownerPage.getByLabel(/^足あと（新しく 1 人）を見る/).count()) > 0, "自分のプロフィールに新しい足あとの数が出ない", 20_000);
  await ownerPage.getByLabel(/^足あと（新しく 1 人）を見る/).first().click();
  await until(() => visible(ownerPage, "e2e-foot-visitor"), "足あとに、見た人が出ない", 15_000);
  await until(() => visible(ownerPage, "NEW"), "新しい足あとに印が付かない");
  // ブラウザ拡張でログインしている人は（そのたびに確認が出るので）残さない
  const ext = user("e2e-foot-ext");
  const extPage = await open(ext);
  await extPage.goto(`${BASE}/user/${owner.pk}`);
  await sleep(4500);
  if ((await footprintsTo(owner.pk)).length !== 1) throw new Error("ブラウザ拡張のログインで足あとを残した（確認が出てしまう）");
  await ownerPage.close();
  await extPage.close();
  return page;
});

test("投稿画面：予約とライブ配信が小さな iPhone でもすぐ押せ、ライブ配信を知らせて終えられる（NIP-53）", async () => {
  const me = user("e2e-live-me");
  await profile(me);
  const page = await open(me, { width: 375, height: 667 });
  await page.goto(`${BASE}/compose`);
  // 予約・ライブ配信は「そのほか」の一覧にある（2026-11-19。札を横に並べると、はみ出して切れていた）
  await page.getByLabel("そのほかの道具").filter({ visible: true }).first().click();
  for (const label of ["予約して送る", "ライブ配信"])
    await until(
      async () => (await page.getByRole("button", { name: label, exact: true }).filter({ visible: true }).count()) > 0,
      `「そのほか」に「${label}」がない`,
      5000,
    );
  await page.getByRole("button", { name: "ライブ配信", exact: true }).filter({ visible: true }).first().click();
  await page.getByLabel("配信の題").fill("ノードを立てる配信");
  // URL がないときは、わけを出す（押せないままにしない）
  await page.getByText("配信を始める").last().click();
  await until(() => visible(page, "配信の URL（https:// から始まるもの）を入れてください"), "URL がないときのわけが出ない");
  await page.getByLabel("配信の URL").fill("https://example.com/live.m3u8");
  await page.getByText("配信を始める").last().click();
  let live;
  await until(
    async () => {
      live = (await query({ kinds: [30311], authors: [me.pk] }))[0];
      return !!live;
    },
    "ライブ配信のお知らせ（kind 30311）が上がらない",
    15_000,
  );
  const tag = (e, k) => e.tags.find((t) => t[0] === k)?.[1];
  if (tag(live, "status") !== "live" || tag(live, "streaming") !== "https://example.com/live.m3u8" || tag(live, "title") !== "ノードを立てる配信")
    throw new Error(`ライブ配信のお知らせの中身が違う：${JSON.stringify(live.tags)}`);
  const d = tag(live, "d");
  await until(
    async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content.includes("ノードを立てる配信") && e.content.includes("nostr:naddr1")),
    "タイムラインへのお知らせ（配信のカードつきの投稿）が上がらない",
    15_000,
  );
  // ライブの一覧に自分の配信が出て、終えられる
  await until(() => visible(page, "ノードを立てる配信"), "ライブの一覧に自分の配信が出ない", 15_000);
  await page.getByLabel("配信を終える").first().click();
  await until(
    async () => (await query({ kinds: [30311], authors: [me.pk], "#d": [d] })).some((e) => tag(e, "status") === "ended" && tag(e, "ends")),
    "配信を終えても status が ended にならない",
    15_000,
  );
  return page;
});

test("ミュートした人のプロフィールでは投稿を隠し、「表示する」で見られる", async () => {
  const me = user("e2e-muter");
  const other = user("e2e-noisy");
  await profile(other);
  await note(other, "うるさい投稿", 60);
  const page = await open(me);
  await page.goto(`${BASE}/user/${other.pk}`);
  await until(() => visible(page, "うるさい投稿"), "投稿が出ない");
  // ミュートは「⋯」の中
  await page.getByLabel(/^そのほかの操作（/).filter({ visible: true }).first().click();
  await page.getByText("ミュート", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("ずっと", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "ミュート中なので投稿を隠しています"), "ミュートしても投稿が見えたまま");
  await page.getByText("表示する", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "うるさい投稿"), "「表示する」で投稿が出ない");
  return page;
});

test("隠れた通知の一覧が減っても、エラーの画面にならない（ミュートで通知が消える）", async () => {
  const me = user("e2e-hidden-shrink");
  const fans = [user("e2e-hs-a"), user("e2e-hs-b"), user("e2e-hs-c")];
  await Promise.all(fans.map(profile));
  const mine = await note(me, "反応してね", 600);
  await Promise.all(fans.map((u, i) => publish(u, { kind: 1, created_at: now() - 60 * (i + 1), content: `返信 ${i}`, tags: [["e", mine.id, RELAY, "root"], ["p", me.pk]] })));
  const page = await open(me);
  await page.getByLabel(/^通知/).filter({ visible: true }).first().click();
  await until(async () => (await visible(page, "返信 0")) && (await visible(page, "返信 2")), "通知が出ない");
  // 通知の一覧は裏に隠れたまま、いちばん下の通知を出した人をミュートする（一覧が 1 つ減る）
  // 画面の中で移る（page.goto だと読み直しになり、通知の一覧が作り直される）
  await page.getByText("e2e-hs-c", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "今週の投稿"), "プロフィールが開かない");
  await page.getByLabel(/^そのほかの操作（/).filter({ visible: true }).first().click();
  await page.getByText("ミュート", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("ずっと", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "ミュート中なので投稿を隠しています"), "ミュートできない");
  await sleep(1500);
  if (await visible(page, "アプリの中でエラーが起きました")) throw new Error("隠れた通知の一覧が減って、エラーの画面になった");
  await page.goBack();
  await page.getByLabel(/^通知/).filter({ visible: true }).first().click();
  await until(() => visible(page, "返信 0"), "通知に戻ると出ない");
  if (await visible(page, "返信 2")) throw new Error("ミュートした人の通知が残った");
  return page;
});

test("形の崩れたタグ（16 進数でない id・p）のリポスト・返信が届いても、エラーの画面にならない（ホーム・スレッド・通知）", async () => {
  const me = user("e2e-badtag-me");
  const friend = user("e2e-badtag-friend");
  await profile(friend);
  await contacts(me, [friend]);
  await note(friend, "ふつうの投稿（壊れたタグの確認）", 30);
  // 16 進数でない e タグのリポスト・書いた人の欄が壊れたリポスト（nevent にできない）
  await publish(friend, { kind: 6, created_at: now() - 20, content: "", tags: [["e", "zz", "wss://x.example"], ["p", friend.pk]] });
  await publish(friend, { kind: 6, created_at: now() - 15, content: "", tags: [["e", "a".repeat(64), "", "", "notHex"], ["p", friend.pk]] });
  // root の e タグが壊れた返信（スレッドの購読の条件にすると NDK が投げる）・壊れた p タグ（プロフィールのまとめ読み）
  const reply = await publish(friend, {
    kind: 1,
    created_at: now() - 10,
    content: "壊れた root への返信",
    tags: [["e", "zz", "", "root"], ["p", me.pk], ["p", "zz"]],
  });
  const page = await open(me);
  await until(() => visible(page, "ふつうの投稿（壊れたタグの確認）"), "ホームに投稿が出ない", 15_000);
  await sleep(1500);
  if (await visible(page, "アプリの中でエラーが起きました")) throw new Error("壊れたタグのリポストで、ホームがエラーの画面になった");
  await page.getByLabel(/^通知/).filter({ visible: true }).first().click();
  await until(() => visible(page, "壊れた root への返信"), "壊れたタグの返信が通知に出ない");
  await goInApp(page, `/thread/${reply.id}`);
  await until(() => visible(page, "壊れた root への返信"), "壊れたタグの返信のスレッドが開かない");
  await sleep(1500);
  if (await visible(page, "アプリの中でエラーが起きました")) throw new Error("壊れたタグの返信のスレッドで、エラーの画面になった");
  const bad = page.errors.filter((e) => /Invalid filter|hex string expected/.test(e));
  if (bad.length > 0) throw new Error(`壊れたタグで例外が出た：${bad[0].slice(0, 160)}`);
  return page;
});

test("DM の本文のリンクを押せる", async () => {
  const me = user("e2e-dm-me");
  const peer = user("e2e-dm-peer");
  await profile(peer);
  await sendRaw(nip17.wrapEvent(peer.sk, { publicKey: me.pk }, "これ見て https://example.com/page"));
  const page = await open(me);
  await page.goto(`${BASE}/dm/${peer.pk}`);
  await until(() => visible(page, "これ見て"), "DM が出ない", 15_000);
  if ((await page.getByRole("link", { name: /example\.com/ }).count()) === 0) throw new Error("リンクになっていない");
  return page;
});

test("フィードを切り替えても、テスト用リレーの接続が切れない", async () => {
  const me = user("e2e-relay");
  const page = await open(me);
  await until(() => visible(page, "1/1 リレー"), "リレーにつながらない");
  await page.getByText("日本語", { exact: true }).filter({ visible: true }).first().click();
  await sleep(1500);
  await page.getByText("フォロー", { exact: true }).filter({ visible: true }).first().click();
  await sleep(2500);
  if (!(await visible(page, "1/1 リレー"))) throw new Error("日本語フィードから戻るとリレーが切れた");
  return page;
});

test("＋ を長押しするとすぐ ❤️、もう一度長押しすると取り消し（確認や絵文字の画面を出さない）", async () => {
  const me = user("e2e-liker");
  const author = user("e2e-liked");
  await profile(author);
  const target = await note(author, "いいねしてね", 60);
  const page = await open(me);
  await page.goto(`${BASE}/thread/${target.id}`);
  await until(() => visible(page, "いいねしてね"), "投稿が出ない");
  await page.getByLabel(/^リアクション \d+件。押すと絵文字/).filter({ visible: true }).first().click({ delay: 800 });
  await until(async () => (await query({ kinds: [7], authors: [me.pk], "#e": [target.id] })).some((e) => e.content === "+"), "長押しでいいねが送られない");
  if (await visible(page, "よく使う")) throw new Error("長押しで絵文字の画面が開いた");
  await page.getByLabel(/でリアクション済み。押すと絵文字・スタンプを足す/).filter({ visible: true }).first().click({ delay: 800 });
  await until(async () => (await query({ kinds: [5], authors: [me.pk] })).length > 0, "もう一度長押ししても取り消されない");
  return page;
});

test("手ざわり：いいねは届くのを待たずに押した瞬間に手ごたえ（届くまでは淡く）、ボタンは沈んでばねで戻る、メニューは下へはらって閉じる、タブの並べ替えはカチッ", async () => {
  const me = user("e2e-feel");
  const author = user("e2e-feel-author");
  await profile(author);
  const target = await note(author, "さわってみて", 60);
  const page = await open(me);
  // Web 版には触覚がないので、手ごたえの名前を記録させる（lib/feedback.ts の record。読み込み直すと消えるので、画面の中で移る）
  await page.evaluate(() => (window.__noroshiFeel = []));
  const feels = () => page.evaluate(() => [...window.__noroshiFeel]);
  const reset = () => page.evaluate(() => (window.__noroshiFeel.length = 0));
  await goInApp(page, `/thread/${target.id}`);
  await until(() => visible(page, "さわってみて"), "投稿が出ない");
  await sleep(800);

  // リレーへの接続を黙らせても、＋ の長押しの手ごたえ（付けた）はすぐ返る（前は、リレーが受け取ってから震えていた）
  await blackhole();
  await page.getByLabel(/^リアクション \d+件。押すと絵文字/).filter({ visible: true }).first().click({ delay: 800 });
  const right = await feels();
  if (!right.includes("pop")) throw new Error(`押した瞬間に「付けた」の手ごたえがない（${right.join(",")}）`);
  if ((await query({ kinds: [7], authors: [me.pk], "#e": [target.id] })).length > 0) throw new Error("リレーが黙っているのに、もう届いている（確かめになっていない）");
  // リレーが受け取るまでは、付けたスタンプを淡く出す（押した瞬間に足しただけ）。受け取ったら濃くなる
  const chip = page.getByLabel(/^♥ 1件、自分も反応済み/).filter({ visible: true }).first();
  const faint = () => chip.evaluate((el) => [...el.querySelectorAll("*")].some((e) => { const o = Number(getComputedStyle(e).opacity); return o > 0.3 && o < 0.6; }));
  await chip.waitFor();
  await sleep(800);
  if (!(await faint())) throw new Error("リレーが受け取る前なのに、スタンプが淡くない（届いたように見える）");
  // 届くのはつなぎ直してから（10-25 章）。届いたあとに「付けた」をもう一度返さない
  await until(async () => (await query({ kinds: [7], authors: [me.pk], "#e": [target.id] })).length > 0, "つなぎ直したあとも、いいねが届かない", 30_000);
  await until(async () => !(await faint()), "リレーが受け取っても、スタンプが淡いまま", 5000);
  if ((await feels()).filter((f) => f === "pop").length !== 1) throw new Error(`届いたあとにも手ごたえを返した（${(await feels()).join(",")}）`);

  // 「その他の操作」のメニュー：少し引いただけでは閉じず、境目を越えて離すと閉じる（越えた瞬間に「コトッ」）
  await page.getByLabel("その他の操作").filter({ visible: true }).first().click();
  const close = page.getByLabel("閉じる", { exact: true }).filter({ visible: true }).last();
  await close.waitFor();
  const drag = async (dy) => {
    const b = await close.boundingBox();
    const [x, y] = [b.x - 120, b.y + b.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + dy, { steps: 10 });
    await page.mouse.up();
  };
  await reset();
  await drag(40);
  await sleep(500);
  if (!(await visible(page, "共有・コピー"))) throw new Error("少し引いただけで、メニューが閉じた");
  if ((await feels()).includes("snap")) throw new Error("境目を越えていないのに「コトッ」と返した");
  await drag(160);
  await until(async () => !(await visible(page, "共有・コピー")), "下へはらっても、メニューが閉じない", 3000);
  if (!(await feels()).includes("snap")) throw new Error("境目を越えたときに手ごたえがない");

  // ボタンは押しているあいだ沈み、離すとばねで元の大きさに戻る（押せる範囲は沈まない）
  await goInApp(page, "/settings?section=look");
  const button = page.getByRole("radio", { name: "テーマ：ライト", exact: true }).filter({ visible: true }).first();
  await button.waitFor();
  const scaleOf = () => button.evaluate((el) => new DOMMatrix(getComputedStyle(el.firstElementChild).transform).a);
  const box = await button.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await sleep(200);
  const sunk = await scaleOf();
  // 押したときの大きさは 0.97（components/motion.tsx の MOTION.press）
  if (!(sunk < 0.985)) throw new Error(`押しているのにボタンが沈まない（${sunk}）`);
  const outer = await button.boundingBox();
  if (Math.abs(outer.width - box.width) > 0.5) throw new Error("押せる範囲まで縮んだ");
  await page.mouse.up();
  await sleep(900);
  const back = await scaleOf();
  if (Math.abs(back - 1) > 0.005) throw new Error(`離しても元の大きさに戻らない（${back}）`);

  // スイッチのつまみは、ばねで横にすべる。音の設定の説明に、鳴るときを書いてある。Web 版には触覚の強さを出さない
  await goInApp(page, "/settings?section=effects");
  const sw = page.getByRole("switch", { name: "効果音" });
  await sw.waitFor();
  const thumbX = () => sw.evaluate((el) => new DOMMatrix(getComputedStyle(el.lastElementChild.firstElementChild).transform).e);
  if (Math.abs((await thumbX()) - 20) > 1) throw new Error(`オンなのに、つまみが右にない（${await thumbX()}）`);
  await reset();
  await sw.click();
  await sleep(900);
  if (Math.abs(await thumbX()) > 1) throw new Error(`オフにしても、つまみが左へすべらない（${await thumbX()}）`);
  if (!(await feels()).includes("tick")) throw new Error("スイッチを切り替えても手ごたえがない");
  if (!(await visible(page, "送ったとき・Zap・通知のときだけ鳴ります"))) throw new Error("効果音の説明に、鳴るときが書いていない");
  if (await visible(page, "しっかり")) throw new Error("触覚のない Web 版に、触覚の強さを出している");

  // 下のメニューの並べ替え：となりのタブの上に来るたびにカチッ、置いたらコトッ
  await goInApp(page, "/");
  const tab = (name) => page.getByRole("tab", { name: new RegExp(`^${name}`) }).last();
  // 左に 2 つ以上タブがあるもの（DM は左から 3 つ目）を、左へ 2 つ分動かす
  await tab("DM").waitFor();
  await reset();
  const tb = await tab("DM").boundingBox();
  const [cx, cy] = [tb.x + tb.width / 2, tb.y + tb.height / 2];
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await sleep(700);
  // 指の速さで動かす（一度に動かすと、2 つの「カチッ」が同じ瞬間に重なって 1 つにまとまる）
  for (let i = 1; i <= 14; i++) {
    await page.mouse.move(cx - (tb.width * 2 * i) / 14, cy);
    await sleep(30);
  }
  await page.mouse.up();
  await sleep(300);
  const moved = await feels();
  if (moved.filter((f) => f === "tick").length < 2) throw new Error(`となりのタブを越えても、カチッと返さない（${moved.join(",")}）`);
  if (!moved.includes("snap")) throw new Error(`置いたときに、コトッと返さない（${moved.join(",")}）`);

  // 触覚をオフにした人には、何も返さない
  const quiet = await open(user("e2e-feel-off"), { prefs: { haptics: "off" } });
  await quiet.evaluate(() => (window.__noroshiFeel = []));
  await goInApp(quiet, `/thread/${target.id}`);
  await until(() => visible(quiet, "さわってみて"), "投稿が出ない（触覚オフ）");
  await quiet.getByLabel(/^リアクション \d+件。押すと絵文字/).filter({ visible: true }).first().click({ delay: 800 });
  await sleep(300);
  const off = await quiet.evaluate(() => [...window.__noroshiFeel]);
  if (off.length > 0) throw new Error(`触覚をオフにしても手ごたえを返した（${off.join(",")}）`);
  return page;
});

test("手ざわり：リレーに断られたリアクションは、押した瞬間に足した札がふわっと消えて数が戻り、＋ のボタンが小さく首を振る", async () => {
  const me = user("e2e-feel-fail");
  const author = user("e2e-feel-fail-author");
  await profile(author);
  const target = await note(author, "とどかないかも", 60);
  const page = await open(me);
  await watchAnims(page);
  // 消える動き（Vanish）は CSS の transition なので、始まった transition も控える
  await page.evaluate(() => {
    window.__noroshiFeel = [];
    window.__fades = [];
    document.addEventListener("transitionrun", (e) => window.__fades.push({ prop: e.propertyName, text: (e.target.textContent || "").slice(0, 40) }), true);
  });
  await goInApp(page, `/thread/${target.id}`);
  await until(() => visible(page, "とどかないかも"), "投稿が出ない");
  // 札の出入りを動かすのは、投稿が出てしばらくたってから（読み込みで並んだ札は動かさない）
  await sleep(2500);
  await configRelay({ rejectKinds: [7] });
  try {
    await page.getByLabel(/^リアクション \d+件。押すと絵文字/).filter({ visible: true }).first().click({ delay: 800 });
    // 押した瞬間に付けた札（楽観的に足したもの）は、断られたら少し縮みながら薄くなって消える（ぱっと消えない）。
    // テスト用リレーはすぐ断るので、札が出ていたのは一瞬。消える動き（transition）が始まったかで確かめる
    await until(
      async () => (await page.evaluate(() => window.__fades)).some((f) => f.prop === "opacity" && f.text.includes("❤️")),
      "断られた札が、ふわっと消えない（ぱっと消えた・札が出なかった）",
      15_000,
    );
    // 消えたあとは札がなく、＋ の数も戻る
    await until(async () => (await page.getByLabel(/^♥ \d+件/).count()) === 0, "リレーに断られても、付けた札が消えない", 5000);
    if ((await query({ kinds: [7], authors: [me.pk], "#e": [target.id] })).length > 0) throw new Error("断ったはずのリアクションがリレーにある（確かめになっていない）");
    if ((await page.getByLabel(/^リアクション 0件。押すと絵文字/).filter({ visible: true }).count()) === 0) throw new Error("断られたのに、＋ の数が戻らない");
    const shook = (await anims(page)).some((a) => a.frames.includes("translateX(-5px)"));
    if (!shook) throw new Error("断られても、＋ のボタンが首を振らない（元に戻ったことが見えない）");
    const feels = await page.evaluate(() => [...window.__noroshiFeel]);
    if (!feels.includes("error")) throw new Error(`断られたのに「ブブッ」がない（${feels.join(",")}）`);
    // 知らせには「もう一度」が付く
    await until(async () => (await page.getByRole("button", { name: "もう一度", exact: true }).count()) > 0, "断られた知らせに「もう一度」がない", 5000);
  } finally {
    await configRelay(null);
  }
  // 受け取るリレーに戻ったら、同じ操作で付けられ、首は振らない
  await page.evaluate(() => (window.__anims.length = 0));
  await page.getByLabel(/^リアクション \d+件。押すと絵文字/).filter({ visible: true }).first().click({ delay: 800 });
  await until(async () => (await query({ kinds: [7], authors: [me.pk], "#e": [target.id] })).length > 0, "受け取るリレーに戻っても、リアクションが届かない", 15_000);
  await sleep(600);
  if ((await anims(page)).some((a) => a.frames.includes("translateX(-5px)"))) throw new Error("届いたのに、＋ のボタンが首を振った");
  if ((await page.getByLabel(/^♥ 1件、自分も反応済み/).filter({ visible: true }).count()) === 0) throw new Error("届いたのに、札が出ていない");
  return page;
});

test("プロフィールの編集：写真を選んでアイコンを変え、誕生日・ボット・Web サイトを入れ、見え方を確かめて保存する（知らない項目は残す）", async () => {
  const me = user("e2e-pedit");
  await publish(me, {
    kind: 0,
    created_at: now() - 3600,
    content: JSON.stringify({ name: "pedit", display_name: "前の名前", custom_field: "残してね" }),
    tags: [["emoji", "kao", "https://example.com/kao.png"]],
  });
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  await page.goto(`${BASE}/profile-edit`);
  await until(async () => (await page.getByLabel("表示名", { exact: true }).inputValue().catch(() => "")) === "前の名前", "今のプロフィールが読み込まれない", 15_000);
  const saveTop = page.getByRole("button", { name: "保存", exact: true });
  if ((await saveTop.getAttribute("aria-disabled")) !== "true") throw new Error("変えていないのに、保存が押せる");
  await page.getByLabel("表示名", { exact: true }).fill("のろし太郎");
  await page.getByLabel("自己紹介", { exact: true }).fill("丘の上から #のろし");
  // ユーザー名に空白を入れると注意が出て、「元に戻す」で戻る
  await page.getByLabel("ユーザー名", { exact: true }).fill("pe dit");
  await until(() => visible(page, "空白を入れないことをおすすめします"), "ユーザー名の空白に注意が出ない");
  await page.getByLabel("ユーザー名を元に戻す").click();
  if ((await page.getByLabel("ユーザー名", { exact: true }).inputValue()) !== "pedit") throw new Error("元に戻すで戻らない");
  // Web サイトは https:// を付ける
  await page.getByLabel("Web サイト", { exact: true }).fill("example.com/nr");
  await page.getByLabel("誕生日の月").click();
  await until(async () => (await page.getByLabel("Web サイト", { exact: true }).inputValue()) === "https://example.com/nr", "Web サイトに https:// が付かない");
  await page.getByLabel("誕生日の月").fill("3");
  await page.getByLabel("誕生日の日").fill("14");
  await page.getByRole("switch", { name: "ボットのアカウント" }).click();
  // NIP-05 は形を確かめる
  await page.getByLabel("NIP-05", { exact: true }).fill("あいう");
  await until(() => visible(page, "名前@ドメイン の形で入れてください（例：name@example.com）"), "NIP-05 の形の間違いを知らせない");
  await page.getByLabel("NIP-05", { exact: true }).fill("");
  // アイコン：押すとメニュー →「写真を選ぶ」
  await page.getByLabel("アイコンを変える").click();
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByText("写真を選ぶ", { exact: true }).click()]);
  await chooser.setFiles(path.join(ROOT, "assets/icon/icon-512.png"));
  await until(async () => {
    await page.getByLabel("画像の URL を開く").click().catch(() => {});
    return (await page.getByLabel("アイコン画像の URL", { exact: true }).inputValue().catch(() => "")).startsWith(`${BASE}/blossom/`);
  }, "選んだ写真がアイコンにならない", 15_000);
  // 見え方
  await page.getByRole("tab", { name: "見え方" }).click();
  await until(() => visible(page, "のろし太郎"), "見え方に新しい名前が出ない");
  for (const t of ["3月14日", "ボット", "example.com/nr"]) if (!(await visible(page, t))) throw new Error(`見え方に「${t}」が出ない`);
  await saveTop.click();
  const latest = async () => (await query({ kinds: [0], authors: [me.pk] })).sort((a, b) => b.created_at - a.created_at)[0];
  await until(async () => JSON.parse((await latest()).content).display_name === "のろし太郎", "保存しても kind 0 が変わらない", 15_000);
  const ev = await latest();
  const c = JSON.parse(ev.content);
  if (c.custom_field !== "残してね") throw new Error("知らない項目が消えた");
  if (!ev.tags.some((t) => t[0] === "emoji" && t[1] === "kao")) throw new Error("kind 0 のタグが消えた");
  if (c.website !== "https://example.com/nr" || c.about !== "丘の上から #のろし" || c.name !== "pedit") throw new Error(`中身が違う：${ev.content}`);
  if (c.bot !== true || c.birthday?.month !== 3 || c.birthday?.day !== 14 || "year" in c.birthday) throw new Error(`誕生日・ボットが違う：${ev.content}`);
  if (!String(c.picture).startsWith(`${BASE}/blossom/`)) throw new Error("アイコンの URL が入っていない");
  // プロフィールに誕生日とボットが出る
  await page.goto(`${BASE}/user/${me.pk}`);
  await until(() => visible(page, "3月14日"), "プロフィールに誕生日が出ない", 15_000);
  if (!(await visible(page, "ボット"))) throw new Error("プロフィールにボットの印が出ない");
  return page;
});

test("バッジ：もらったバッジは飾る前からプロフィールに出て、編集で飾ると並びが決まり、自分のバッジを作ってフォローの人に贈る", async () => {
  const me = user("e2e-badge-me");
  const issuer = user("e2e-badge-issuer");
  const friend = user("e2e-badge-friend");
  for (const u of [issuer, friend]) await profile(u);
  await profile(me);
  await contacts(me, [friend]);
  await publish(issuer, { kind: 30009, content: "", tags: [["d", "e2e-meetup"], ["name", "のろし会 参加"], ["description", "来てくれてありがとう"]] });
  const award = await publish(issuer, { kind: 8, content: "", tags: [["a", `30009:${issuer.pk}:e2e-meetup`], ["p", me.pk]] });
  const page = await open(me);
  // 飾る前でも、もらったバッジはプロフィールに出る（もらった順）
  await page.goto(`${BASE}/user/${me.pk}`);
  await until(async () => (await page.getByLabel("バッジ：のろし会 参加").count()) > 0, "飾る前に、もらったバッジがプロフィールに出ない", 15_000);
  if (!(await visible(page, "1 個（もらった順）"))) throw new Error("飾っていないバッジに「もらった順」と出ない");
  await page.goto(`${BASE}/profile-edit`);
  await until(async () => (await page.getByLabel(/^バッジ：のろし会 参加（新しい）/).count()) > 0, "もらったバッジが NEW つきで出ない", 15_000);
  await page.getByLabel("のろし会 参加 を飾る").click();
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await until(
    async () =>
      (await query({ kinds: [30008], authors: [me.pk] })).some(
        (e) => e.tags.some((t) => t[0] === "a" && t[1] === `30009:${issuer.pk}:e2e-meetup`) && e.tags.some((t) => t[0] === "e" && t[1] === award.id),
      ),
    "飾ったバッジ（kind 30008）が保存されない",
    15_000,
  );
  if ((await query({ kinds: [0], authors: [me.pk] })).length > 1) throw new Error("バッジだけ変えたのに、プロフィール（kind 0）まで上げ直した");
  await page.goto(`${BASE}/user/${me.pk}`);
  await until(async () => (await page.getByLabel("バッジ：のろし会 参加").count()) > 0, "プロフィールにバッジが出ない", 15_000);
  // 自分のバッジを作って贈る（まとめの画面の「作った」）
  await page.goto(`${BASE}/badges`);
  await page.getByRole("tab", { name: "作った" }).click();
  await page.getByText("バッジを作る", { exact: true }).click();
  await page.getByLabel("バッジの名前").fill("e2e 手作り");
  await page.getByText("作る", { exact: true }).click();
  await until(async () => (await query({ kinds: [30009], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "name" && t[1] === "e2e 手作り")), "バッジ（kind 30009）が作られない", 15_000);
  await until(async () => (await page.getByLabel("「e2e 手作り」を贈る").count()) > 0, "作ったバッジが一覧に出ない", 15_000);
  await page.getByLabel("「e2e 手作り」を贈る").click();
  await page.getByText("フォローの人から選ぶ").click();
  await page.getByLabel("贈る人を名前でさがす").fill(friend.name);
  await page.getByRole("checkbox", { name: friend.name, exact: true }).click();
  await page.getByText("1 人に贈る").click();
  await until(async () => (await query({ kinds: [8], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "p" && t[1] === friend.pk)), "バッジを贈れない（kind 8）", 15_000);
  await until(() => visible(page, "1 人に贈りました"), "贈った人数が出ない", 15_000);
  return page;
});

test("スタンプはひとつの投稿にいくつも付けられ、付けたものだけを取り消せる", async () => {
  const me = user("e2e-multi-react");
  const author = user("e2e-multi-reacted");
  await profile(author);
  const target = await note(author, "いくつでもどうぞ", 60);
  // 文字スタンプは、はじめて使うときに画像を自分の画像サーバーへ置く（テストの Blossom のまね）
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  await page.goto(`${BASE}/thread/${target.id}`);
  await until(() => visible(page, "いくつでもどうぞ"), "投稿が出ない");
  const mine = async () => (await query({ kinds: [7], authors: [me.pk], "#e": [target.id] })).map((e) => e.content);
  const plus = () => page.getByLabel(/^リアクション \d+件/).filter({ visible: true }).first();
  // ❤️ → 🔥 → 文字スタンプ「えらい」を順に付ける（付け替えにならない）
  await plus().click();
  await page.getByLabel("❤️ いいね").first().click();
  await until(async () => (await mine()).includes("+"), "❤️ が送られない");
  await plus().click();
  await page.getByLabel("🔥", { exact: true }).first().click();
  await until(async () => (await mine()).includes("🔥"), "2 つ目（🔥）が送られない");
  await plus().click();
  await page.getByLabel("文字スタンプ えらい", { exact: true }).first().click();
  await until(async () => (await mine()).includes(":noroshi_moji_erai:"), "3 つ目（文字スタンプ）が送られない", 15_000);
  if ((await query({ kinds: [5], authors: [me.pk] })).length > 0) throw new Error("スタンプを足したのに、前のリアクションを取り消した");
  for (const label of [/^♥ 1件、自分も反応済み/, /^🔥 1件、自分も反応済み/, /^:noroshi_moji_erai: 1件、自分も反応済み/])
    await until(async () => (await page.getByLabel(label).count()) > 0, `付けたスタンプ（${label}）が投稿の下に並ばない`);
  // 🔥 だけを取り消す
  const fire = (await query({ kinds: [7], authors: [me.pk], "#e": [target.id] })).find((e) => e.content === "🔥");
  await page.getByLabel(/^🔥 1件、自分も反応済み/).first().click();
  await until(async () => (await query({ kinds: [5], authors: [me.pk] })).some((d) => d.tags.some((t) => t[0] === "e" && t[1] === fire.id)), "🔥 だけを取り消せない");
  const del = (await query({ kinds: [5], authors: [me.pk] }))[0];
  if (del.tags.filter((t) => t[0] === "e").length !== 1) throw new Error("🔥 のほかのリアクションまで取り消した");
  if ((await page.getByLabel(/^♥ 1件、自分も反応済み/).count()) === 0) throw new Error("🔥 を取り消したら ❤️ まで消えた");
  // 残りを全部取り消す
  await plus().click();
  await page.getByText("付けたリアクションを全部取り消す（2）").click();
  await until(async () => (await query({ kinds: [5], authors: [me.pk] })).some((d) => d.tags.filter((t) => t[0] === "e").length === 2), "全部取り消すで、残りの 2 つが取り消されない");
  return page;
});

test("新しく作ったアカウントで、そのまま投稿・いいね・フォロー・DM ができる（小さな画面）", async () => {
  const friend = user("e2e-friend");
  await profile(friend);
  const hello = await note(friend, "はじめまして、の相手", 60);
  const page = await openFresh({ width: 375, height: 667 });
  const pk = await createAccount(page, "e2e-はじめて", "first password");
  await until(() => visible(page, "フォロー"), "作ったあとホームが出ない", 15_000);
  await until(() => visible(page, "アカウントを作りました"), "作ったことを知らせない");
  // 投稿
  await page.goto(`${BASE}/compose`);
  await page.getByLabel("投稿の本文").fill("はじめての投稿");
  // 開き直したので、鍵のパスワードを聞かれたら答える
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  const unlock = async () => {
    if (await visible(page, "鍵のロックを解除")) {
      await page.getByLabel("パスワード", { exact: true }).fill("first password");
      await page.getByRole("button", { name: "解除" }).click();
    }
  };
  await sleep(500);
  await unlock();
  await until(async () => (await query({ kinds: [1], authors: [pk] })).some((e) => e.content === "はじめての投稿"), "新しいアカウントで投稿できない", 15_000);
  // いいね・フォロー（相手のプロフィールから）
  await page.goto(`${BASE}/user/${friend.pk}`);
  await unlock();
  await until(() => visible(page, "はじめまして、の相手"), "相手の投稿が出ない");
  // 新しく作ったアカウントは、はじめの見た目（シンプル）：ハートを押すと ❤️（2026-11-19。長押しは絵文字を選ぶ）
  // プロフィールの名刺（バッジ・のろしの記録）が読み込み終わって、投稿の位置が落ち着いてから押す
  const likeButton = page.getByLabel(/^いいね \d+件。押すと/).filter({ visible: true }).first();
  await likeButton.scrollIntoViewIfNeeded();
  await sleep(1500);
  await likeButton.scrollIntoViewIfNeeded();
  await likeButton.click();
  await sleep(300);
  await unlock();
  await until(async () => (await query({ kinds: [7], authors: [pk], "#e": [hello.id] })).length > 0, "新しいアカウントでいいねできない");
  await page.getByText("フォロー", { exact: true }).filter({ visible: true }).last().click();
  await sleep(300);
  await unlock();
  await until(async () => (await query({ kinds: [3], authors: [pk] })).some((e) => e.tags.some((t) => t[0] === "p" && t[1] === friend.pk)), "新しいアカウントでフォローできない");
  // DM
  await page.goto(`${BASE}/dm/${friend.pk}`);
  await unlock();
  await page.getByLabel("メッセージ", { exact: true }).fill("よろしくお願いします");
  await page.getByLabel("送信", { exact: true }).click();
  await sleep(300);
  await unlock();
  await until(async () => (await query({ kinds: [1059], "#p": [friend.pk] })).length > 0, "新しいアカウントで DM を送れない", 15_000);
  return page;
});

test("フォロー一覧（kind 3）がまだないアカウントでも、確かめてからフォローできる", async () => {
  const me = user("e2e-nofollows");
  const other = user("e2e-first-follow");
  await profile(other);
  const page = await open(me);
  await page.goto(`${BASE}/user/${other.pk}`);
  await until(() => visible(page, "e2e-first-follow"), "プロフィールが出ない");
  await page.getByText("フォロー", { exact: true }).filter({ visible: true }).last().click();
  await until(async () => (await query({ kinds: [3], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "p" && t[1] === other.pk)), "フォローできない");
  if (!page.dialogs.some((d) => d.includes("フォロー一覧を新しく作りますか"))) throw new Error("空から作る前に確かめていない");
  return page;
});

test("反応がたくさんある投稿が並んでも、ホームが固まらない", async () => {
  const me = user("e2e-busy");
  const author = user("e2e-popular");
  await profile(author);
  await contacts(me, [author]);
  // 20 件の投稿に、それぞれ 80 件のいいね（ちがう人から）
  const fans = Array.from({ length: 80 }, () => generateSecretKey());
  for (let i = 0; i < 20; i++) {
    const n = await note(author, `人気の投稿 ${i}`, 600 + i * 30);
    await Promise.all(fans.map((sk) => sendRaw(finalizeEvent({ kind: 7, created_at: now() - 60, tags: [["e", n.id], ["p", author.pk]], content: "+" }, sk))));
  }
  const page = await open(me);
  // 描画のすき間（固まっていた時間）を数える
  await page.evaluate(() => {
    window.__gaps = [];
    let last = performance.now();
    const loop = (t) => {
      if (t - last > 100) window.__gaps.push(t - last);
      last = t;
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  });
  await until(() => visible(page, "人気の投稿 0"), "投稿が出ない", 15_000);
  await sleep(4000);
  const gaps = await page.evaluate(() => window.__gaps);
  const total = gaps.reduce((a, b) => a + b, 0);
  if (total > 900 || Math.max(0, ...gaps) > 500) throw new Error(`画面が固まった（合計 ${Math.round(total)}ms、最長 ${Math.round(Math.max(0, ...gaps))}ms）`);
  return page;
});

// リレーを止めるので、いちばん最後に置く（止めるとリレーの中身は空になる）
test("リレーが止まって戻ったら、「つなぎ直す」ですぐにつながる", async () => {
  const me = user("e2e-reconnect");
  const page = await open(me);
  await until(() => visible(page, "1/1 リレー"), "リレーにつながらない");
  await restartRelay();
  await reconnected(page);
  return page;
});
