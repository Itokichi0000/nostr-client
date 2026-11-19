// Amethyst・細かい動き（書く）（返信の通知先・nostr: の形・秘密鍵を止める・@ の候補の並び・Zap の金額・メニューからフォロー・設定の検索・文字の大きさ）
import path from "node:path";
import { generateSecretKey, nip19 } from "nostr-tools";
import { composeBox, composeTool, contacts, goInApp, note, noteMenuItem, now, open, profile, publish, query, sleep, test, until, user, visible } from "../harness.mjs";

/** SHOT=フォルダ のとき、この画面を撮って残す（見た目を確かめるため） */
const uxShot = async (page, name) => {
  if (!process.env.SHOT) return;
  await sleep(600);
  await page.screenshot({ path: path.join(process.env.SHOT, `ux2-${name}.png`) });
};

test("Amethyst・細かい動き（書く）：返信の「通知が届く人」で 1 人外すと、その人の p タグを付けない（返信先の作者は外せない）", async () => {
  const me = user("e2e-ux2-aud-me");
  const author = user("e2e-ux2-aud-author");
  const b = user("e2e-ux2-aud-b");
  const c = user("e2e-ux2-aud-c");
  await Promise.all([profile(author), profile(b), profile(c)]);
  const target = await publish(author, { kind: 1, created_at: now() - 60, content: "みんなで話そう ux2", tags: [["p", b.pk], ["p", c.pk]] });
  const page = await open(me);
  await goInApp(page, `/compose?reply=${target.id}`);
  await until(() => visible(page, "みんなで話そう ux2"), "返信先が出ない", 15_000);
  const row = page.getByLabel(/^通知が届く人：3 人/).filter({ visible: true });
  await until(async () => (await row.count()) > 0, "返信の「通知が届く人」が出ない（3 人）");
  await row.first().click();
  const authorSwitch = page.getByRole("switch", { name: "e2e-ux2-aud-author に知らせる" });
  await until(async () => (await authorSwitch.count()) > 0, "通知が届く人のシートに、返信先の人が出ない");
  if (!(await authorSwitch.first().isDisabled())) throw new Error("返信先の作者を外せてしまう");
  await uxShot(page, "audience-sheet");
  const bSwitch = page.getByRole("switch", { name: "e2e-ux2-aud-b に知らせる" });
  await bSwitch.click();
  await until(async () => (await bSwitch.getAttribute("aria-checked")) === "false", "外した人のスイッチが切れない");
  await page.getByRole("button", { name: "閉じる", exact: true }).last().click();
  await until(async () => (await page.getByLabel(/^通知が届く人：2 人（1 人を外しています）/).count()) > 0, "外したことが投稿画面に出ない");
  await uxShot(page, "audience-row");
  await composeBox(page).fill("返信です（b さんには知らせない）");
  await page.getByText("返信する").last().click();
  let reply;
  await until(async () => {
    [reply] = await query({ kinds: [1], authors: [me.pk] });
    return !!reply;
  }, "返信がリレーに届かない", 15_000);
  const ps = reply.tags.filter((t) => t[0] === "p").map((t) => t[1]);
  if (!ps.includes(author.pk)) throw new Error("返信先の作者の p タグがない");
  if (!ps.includes(c.pk)) throw new Error("外していない人の p タグがない");
  if (ps.includes(b.pk)) throw new Error("外した人の p タグが付いている");
  if (!reply.tags.some((t) => t[0] === "e" && t[1] === target.id)) throw new Error("返信先の e タグがない");
  return page;
});

