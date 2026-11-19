// 外の人に配ったあとの点検（2026-11-12）：DM・リンク・送信の取り消し
import { finalizeEvent, generateSecretKey, nip17, nip19, nip59 } from "nostr-tools";
import path from "node:path";
import { BASE, ROOT, blackhole, composeBox, contacts, createAccount, goInApp, now, open, openFresh, profile, query, sendRaw, sleep, test, until, user, visible } from "../harness.mjs";

test("DM の守り：知らない人・ミュートした人が宛先に友だちを足した「グループ」にしても受信箱に入れず、宛先に自分のいないグループは読まず、細工した名前のスタンプで会話が壊れない", async () => {
  const me = user("e2e-dmguard-me");
  const friend = user("e2e-dmguard-friend");
  const stranger = user("e2e-dmguard-stranger");
  const harasser = user("e2e-dmguard-harasser");
  const bystander = user("e2e-dmguard-bystander");
  for (const u of [me, friend, stranger, harasser, bystander]) await profile(u);
  await contacts(me, [friend]);
  await contacts(friend, [me]);
  const groupFrom = (from, content, to) =>
    sendRaw(nip59.wrapEvent({ kind: 14, created_at: now(), content, tags: [...to.map((u) => ["p", u.pk]), ["subject", "にせの会"]] }, from.sk, me.pk));
  // 知らない人：宛先に自分の友だちを足して「グループ」にする（友だちには何も届かない）
  await groupFrom(stranger, "にせのグループへようこそ", [me, friend]);
  // ミュートした人：同じやり方
  await groupFrom(harasser, "ミュートしたのに届く", [me, friend]);
  // 宛先（p タグ）に自分がいない「グループ」を、自分宛ての封筒に入れる
  await groupFrom(stranger, "宛先に自分がいない", [friend, bystander]);
  await sendRaw(nip17.wrapEvent(friend.sk, { publicKey: me.pk }, "友だちからの DM です"));
  // スタンプだけのメッセージの名前を、オブジェクトの持ちもの（constructor）にする
  await sendRaw(nip59.wrapEvent({ kind: 14, created_at: now() + 1, content: ":constructor:", tags: [["p", me.pk], ["emoji", "a", "https://example.com/a.png"]] }, friend.sk, me.pk));
  const page = await open(me, { prefs: { mutedPubkeys: [harasser.pk] } });
  await goInApp(page, "/dm");
  await until(() => visible(page, /e2e-dmguard-friend/), "友だちの DM が出ない", 20_000);
  await until(() => visible(page, "リクエスト 1"), "知らない人の「グループ」がリクエストに分かれない（受信箱に入っている）", 20_000);
  for (const text of ["にせのグループへようこそ", "ミュートしたのに届く", "宛先に自分がいない"]) {
    if (await visible(page, text)) throw new Error(`受信箱に出ている：${text}`);
  }
  await page.getByRole("tab", { name: /知らない人からのリクエスト 1 件/ }).click();
  await until(() => visible(page, "にせのグループへようこそ"), "リクエストを開いても、知らない人のグループが出ない");
  if (await visible(page, "ミュートしたのに届く")) throw new Error("ミュートした人の「グループ」がリクエストに出ている");
  if (await visible(page, "宛先に自分がいない")) throw new Error("宛先に自分のいないグループを読んでいる");
  // 細工した名前のスタンプ：画像にせず、文のまま出す（前は URL の代わりに関数を画像の部品に渡していた）
  await goInApp(page, `/dm/${friend.pk}`);
  await until(() => visible(page, "友だちからの DM です"), "友だちとの会話が開かない", 15_000);
  await until(() => visible(page, ":constructor:"), "「:constructor:」が文として出ない（画像の部品に関数を渡している）");
  return page;
});