test("Amethyst・細かい動き（書く）：本文に貼った npub・nevent・naddr（nostr: なし）は nostr: の形になり、人には p タグ、投稿には q タグが付く（URL の中・壊れたものは触らない）", async () => {
  const me = user("e2e-ux2-ref-me");
  const friend = user("e2e-ux2-ref-friend");
  await profile(friend);
  const post = await note(friend, "引用される投稿 ux2", 60);
  const npub = nip19.npubEncode(friend.pk);
  const nevent = nip19.neventEncode({ id: post.id, author: friend.pk });
  const naddr = nip19.naddrEncode({ kind: 30023, pubkey: friend.pk, identifier: "ux2-kiji" });
  // チェックサムの合わない npub（最後の 1 文字を変える）
  const bad = `${npub.slice(0, -1)}${npub.endsWith("q") ? "p" : "q"}`;
  const page = await open(me);
  await goInApp(page, "/compose");
  await composeBox(page).fill(`こんにちは${npub} さん\n（${nevent}）\n記事 @${naddr}\nURL https://njump.me/${npub}\n壊れた ${bad}`);
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
  let ev;
  await until(async () => {
    [ev] = await query({ kinds: [1], authors: [me.pk] });
    return !!ev;
  }, "投稿がリレーに届かない", 15_000);
  const c = ev.content;
  if (!c.includes(`こんにちはnostr:${npub} さん`)) throw new Error(`日本語のすぐあとの npub に nostr: が付かない：${c}`);
  if (!c.includes(`（nostr:${nevent}）`)) throw new Error(`かっこの中の nevent に nostr: が付かない：${c}`);
  if (!c.includes(`記事 nostr:${naddr}`)) throw new Error(`@naddr が nostr: の形にならない：${c}`);
  if (!c.includes(`https://njump.me/${npub}`) || c.includes("njump.me/nostr:")) throw new Error(`URL の中の npub を書き換えた：${c}`);
  if (!c.includes(`壊れた ${bad}`) || c.includes(`nostr:${bad}`)) throw new Error(`壊れた npub に nostr: を付けた：${c}`);
  if (!ev.tags.some((t) => t[0] === "p" && t[1] === friend.pk)) throw new Error("貼った npub の人に p タグが付かない（通知が届かない）");
  if (!ev.tags.some((t) => t[0] === "q" && t[1] === post.id)) throw new Error("貼った nevent に q タグが付かない");
  if (!ev.tags.some((t) => t[0] === "q" && t[1] === `30023:${friend.pk}:ux2-kiji`)) throw new Error("貼った naddr に q タグが付かない");
  return page;
});

test("Amethyst・細かい動き（書く）：秘密鍵（nsec）を投稿・DM に書いて送ろうとすると止めて、わけを出す（送らない・打った文は残る）", async () => {
  const me = user("e2e-ux2-nsec-me");
  const friend = user("e2e-ux2-nsec-friend");
  await profile(friend);
  const nsec = nip19.nsecEncode(generateSecretKey());
  const page = await open(me);
  await goInApp(page, "/compose");
  await composeBox(page).fill(`鍵のメモ ${nsec}`);
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
  await until(() => page.dialogs.some((d) => d.includes("秘密鍵が入っています")), "nsec を書いて投稿しようとしても止めない");
  await sleep(1500);
  if ((await query({ kinds: [1], authors: [me.pk] })).length > 0) throw new Error("秘密鍵の入った投稿がリレーに届いた");
  if (!(await composeBox(page).inputValue()).includes(nsec)) throw new Error("止めたあと、打った文が消えた");
  // DM でも止める
  const before = page.dialogs.length;
  await goInApp(page, `/dm/${friend.pk}`);
  await page.getByLabel("メッセージ", { exact: true }).fill(`これ ${nsec.toUpperCase()}`);
  await page.getByLabel("送信", { exact: true }).click();
  await until(() => page.dialogs.slice(before).some((d) => d.includes("秘密鍵が入っています")), "DM に nsec を書いて送ろうとしても止めない");
  await sleep(1500);
  if ((await query({ kinds: [1059], "#p": [friend.pk] })).length > 0) throw new Error("秘密鍵の入った DM が送られた");
  if (!(await page.getByLabel("メッセージ", { exact: true }).inputValue()).includes(nsec.toUpperCase())) throw new Error("DM で止めたあと、打った文が消えた");
  // npub はふつうに送れる（止めすぎない）
  await page.getByLabel("メッセージ", { exact: true }).fill(`公開鍵は ${nip19.npubEncode(me.pk)} です`);
  await page.getByLabel("送信", { exact: true }).click();
  await until(async () => (await query({ kinds: [1059], "#p": [friend.pk] })).length > 0, "npub を書いた DM まで止めた", 15_000);
  return page;
});

test("Amethyst・細かい動き（書く）：返信の @ の候補は、そのスレッドの人が先頭（フォローしている人より先）", async () => {
  const me = user("e2e-ux2-men-me");
  const author = user("e2e-ux2-men-b-author");
  const inThread = user("e2e-ux2-men-c-thread");
  const followed = user("e2e-ux2-men-a-follow");
  await Promise.all([profile(author), profile(inThread), profile(followed)]);
  await contacts(me, [followed]);
  const target = await publish(author, { kind: 1, created_at: now() - 60, content: "スレッドです ux2men", tags: [["p", inThread.pk]] });
  const page = await open(me);
  await goInApp(page, `/compose?reply=${target.id}`);
  await until(() => visible(page, "スレッドです ux2men"), "返信先が出ない", 15_000);
  await sleep(1500);
  await composeBox(page).fill("@e2e-ux2-men");
  const picks = page.getByLabel(/^e2e-ux2-men-.* をメンション$/).filter({ visible: true });
  await until(async () => (await picks.count()) >= 3, "@ の候補が 3 人出ない", 15_000);
  const labels = await picks.evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
  if (!labels[0]?.startsWith("e2e-ux2-men-b-author")) throw new Error(`候補の先頭が返信先の人でない：${labels.join(" / ")}`);
  if (!labels[1]?.startsWith("e2e-ux2-men-c-thread")) throw new Error(`2 番目がスレッドの人でない：${labels.join(" / ")}`);
  if (labels.findIndex((l) => l?.startsWith("e2e-ux2-men-a-follow")) < 2) throw new Error(`フォローしている人がスレッドの人より先：${labels.join(" / ")}`);
  await uxShot(page, "mentions");
  return page;
});

test("Amethyst・細かい動き（書く）：Zap の金額の並びを設定で変えると、Zap の画面の札と ⚡ の長押しのメニューに出る", async () => {
  const me = user("e2e-ux2-zap-me");
  const friend = user("e2e-ux2-zap-friend");
  await profile(friend);
  const post = await note(friend, "Zap の金額の並び ux2", 60);
  const page = await open(me);
  await goInApp(page, "/settings?section=wallet");
  const sixth = page.getByLabel("Zap の金額 6");
  await until(async () => (await sixth.count()) > 0, "設定に Zap の金額の並びがない");
  if ((await sixth.inputValue()) !== "21000") throw new Error(`初めの並びの 6 つ目が 21000 でない：${await sixth.inputValue()}`);
  await sixth.fill("5000");
  await sixth.press("Enter");
  await until(() => visible(page, "いまの並び：21・100・210・1,000・2,100・5,000 sats"), "金額の並びが変わらない");
  // 「既定の金額」の札も同じ並び
  if ((await page.getByRole("button", { name: "5,000", exact: true }).filter({ visible: true }).count()) === 0) throw new Error("既定の金額の札に、変えた金額が出ない");
  await uxShot(page, "zap-settings");
  // Zap の画面の札
  await goInApp(page, `/zap?event=${post.id}`);
  await until(async () => (await page.getByRole("button", { name: "5,000", exact: true }).filter({ visible: true }).count()) > 0, "Zap の画面に、変えた金額の札が出ない", 15_000);
  if ((await page.getByRole("button", { name: "21,000", exact: true }).filter({ visible: true }).count()) > 0) throw new Error("外した金額（21,000）が Zap の画面に残っている");
  await uxShot(page, "zap-screen");
  // ⚡ の長押しのメニュー（いつもの金額が先頭、並びの金額が続く。長押しだけでは送らない）
  await goInApp(page, `/thread/${post.id}`);
  await until(() => visible(page, "Zap の金額の並び ux2"), "投稿の画面に移れない", 15_000);
  await page.getByLabel(/^Zap 0 sats。長押しで金額を選んで/).filter({ visible: true }).first().click({ delay: 800 });
  await until(() => visible(page, "5,000 sats"), "⚡ の長押しで金額の並びが出ない");
  if (!(await visible(page, "いつもの金額"))) throw new Error("⚡ の長押しのメニューに、いつもの金額の印がない");
  await uxShot(page, "zap-longpress");
  if (await visible(page, "21,000 sats")) throw new Error("外した金額が ⚡ の長押しのメニューに残っている");
  return page;
});