test("DM：でたらめな封筒（開けない kind 1059）を送られても、「読めませんでした」に残さない（鍵が手元にあるとき）", async () => {
  const friend = user("e2e-junk-friend");
  await profile(friend);
  const page = await openFresh();
  const pk = await createAccount(page, "e2e-junk-me");
  await page.getByText("フォロー", { exact: true }).first().waitFor({ timeout: 20_000 });
  // 自分宛ての封筒はだれでも作れる。中身は暗号文ではない
  for (let i = 0; i < 3; i++) await sendRaw(finalizeEvent({ kind: 1059, created_at: now() - i, tags: [["p", pk]], content: `これは封筒ではありません ${i}` }, generateSecretKey()));
  await sendRaw(nip17.wrapEvent(friend.sk, { publicKey: pk }, "本物の DM"));
  await goInApp(page, "/dm");
  await until(() => visible(page, "本物の DM"), "本物の DM が出ない", 20_000);
  await sleep(2000);
  if (await visible(page, /メッセージを読めませんでした/)) throw new Error("でたらめな封筒が「読めませんでした」に残っている");
  return page;
});

test("投稿：画像の説明（ALT）に秘密鍵が入っていたら送らない（imeta タグで公開されるところだった）", async () => {
  const me = user("e2e-altsec-me");
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("説明に鍵を貼ってしまった写真");
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByLabel("画像・動画を添付").click()]);
  await chooser.setFiles(path.join(ROOT, "assets/icon/icon-512.png"));
  await until(async () => (await page.getByLabel("添付 1 に説明を付ける").count()) > 0, "選んだ写真が下に並ばない");
  await page.getByLabel("添付 1 に説明を付ける").click();
  await page.getByLabel("画像の説明").fill(`控え ${nip19.nsecEncode(generateSecretKey())}`);
  await page.getByText("説明を付ける").click();
  await until(async () => (await page.getByLabel(/^添付 1（置いています）/).count()) === 0, "写真を置き終わらない");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
  await until(() => page.dialogs.some((d) => /秘密鍵/.test(d)), "説明に秘密鍵が入っているのに、止めない");
  await sleep(1500);
  if ((await query({ kinds: [1], authors: [me.pk] })).length > 0) throw new Error("秘密鍵の入った説明つきの投稿が上がった");
  // 打った文は残っている
  if (!(await page.locator("textarea").first().inputValue()).includes("説明に鍵を貼ってしまった写真")) throw new Error("止めたときに、打った文が消えた");
  return page;
});

test("リンクから開く画面：おすすめのフィード（DVM）は押すまで頼まない・投稿画面は text が 2 つあっても落ちない・Zap は投稿と別の人を書いても、その人を宛先にしない", async () => {
  const me = user("e2e-links-me");
  const other = user("e2e-links-other");
  await profile(me);
  await profile(other);
  const dvm = user("e2e-links-dvm");
  const page = await open(me);
  // リンクで開いただけでは、自分の鍵で署名した依頼（kind 5300）を出さない
  await page.goto(`${BASE}/dvm-feed/${dvm.pk}`);
  await until(() => visible(page, "このフィードを読み込みますか？"), "リンクから開いた DVM のフィードで、読み込むかを聞かない", 15_000);
  await sleep(2500);
  if ((await query({ kinds: [5300], authors: [me.pk] })).length > 0) throw new Error("リンクから開いただけで、DVM への依頼に署名して出している");
  await page.getByRole("button", { name: "読み込む" }).click();
  await until(async () => (await query({ kinds: [5300], authors: [me.pk] })).length > 0, "「読み込む」を押しても頼まない", 15_000);
  // text が 2 つ書かれたリンク（配列で届く）でも、投稿画面が開く
  await page.goto(`${BASE}/compose?text=a&text=b`);
  await until(() => composeBox(page).isVisible(), "text が 2 つあるリンクで、投稿画面が開かない", 15_000);
  // 投稿（読み込めないもの）と別の人の両方を書いたリンク：その人を宛先として出さない
  await page.goto(`${BASE}/zap?event=${"0".repeat(63)}1&pubkey=${other.pk}`);
  await sleep(2500);
  if (await visible(page, /e2e-links-other に/)) throw new Error("投稿への Zap のリンクで、リンクに書かれた別の人を宛先に出している");
  return page;
});