test("Amethyst・細かい動き（書く）：投稿の「⋯」→「そのほか…」から、その人をフォローでき（kind 3 に入る）、リストに追加も開ける", async () => {
  const me = user("e2e-ux2-fol-me");
  const friend = user("e2e-ux2-fol-friend");
  const other = user("e2e-ux2-fol-other");
  await Promise.all([profile(friend), profile(other)]);
  await contacts(me, [other]);
  const post = await note(friend, "フォローしてね ux2fol", 30);
  const page = await open(me);
  await goInApp(page, `/thread/${post.id}`);
  await until(() => visible(page, "フォローしてね ux2fol"), "投稿の画面に移れない", 15_000);
  await sleep(1000);
  await noteMenuItem(page, "e2e-ux2-fol-friend をフォロー", true);
  await until(async () => {
    const list = await query({ kinds: [3], authors: [me.pk] });
    const newest = list.sort((a, b) => b.created_at - a.created_at)[0];
    return !!newest?.tags.some((t) => t[0] === "p" && t[1] === friend.pk) && newest.tags.some((t) => t[0] === "p" && t[1] === other.pk);
  }, "メニューからフォローしても、フォロー一覧（kind 3）に入らない（前からフォローしている人が消えた）", 15_000);
  await until(() => visible(page, "e2e-ux2-fol-friend をフォローしました"), "フォローしたと知らせない");
  // もう一度開くと「フォローを外す」と「リストに追加…」
  await sleep(800);
  await page.getByLabel("その他の操作").filter({ visible: true }).first().click();
  await page.getByText("そのほか…", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "e2e-ux2-fol-friend のフォローを外す"), "フォローしたあと、メニューが「フォローを外す」にならない");
  await uxShot(page, "note-more-menu");
  await page.getByText("リストに追加…", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "e2e-ux2-fol-friend をリストに追加"), "「リストに追加…」でリストのメニューが開かない");
  return page;
});

test("Amethyst・細かい動き（書く）：設定の中を探すと、当たったまとまりが出て、押すとそのまとまりが開く（見つからないときは知らせる）", async () => {
  const me = user("e2e-ux2-set-me");
  const page = await open(me);
  await goInApp(page, "/settings");
  const box = page.getByLabel("設定をさがす");
  await until(async () => (await box.count()) > 0, "設定の一覧に検索の欄がない", 15_000);
  await box.fill("おやすみ");
  await until(async () => (await page.getByRole("button", { name: "通知の出し方の設定" }).filter({ visible: true }).count()) > 0, "「おやすみ」で「通知の出し方」が出ない");
  if ((await page.getByRole("button", { name: "見た目の設定" }).filter({ visible: true }).count()) > 0) throw new Error("当たらないまとまりまで出ている");
  await uxShot(page, "settings-search");
  // カタカナ・ひらがなのちがいは同じとみる（「ウォレット」を「うぉれっと」で）
  await box.fill("うぉれっと");
  await until(async () => (await page.getByRole("button", { name: "ウォレット（NWC）の設定" }).filter({ visible: true }).count()) > 0, "ひらがなで打つとカタカナの設定が見つからない");
  await box.fill("ぜんぜんあたらないことば");
  await until(() => visible(page, /に当たる設定は見つかりませんでした/), "見つからないときに知らせない");
  await box.fill("おやすみ");
  await page.getByRole("button", { name: "通知の出し方の設定" }).filter({ visible: true }).first().click();
  await until(async () => (await page.getByRole("switch", { name: "おやすみ時間" }).filter({ visible: true }).count()) > 0, "押してもそのまとまりが開かない");
  return page;
});

test("設定：メニューのマス目から開け、一覧はまとまりごとのカード（色の四角・いまの値・よく使うもの）。まとまりの画面は 1 行ずつの形で、スイッチを切り替えると残り、小さな iPhone の幅からはみ出さない", async () => {
  const me = user("e2e-settings-ui-me");
  await profile(me);
  const page = await open(me, { width: 375, height: 667 });
  // メニューのマス目の「設定」から開く
  await goInApp(page, "/me");
  const tile = page.getByRole("button", { name: "設定", exact: true }).filter({ visible: true }).first();
  await until(async () => (await tile.count()) > 0, "メニューのマス目に設定がない", 15_000);
  await tile.click();
  await until(() => page.getByLabel("設定をさがす").isVisible(), "メニューの設定を押しても、設定の一覧が開かない", 15_000);
  // まとまりごとのカード（見出しつき）・いちばん上のアカウント・よく使うもの
  for (const id of ["look", "notify", "safety", "money", "relay", "other"])
    if ((await page.getByTestId(`settings-group-${id}`).count()) === 0) throw new Error(`設定の一覧に、まとまり「${id}」のカードがない`);
  for (const title of ["見た目と操作", "通知", "安全とプライバシー", "リレーとサーバー"]) if (!(await visible(page, title))) throw new Error(`まとまりの見出し「${title}」がない`);
  await until(async () => (await page.getByRole("button", { name: /^アカウント：e2e-settings-ui-me/ }).filter({ visible: true }).count()) > 0, "いちばん上にいまのアカウントのカードがない");
  for (const label of ["見た目", "通知", "ミュート", "リレー"])
    if ((await page.getByRole("button", { name: `${label}（よく使う設定）`, exact: true }).filter({ visible: true }).count()) === 0) throw new Error(`よく使う設定に「${label}」がない`);
  // 行の右にいまの値（見た目はテーマ、プライバシーロックはオフ）。一覧には説明を並べない
  const lookRow = page.getByRole("button", { name: "見た目の設定", exact: true });
  if (!/端末に合わせる|ライト|ダーク/.test(await lookRow.innerText())) throw new Error(`見た目の行に、いまのテーマが出ない（${await lookRow.innerText()}）`);
  if (await visible(page, "テーマ（ライト・ダーク）・色と投稿の見た目・文字の大きさ")) throw new Error("一覧に長い説明を並べている");
  // どの行も画面の幅に収まる
  const over = await page.evaluate(() => [...document.querySelectorAll('[role="button"][aria-label$="の設定"], [role="button"][aria-label$="（よく使う設定）"]')].filter((el) => el.getBoundingClientRect().width > 0).map((el) => el.getBoundingClientRect().right).filter((r) => r > 375.5));
  if (over.length > 0) throw new Error(`設定の一覧に、画面の幅からはみ出すものがある（右端 ${Math.round(Math.max(...over))}）`);
  if (process.env.E2E_SHOTS) await page.screenshot({ path: path.join(process.env.E2E_SHOTS, "settings-home.png") });

  // まとまりの画面：小さな見出しのカードに 1 行ずつ。スイッチを切り替えると残る
  await page.getByRole("button", { name: "タイムラインと表示の設定", exact: true }).click();
  const sw = page.getByRole("switch", { name: "画像を押すまで読まない" });
  await sw.waitFor({ timeout: 10_000 });
  for (const title of ["タイムライン", "通信を減らす", "相手に知らせること"]) if (!(await visible(page, title))) throw new Error(`まとまりの画面に、小さな見出し「${title}」がない`);
  if ((await sw.getAttribute("aria-checked")) !== "false") throw new Error("初めは「画像を押すまで読まない」がオフでない");
  await sw.click();
  await until(async () => (await sw.getAttribute("aria-checked")) === "true", "スイッチを押しても切り替わらない");
  await until(async () => (await page.evaluate(() => JSON.parse(localStorage.getItem("sats-os-nostr.prefs") ?? "{}").state?.imagesOnTap)) === true, "切り替えた設定が保存されない");
  const box = await sw.boundingBox();
  if (box.x + box.width > 375 - 12) throw new Error(`スイッチの行が画面の端に寄りすぎている・はみ出している（右端 ${Math.round(box.x + box.width)}）`);
  if (process.env.E2E_SHOTS) await page.screenshot({ path: path.join(process.env.E2E_SHOTS, "settings-display.png") });

  // 少ない選びものは横いっぱいの切り替え（テーマ）。選ぶと残る
  await goInApp(page, "/settings?section=look");
  const dark = page.getByRole("radio", { name: "テーマ：ダーク", exact: true });
  await dark.waitFor({ timeout: 10_000 });
  await dark.click();
  await until(async () => (await dark.getAttribute("aria-checked")) === "true", "テーマの切り替えを押しても選ばれない");
  await until(async () => (await page.evaluate(() => JSON.parse(localStorage.getItem("sats-os-nostr.prefs") ?? "{}").state?.themeMode)) === "dark", "選んだテーマが保存されない");
  // 色と投稿の見た目は、別の画面へ
  if ((await page.getByLabel(/^色と投稿の見た目（いまは /).count()) === 0) throw new Error("見た目の設定に「色と投稿の見た目」の行がない");
  if ((await page.getByRole("radio", { name: /^アクセントの色：/ }).filter({ visible: true }).count()) > 0) throw new Error("見た目の設定に、アクセントの色がまだ並んでいる（色と投稿の見た目の画面へ移した）");

  // よく使う設定の「通知」から、通知の出し方へ
  await goInApp(page, "/settings");
  await page.getByRole("button", { name: "通知（よく使う設定）", exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await page.getByRole("switch", { name: "おやすみ時間" }).filter({ visible: true }).count()) > 0, "よく使う設定の「通知」で、通知の出し方が開かない");

  // パソコンの左のメニュー：上の並びに設定があるので、「もっと見る」に重ねて出さない
  const wide = await open(me, { width: 1280, height: 860 });
  await wide.getByRole("button", { name: "もっと見る" }).click();
  await until(async () => (await wide.getByRole("link", { name: "記事", exact: true }).count()) > 0, "「もっと見る」が開かない");
  const settingsLinks = await wide.getByRole("link", { name: "設定", exact: true }).count();
  if (settingsLinks !== 1) throw new Error(`パソコンの左のメニューに「設定」が ${settingsLinks} つある`);
  await wide.close();
  return page;
});