test("送信の取り消し：続けて 2 つ投稿しても 1 つ目の「取り消す」が残り、上げはじめたあとは「取り消す」を出さない（押しても何も起きないボタンを残さない）", async () => {
  const me = user("e2e-undo2-me");
  const page = await open(me, { prefs: { undoSend: true } });
  await until(() => visible(page, "1/1 リレー"), "リレーにつながらない");
  const post = async (text) => {
    await page.getByLabel("投稿する（のろしを上げる）").filter({ visible: true }).first().click();
    await page.locator("textarea").first().fill(text);
    await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  };
  await post("1 つ目（取り消す）");
  await until(() => page.getByRole("button", { name: "取り消す" }).first().isVisible(), "「取り消す」が出ない");
  await post("2 つ目（上げる）");
  await until(async () => (await page.getByRole("button", { name: "取り消す" }).count()) === 2, "2 つ目を投稿したら、1 つ目の「取り消す」が消えた");
  // 古いほうが先に並ぶ
  await page.getByRole("button", { name: "取り消す" }).first().click();
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "2 つ目（上げる）"), "2 つ目が上がらない", 15_000);
  await sleep(1500);
  if ((await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "1 つ目（取り消す）")) throw new Error("取り消した 1 つ目が上がった");
  // 上げはじめたあと（リレーの返事を待っているあいだ）：接続を黙らせて、返事を遅らせる
  await sleep(1500);
  await page.getByLabel("投稿する（のろしを上げる）").filter({ visible: true }).first().click();
  await page.locator("textarea").first().fill("3 つ目（黙った接続）");
  await blackhole();
  const pressed = Date.now();
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(() => page.getByRole("button", { name: "取り消す" }).first().isVisible(), "3 つ目の「取り消す」が出ない");
  // 取り消しの時間（5 秒）が過ぎて、上げはじめた。リレーはまだ返事をしていない
  await sleep(Math.max(0, 6200 - (Date.now() - pressed)));
  if ((await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "3 つ目（黙った接続）")) throw new Error("確かめる前に届いてしまった（接続を黙らせられていない）");
  if (!(await visible(page, /のろしを上げます/))) throw new Error("上げているあいだの知らせが出ていない");
  if ((await page.getByRole("button", { name: "取り消す" }).count()) > 0) throw new Error("上げはじめたあとも「取り消す」が残っている（押しても取り消せない）");
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "3 つ目（黙った接続）"), "黙った接続のあと、3 つ目が届かない", 25_000);
  return page;
});

test("はじめての人：投稿のないアカウントのマイページが読み込み中のままにならず、フォローがないときの「トレンドを見る」でホームがトレンドに替わる", async () => {
  const me = user("e2e-newbie-me");
  await profile(me);
  const page = await open(me);
  // 投稿が 1 件もない：前は、絞り込み（返信を除く）のためにさかのぼろうとして、ずっと読み込み中の影のままだった
  await goInApp(page, "/profile");
  await until(() => visible(page, "投稿はまだありません"), "投稿のないアカウントのマイページが、読み込み中のまま", 20_000);
  // さがす →「トレンドを見る」：ホームに出していないフィードでも、足してから切り替える（前は押しても何も起きなかった）
  await goInApp(page, "/search");
  await page.getByRole("button", { name: "トレンドを見る" }).click();
  await until(async () => (await page.getByRole("tab", { name: /トレンド/ }).count()) > 0, "「トレンドを見る」を押しても、ホームにトレンドが出ない", 15_000);
  if (await visible(page, "まだ誰もフォローしていません")) throw new Error("「トレンドを見る」を押したのに、フォローのフィード（まだ誰もフォローしていません）のまま");
  return page;
});