test("Amethyst・細かい動き（書く）：文字の大きさ（パソコン・ブラウザ）を「特大」にすると、投稿の本文と投稿画面の文字が大きくなる", async () => {
  const me = user("e2e-ux2-size-me");
  const friend = user("e2e-ux2-size-friend");
  await profile(friend);
  await contacts(me, [friend]);
  await note(friend, "文字の大きさの見本ux2", 30);
  const page = await open(me);
  await until(() => visible(page, "文字の大きさの見本ux2"), "ホームに投稿が出ない", 15_000);
  const sizeOf = () =>
    page.evaluate((t) => {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (!n.textContent?.includes(t)) continue;
        const el = n.parentElement;
        if (el && el.offsetParent !== null) return parseFloat(getComputedStyle(el).fontSize);
      }
      return 0;
    }, "文字の大きさの見本ux2");
  const before = await sizeOf();
  if (!before) throw new Error("本文の文字の大きさを測れない");
  await goInApp(page, "/settings?section=look");
  const xl = page.getByRole("radio", { name: "文字の大きさ：特大" });
  await until(async () => (await xl.count()) > 0, "見た目の設定に文字の大きさがない", 15_000);
  if ((await page.getByRole("radio", { name: "文字の大きさ：ふつう" }).getAttribute("aria-checked")) !== "true") throw new Error("初めが「ふつう」でない");
  await xl.click();
  await until(async () => (await xl.getAttribute("aria-checked")) === "true", "特大を選べない");
  await uxShot(page, "text-size");
  await goInApp(page, "/");
  let after = 0;
  await until(async () => {
    after = await sizeOf();
    return after / before > 1.2 && after / before < 1.3;
  }, `特大にしても本文が大きくならない（${before}px → ${after}px）`);
  // 投稿画面の本文の欄も
  await goInApp(page, "/compose");
  const field = composeBox(page);
  await until(async () => (await field.count()) > 0, "投稿画面が開かない");
  const fieldSize = await field.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  if (fieldSize < 20) throw new Error(`特大にしても投稿画面の文字が大きくならない（${fieldSize}px）`);
  return page;
});

test("Amethyst・細かい動き（書く）：投票の選択肢は Enter で次の欄へ（最後なら 1 つ足す）、同じ選択肢があると送れない", async () => {
  const me = user("e2e-ux2-poll-me");
  const page = await open(me);
  await goInApp(page, "/compose");
  await composeBox(page).fill("どれが好き？ ux2poll");
  await composeTool(page, "投票を作る");
  const opt = (n) => page.getByLabel(`選択肢 ${n}`, { exact: true });
  await until(async () => (await opt(1).count()) > 0, "投票の欄が開かない");
  await opt(1).fill("りんご");
  await opt(1).press("Enter");
  await until(async () => (await opt(2).evaluate((el) => el === document.activeElement)), "Enter で次の選択肢に移らない");
  await page.keyboard.type("みかん");
  await page.keyboard.press("Enter");
  await until(async () => (await opt(3).count()) > 0, "最後の選択肢で Enter を押しても、選択肢が足されない");
  await until(async () => (await opt(3).evaluate((el) => el === document.activeElement)), "足した選択肢に移らない");
  await page.keyboard.type("りんご");
  await until(() => visible(page, "同じ選択肢がほかにもあります"), "同じ選択肢に印が出ない");
  await uxShot(page, "poll-dupes");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
  await until(() => visible(page, "同じ選択肢が 2 つあります。どちらかを変えてください"), "同じ選択肢があっても送ろうとする");
  await sleep(800);
  if ((await query({ kinds: [1068], authors: [me.pk] })).length > 0) throw new Error("同じ選択肢のある投票を上げた");
  await opt(3).fill("ぶどう");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
  await until(async () => (await query({ kinds: [1068], authors: [me.pk] })).length > 0, "直したあと投票が上がらない", 15_000);
  return page;
});

test("Amethyst・細かい動き（書く）：投稿画面に本文のリンクのプレビューが出る（設定でオフなら出さない）", async () => {
  const me = user("e2e-ux2-link-me");
  const page = await open(me);
  await page.route("https://ux2-ogp.example.com/**", (route) =>
    route.fulfill({
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8", "access-control-allow-origin": "*" },
      body: '<html><head><meta property="og:title" content="のろしの丘の記事 ux2"><meta property="og:site_name" content="丘の新聞"></head><body>x</body></html>',
    }),
  );
  await goInApp(page, "/compose");
  await composeBox(page).fill("これ読んで https://ux2-ogp.example.com/kiji。");
  await until(() => visible(page, "のろしの丘の記事 ux2"), "投稿画面にリンクのプレビューが出ない", 15_000);
  if (!(await visible(page, "丘の新聞"))) throw new Error("プレビューにサイトの名前が出ない");
  await uxShot(page, "compose-link");
  // 設定の「リンクのプレビュー」をオフにすると、投稿画面にも出さない
  await goInApp(page, "/settings?section=display");
  await page.getByRole("switch", { name: "リンクのプレビュー" }).click();
  await goInApp(page, "/compose");
  await composeBox(page).fill("もう一度 https://ux2-ogp.example.com/kiji");
  await sleep(2500);
  if (await visible(page, "のろしの丘の記事 ux2")) throw new Error("リンクのプレビューをオフにしても、投稿画面に出る");
  return page;
});

test("Amethyst・細かい動き（書く）：下書きは左へはらって消せ、「元に戻す」で戻る", async () => {
  const me = user("e2e-ux2-draft-me");
  const page = await open(me);
  await goInApp(page, "/compose");
  await composeBox(page).fill("はらって消す下書き ux2");
  await sleep(800);
  await goInApp(page, "/drafts");
  const row = page.getByLabel(/^下書き：はらって消す下書き ux2/).filter({ visible: true }).first();
  await until(async () => (await row.count()) > 0, "下書きの一覧に出ない", 10_000);
  const box = await row.boundingBox();
  await page.mouse.move(box.x + box.width - 40, box.y + box.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(box.x + box.width - 40 - i * 12, box.y + box.height / 2 + 1);
  await page.mouse.up();
  await until(() => visible(page, "下書きを消しました"), "左へはらっても下書きが消えない");
  await uxShot(page, "draft-undo");
  await until(async () => (await page.getByLabel(/^下書き：はらって消す下書き ux2/).filter({ visible: true }).count()) === 0, "消したあとも一覧に残る");
  await page.getByRole("button", { name: "元に戻す" }).filter({ visible: true }).first().click();
  await until(async () => (await page.getByLabel(/^下書き：はらって消す下書き ux2/).filter({ visible: true }).count()) > 0, "「元に戻す」で下書きが戻らない");
  return page;
});
