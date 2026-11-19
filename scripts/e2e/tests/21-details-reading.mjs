// 細かい動き・見る（投稿・一覧・スレッド・写真・DM の見え方）
import fs from "node:fs";
import path from "node:path";
import { bytesToHex } from "@noble/hashes/utils.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { finalizeEvent, nip17, nip19 } from "nostr-tools";
import { fakeBolt11 } from "../../fake-bolt11.mjs";
import WebSocket from "ws";
import { BASE, EXTRA_RELAY, ROOT, blobs, contacts, dmRelays, forge, goInApp, latestOwn, log, note, noteMenuItem, now, open, portOf, profile, publish, query, sendRaw, shotIf, sleep, startRelay, statsAt, test, until, user, visible, wrapAt } from "../harness.mjs";

/** いちばん上に見えている、頭が pattern の文（「位置の確認 12」など）。見出しの下に隠れているものは数えない（その点にいちばん上に描かれているか） */
async function topVisible(page, pattern) {
  return page.evaluate((src) => {
    const re = new RegExp(src);
    const els = [...document.querySelectorAll("div")].filter((d) => re.test(d.textContent ?? "") && d.children.length === 0);
    const shown = els
      .map((d) => ({ d, t: d.textContent.match(re)[0], r: d.getBoundingClientRect() }))
      .filter(({ d, r }) => {
        if (r.height <= 0 || r.top < 0 || r.bottom > innerHeight) return false;
        const hit = document.elementFromPoint(r.left + Math.min(20, r.width / 2), r.top + r.height / 2);
        return !!hit && (hit === d || d.contains(hit) || hit.contains(d));
      });
    shown.sort((a, b) => a.r.top - b.r.top);
    return shown[0]?.t ?? null;
  }, pattern.source);
}

test("細かい動き・見る：失敗の知らせに「もう一度」があり、押すと同じ操作をやり直せる。あとから来た知らせでエラーを消さず、積んで出す", async () => {
  const me = user("e2e-ux1-retry-me");
  const author = user("e2e-ux1-retry-author");
  await profile(author);
  const target = await note(author, "もう一度の確認の投稿です", 60);
  const page = await open(me);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
  await page.goto(`${BASE}/thread/${target.id}`);
  await until(() => visible(page, "もう一度の確認の投稿です"), "投稿が出ない", 15_000);
  // はじめの 1 回だけ、署名を失敗させる（拡張機能が断ったときのまね）
  await page.evaluate(() => {
    const orig = window.nostr.signEvent;
    let n = 0;
    window.nostr.signEvent = (e) => (n++ === 0 ? Promise.reject(new Error("テストの失敗：署名できませんでした")) : orig(e));
  });
  await noteMenuItem(page, "ブックマーク");
  await until(() => visible(page, /テストの失敗/), "署名が失敗しても、知らせが出ない");
  const retry = page.getByRole("button", { name: "もう一度", exact: true }).filter({ visible: true });
  await until(async () => (await retry.count()) > 0, "失敗の知らせに「もう一度」がない");
  // あとから来たふつうの知らせで、エラーの知らせを消さない（積んで出す）
  await page.getByLabel("その他の操作").filter({ visible: true }).first().click();
  await page.getByText("共有・コピー", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("本文をコピー", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "本文をコピーしました"), "コピーの知らせが出ない");
  if (!(await visible(page, /テストの失敗/))) throw new Error("あとから来た知らせで、エラーの知らせが消えた");
  await shotIf(page, "ux1-toasts");
  await retry.first().click();
  await until(() => visible(page, "ブックマークしました"), "「もう一度」で、ブックマークし直せない");
  await until(
    async () => (await query({ kinds: [10003], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "e" && t[1] === target.id)),
    "やり直したブックマークがリレーに届かない",
  );
  return page;
});

test("やわらかい動き：下から出るメニュー・知らせは、ぱっと消えずに薄くなってから消える（消えていくあいだは押せない）", async () => {
  const me = user("e2e-soft-exit-me");
  const author = user("e2e-soft-exit-author");
  await profile(author);
  const target = await note(author, "やわらかく消える確認の投稿です", 60);
  const page = await open(me);
  await page.goto(`${BASE}/thread/${target.id}`);
  await until(() => visible(page, "やわらかく消える確認の投稿です"), "投稿が出ない", 15_000);
  // メニュー：後ろの暗い地を押して閉じると、下へ下がりながら消える（その場でぱっと消えない）
  await page.getByLabel("その他の操作").filter({ visible: true }).first().click();
  const item = () => page.getByText("共有・コピー", { exact: true }).count();
  await until(async () => (await item()) > 0, "メニューが開かない");
  await sleep(600);
  await page.getByRole("button", { name: "メニューを閉じる" }).click({ position: { x: 20, y: 20 } });
  if ((await item()) === 0) throw new Error("メニューが、閉じる動きなしにぱっと消えた");
  await until(async () => (await item()) === 0, "閉じたメニューが消えきらない", 3000);
  // 知らせ：エラーの知らせを押して閉じると、薄くなってから消える
  await page.evaluate(() => {
    const orig = window.nostr.signEvent;
    let n = 0;
    window.nostr.signEvent = (e) => (n++ === 0 ? Promise.reject(new Error("テストの失敗：やわらかく消える")) : orig(e));
  });
  await noteMenuItem(page, "ブックマーク");
  await until(() => visible(page, /やわらかく消える$/), "署名が失敗しても、知らせが出ない");
  await sleep(500);
  await page.getByText(/テストの失敗：やわらかく消える/).first().click();
  if ((await page.getByText(/テストの失敗：やわらかく消える/).count()) === 0) throw new Error("知らせが、消える動きなしにぱっと消えた");
  // 消えていくあいだは押せない（もう一度は押せない）
  const pe = await page.getByRole("button", { name: "もう一度", exact: true }).first().evaluate((el) => {
    for (let n = el; n; n = n.parentElement) if (getComputedStyle(n).pointerEvents === "none") return "none";
    return "auto";
  });
  if (pe !== "none") throw new Error("消えていく知らせのボタンが、まだ押せる");
  await until(async () => (await page.getByText(/テストの失敗：やわらかく消える/).count()) === 0, "閉じた知らせが消えきらない", 3000);
  return page;
});

test("細かい動き・見る：「もっと見る」・閲覧注意を開いたまま、下まで読んで戻っても閉じない。「閉じる」はその投稿の頭へ戻ってからたたむ", async () => {
  const me = user("e2e-ux1-expand-me");
  const author = user("e2e-ux1-expand-author");
  await profile(author);
  await contacts(me, [author]);
  for (let i = 0; i < 16; i++) await note(author, `うめる投稿 ${i} ` + "つづきの文です。".repeat(3), 600 + i * 30);
  const lines = Array.from({ length: 40 }, (_, i) => `${i + 1} 行目のながい文です`).join("\n");
  await publish(author, { kind: 1, created_at: now() - 120, content: "閲覧注意の中身のひみつ", tags: [["content-warning", "ネタバレ"]] });
  await note(author, `はじまりの行です\n${lines}\nおわりの行です`, 60);
  // 長い投稿の上にも投稿がある（いちばん上の投稿でなくても、頭へ戻る）
  await note(author, "いちばん新しい短い投稿", 30);
  const page = await open(me);
  await until(() => visible(page, "はじまりの行です"), "長い投稿が出ない", 15_000);
  if (await visible(page, "おわりの行です")) throw new Error("長い投稿がはじめから開いている");
  await page.getByLabel("続きを読む", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "おわりの行です"), "「もっと見る」で開かない");
  await page.getByLabel(/^閲覧注意：ネタバレ。タップで表示/).filter({ visible: true }).first().click();
  await until(() => visible(page, "閲覧注意の中身のひみつ"), "閲覧注意を開けない");
  // 下まで読んで（行が使い回される）、先頭へ戻る
  await page.mouse.move(195, 500);
  for (let i = 0; i < 8; i++) {
    await page.mouse.wheel(0, 900);
    await sleep(250);
  }
  await until(() => visible(page, /うめる投稿 1[0-5]/), "下まで読めない");
  for (let i = 0; i < 12; i++) {
    await page.mouse.wheel(0, -900);
    await sleep(200);
  }
  await until(() => visible(page, "はじまりの行です"), "先頭へ戻れない");
  await sleep(600);
  if (!(await visible(page, "おわりの行です"))) throw new Error("下まで読んで戻ったら、「もっと見る」で開いた投稿が閉じていた");
  if (!(await visible(page, "閲覧注意の中身のひみつ"))) throw new Error("下まで読んで戻ったら、閲覧注意が閉じていた");
  await shotIf(page, "ux1-expanded");
  // 長い投稿の下のほうで「閉じる」：投稿の頭まで戻ってからたたむ（下の投稿へ飛ばない）
  const fold = page.getByLabel("たたむ", { exact: true }).filter({ visible: true }).first();
  await fold.scrollIntoViewIfNeeded();
  await sleep(400);
  const headY = () =>
    page.evaluate(() => [...document.querySelectorAll("div")].find((d) => (d.textContent ?? "").startsWith("はじまりの行です") && d.children.length === 0)?.getBoundingClientRect().top ?? null);
  const before = await headY();
  if (before === null || before > 0) throw new Error(`「閉じる」が見えるところで、投稿の頭が画面の中に残っている（確認のしかたを直す：${before}）`);
  await fold.click();
  await until(async () => {
    const y = await headY();
    return y !== null && y >= -2 && y < 844 * 0.6;
  }, "「閉じる」で、投稿の頭まで戻らない");
  if (await visible(page, "おわりの行です")) throw new Error("「閉じる」でたたまれない");
  return page;
});

test("細かい動き・見る：読めない画像は、予備の URL（imeta の fallback）と、自分の Blossom サーバーのハッシュ（x）の順に試して出す", async () => {
  const me = user("e2e-ux1-fallback-me");
  const author = user("e2e-ux1-fallback-author");
  await profile(author);
  const missingA = `${BASE}/e2e-missing/a.png`;
  const backup = `${BASE}/e2e/icon-192.png`;
  const a = await publish(author, {
    kind: 1,
    created_at: now() - 120,
    content: `予備の URL の写真 ${missingA}`,
    tags: [["imeta", `url ${missingA}`, "m image/png", `fallback ${backup}`]],
  });
  // ハッシュ（x）だけがあり、自分の Blossom サーバー（kind 10063）に同じ中身が置いてある
  const bytes = fs.readFileSync(path.join(ROOT, "assets/icon/icon-512.png"));
  const hash = bytesToHex(sha256(new Uint8Array(bytes)));
  blobs.set(hash, bytes);
  await publish(me, { kind: 10063, tags: [["server", `${BASE}/blossom`]] });
  const missingB = `${BASE}/e2e-missing/b.png`;
  const b = await publish(author, {
    kind: 1,
    created_at: now() - 60,
    content: `ハッシュの写真 ${missingB}`,
    tags: [["imeta", `url ${missingB}`, "m image/png", `x ${hash}`]],
  });
  const page = await open(me);
  const loaded = (sel) => page.evaluate((s) => [...document.querySelectorAll(s)].some((i) => i.complete && i.naturalWidth > 0), sel);
  await page.goto(`${BASE}/thread/${a.id}`);
  await until(() => loaded(`img[src="${backup}"]`), "元の URL が読めないとき、予備の URL（fallback）の画像が出ない", 15_000);
  if (await visible(page, /画像を読み込めませんでした/)) throw new Error("予備の URL で出せたのに「読み込めませんでした」が出ている");
  await page.goto(`${BASE}/thread/${b.id}`);
  await until(() => loaded(`img[src^="${BASE}/blossom/${hash}"]`), "元の URL が読めないとき、自分の Blossom サーバーのハッシュの画像が出ない", 15_000);
  return page;
});

test("細かい動き・見る：ホームのフィードを切り替えて戻ると、読んでいた位置に戻る。下まで読むと「先頭へ戻る」が出て、ホームのタブをもう一度押しても先頭へ", async () => {
  const me = user("e2e-ux1-pos-me");
  const friend = user("e2e-ux1-pos-friend");
  await profile(friend);
  await contacts(me, [friend]);
  for (let i = 0; i < 30; i++) await note(friend, `位置の確認 ${i} ` + "長めの本文です。".repeat(1 + (i % 3)), 60 * (31 - i));
  const page = await open(me);
  await until(() => visible(page, /^位置の確認 29/), "投稿が出ない", 15_000);
  await page.mouse.move(195, 500);
  await page.mouse.wheel(0, 1800);
  await sleep(1200);
  const before = await topVisible(page, /^位置の確認 \d+/);
  if (!before || before === "位置の確認 29") throw new Error(`下へ読めていない（${before}）`);
  // 下まで読むと、左下に「先頭へ戻る」
  await until(async () => (await page.getByLabel("先頭へ戻る", { exact: true }).filter({ visible: true }).count()) > 0, "下まで読んでも「先頭へ戻る」が出ない");
  // 日本語のフィードへ切り替えて、フォローへ戻る
  await page.getByRole("tab", { name: "日本語", exact: true }).click();
  await sleep(1500);
  await page.getByRole("tab", { name: "フォロー", exact: true }).click();
  await until(async () => {
    const top = await topVisible(page, /^位置の確認 \d+/);
    if (!top) return false;
    const n = Number(top.split(" ")[1]);
    return Math.abs(n - Number(before.split(" ")[1])) <= 2;
  }, `フィードを切り替えて戻っても、読んでいた位置（${before}）に戻らない`, 15_000);
  // 「先頭へ戻る」で先頭へ
  await page.getByLabel("先頭へ戻る", { exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await topVisible(page, /^位置の確認 \d+/)) === "位置の確認 29", "「先頭へ戻る」で先頭へ戻らない");
  // ホームのタブをもう一度押しても、先頭へ（先頭へ戻る動きが終わってから読み進める）
  await sleep(1200);
  await page.mouse.move(195, 500);
  for (let i = 0; i < 3; i++) {
    await page.mouse.wheel(0, 600);
    await sleep(300);
  }
  await sleep(800);
  if ((await topVisible(page, /^位置の確認 \d+/)) === "位置の確認 29") throw new Error("下へ読めていない");
  await page.getByRole("tab", { name: "ホーム", exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await topVisible(page, /^位置の確認 \d+/)) === "位置の確認 29", "ホームのタブをもう一度押しても、先頭へ戻らない");
  // 重ねて開いた画面（その人のプロフィール）でも、下まで読むと「先頭へ戻る」
  await page.goto(`${BASE}/user/${friend.pk}`);
  await until(() => visible(page, /^位置の確認 29/), "プロフィールに投稿が出ない", 15_000);
  await page.mouse.move(195, 600);
  for (let i = 0; i < 4; i++) {
    await page.mouse.wheel(0, 900);
    await sleep(300);
  }
  await until(async () => (await page.getByLabel("先頭へ戻る", { exact: true }).filter({ visible: true }).count()) > 0, "プロフィールで下まで読んでも「先頭へ戻る」が出ない");
  await shotIf(page, "ux1-scrolltop");
  return page;
});

test("細かい動き・見る：スレッドの返信のかたまりをたたむ・開く（＋N 件の返信）、深い返信にも線、主役の数（リポスト 1）を押すと反応した人のそのタブ", async () => {
  const me = user("e2e-ux1-thread-me");
  const [author, a, b, c] = ["e2e-ux1-thread-author", "e2e-ux1-thread-a", "e2e-ux1-thread-b", "e2e-ux1-thread-c"].map(user);
  for (const p of [author, a, b, c]) await profile(p);
  const root = await note(author, "スレッドの元の投稿です", 600);
  const reply = (u, parent, text, ago) =>
    publish(u, {
      kind: 1,
      created_at: now() - ago,
      content: text,
      tags: [["e", root.id, "", "root"], ...(parent.id === root.id ? [] : [["e", parent.id, "", "reply"]]), ["p", parent.pubkey]],
    });
  const r1 = await reply(a, root, "かたまりの頭の返信", 500);
  const r1a = await reply(b, r1, "たたまれる返信その一", 400);
  await reply(c, r1, "たたまれる返信その二", 350);
  // 深い返信（4 段より下）
  let parent = r1a;
  for (let d = 0; d < 4; d++) parent = await reply(d % 2 ? b : c, parent, `深い返信 ${d + 3} 段目`, 300 - d * 10);
  await reply(c, root, "べつの返信", 200);
  await publish(b, { kind: 6, content: "", tags: [["e", root.id], ["p", author.pk]] });
  await publish(c, { kind: 7, content: "+", tags: [["e", root.id], ["p", author.pk]] });
  const page = await open(me);
  await page.goto(`${BASE}/thread/${root.id}`);
  await until(() => visible(page, "たたまれる返信その二"), "返信が出ない", 15_000);
  await until(() => visible(page, "深い返信 6 段目"), "深い返信が出ない");
  // 深い返信の左には、深さの数だけ線が並ぶ（4 段より深くても見分けられる）
  const lines = await page.evaluate(() => {
    const el = [...document.querySelectorAll("div")].find((d) => d.textContent === "深い返信 6 段目" && d.children.length === 0);
    let row = el;
    // 行の入れもの（字下げの付いたもの）まで上がる
    while (row && !(parseFloat(getComputedStyle(row).paddingLeft) > 30)) row = row.parentElement;
    if (!row) return 0;
    return [...row.children].filter((ch) => getComputedStyle(ch).position === "absolute" && ch.getBoundingClientRect().width <= 3 && ch.getBoundingClientRect().height > 20).length;
  });
  if (lines < 5) throw new Error(`深い返信の左の線が深さの数だけない（${lines} 本）`);
  await shotIf(page, "ux1-thread");
  await page.getByRole("button", { name: /^返信 \d+ 件をたたむ$/ }).filter({ visible: true }).first().click();
  await page.mouse.move(2, 420);
  await until(async () => !(await visible(page, "たたまれる返信その二")), "たたんでも返信が隠れない");
  if (!(await visible(page, "かたまりの頭の返信"))) throw new Error("たたんだ返信そのものまで隠れた");
  if (!(await visible(page, "べつの返信"))) throw new Error("ほかのかたまりの返信まで隠れた");
  const open7 = page.getByRole("button", { name: /^\d+ 件の返信を開く$/ }).filter({ visible: true }).first();
  if (!/＋\d+ 件の返信/.test((await open7.textContent()) ?? "")) throw new Error("たたんだところに「＋N 件の返信」が出ない");
  await open7.click();
  await until(() => visible(page, "たたまれる返信その二"), "「＋N 件の返信」で開かない");
  await page.getByRole("button", { name: /^返信 \d+ 件をたたむ$/ }).filter({ visible: true }).first().click();
  // たたんで行が縮むと、マウスの下に名前が来てプロフィールのカードが出ることがある（パソコン）。マウスをよける
  await page.mouse.move(2, 420);
  await sleep(600);
  await shotIf(page, "ux1-thread-folded");
  await page.getByRole("button", { name: /^\d+ 件の返信を開く$/ }).filter({ visible: true }).first().click();
  await page.mouse.move(195, 300);
  await page.mouse.wheel(0, -3000);
  await sleep(500);
  // 主役の数の並びを押すと、反応した人の画面のそのタブ
  await until(async () => (await page.getByRole("link", { name: /^リポスト 1。/ }).count()) > 0, "主役の数の並びに「リポスト 1」が出ない");
  await page.getByRole("link", { name: /^リポスト 1。/ }).first().click();
  await until(() => page.url().includes(`/reactions/${root.id}`) && page.url().includes("tab=repost"), "「リポスト 1」を押しても、反応した人のリポストのタブが開かない");
  await until(() => visible(page, "e2e-ux1-thread-b"), "リポストのタブに、リポストした人が出ない");
  if (await visible(page, "e2e-ux1-thread-c")) throw new Error("リポストのタブに、いいねした人が出ている（はじめのタブがいいねのまま）");
  return page;
});

test("細かい動き・見る：数が変わると数の字が入れ替わる動き。時刻を押すと正確な日時、去年より前の投稿は年も出す", async () => {
  const me = user("e2e-ux1-count-me");
  const author = user("e2e-ux1-count-author");
  const fan = user("e2e-ux1-count-fan");
  await Promise.all([profile(author), profile(fan)]);
  const target = await note(author, "数が変わる投稿です", 120);
  await publish(fan, { kind: 7, content: "+", tags: [["e", target.id], ["p", author.pk]] });
  const old = await note(author, "去年より前の投稿です", 400 * 86400);
  const page = await open(me);
  await page.goto(`${BASE}/thread/${target.id}`);
  const react = page.getByLabel(/^リアクション 1件/).filter({ visible: true }).first();
  await until(async () => (await react.count()) > 0, "リアクションの数が出ない", 15_000);
  await page.evaluate(() => {
    window.__rolled = 0;
    const hit = (n) => n.nodeType === 1 && (n.matches?.('[data-testid="rolling-count"]') || n.querySelector?.('[data-testid="rolling-count"]'));
    new MutationObserver((ms) => {
      for (const m of ms) {
        if (m.type === "attributes" && hit(m.target)) window.__rolled++;
        for (const n of m.addedNodes) if (hit(n)) window.__rolled++;
      }
    }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-testid"] });
  });
  // ＋ の長押しで ❤️ を送る → 数が 1 → 2 に変わり、数の字が入れ替わる
  await react.click({ delay: 800 });
  await until(async () => (await page.getByLabel(/^リアクション 2件/).count()) > 0, "長押しで送っても、数が 2 にならない");
  await until(() => page.evaluate(() => window.__rolled > 0), "数が変わっても、数の字が入れ替わる動きがない");
  // 時刻：去年より前は年も出し、押すと正確な日時
  await page.goto(`${BASE}/user/${author.pk}`);
  await until(() => visible(page, "去年より前の投稿です"), "古い投稿が出ない", 15_000);
  const full = await page.evaluate((at) => {
    const d = new Date(at * 1000);
    const p = (n) => String(n).padStart(2, "0");
    return { rel: `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`, full: `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}` };
  }, old.created_at);
  await until(() => visible(page, full.rel), `去年より前の投稿の時刻に年が出ない（${full.rel}）`);
  await page.getByText(full.rel, { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, full.full), `時刻を押しても、正確な日時（${full.full}）にならない`);
  await shotIf(page, "ux1-time");
  if (!page.url().includes(`/user/${author.pk}`)) throw new Error("時刻を押したら、投稿が開いた（時刻だけを変えるはず）");
  return page;
});

test("細かい動き・見る：写真の全画面で、写真を押すと上下のボタンを隠す・出す、説明（ALT）を下に出す、画像をコピー", async () => {
  const me = user("e2e-ux1-viewer-me");
  const author = user("e2e-ux1-viewer-author");
  await profile(author);
  const url = `${BASE}/e2e/icon-512.png`;
  const target = await publish(author, { kind: 1, created_at: now() - 60, content: `夕焼けの写真 ${url}`, tags: [["imeta", `url ${url}`, "m image/png", "alt 丘の上の夕焼け"]] });
  const page = await open(me);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
  await page.goto(`${BASE}/thread/${target.id}`);
  await page.getByLabel(/^画像：丘の上の夕焼け/).filter({ visible: true }).first().click();
  await until(async () => (await page.getByLabel("画像の説明：丘の上の夕焼け").count()) > 0, "全画面に説明（ALT）が出ない");
  const chrome = () =>
    page.evaluate(() => {
      const b = [...document.querySelectorAll('[aria-label="閉じる"]')].pop();
      let o = 1;
      for (let el = b; el; el = el.parentElement) o *= Number(getComputedStyle(el).opacity);
      return o;
    });
  await sleep(600);
  if ((await chrome()) < 0.9) throw new Error("開いたときに上下のボタンが見えていない");
  const vp = page.viewportSize();
  await page.mouse.click(vp.width / 2, vp.height / 2);
  await shotIf(page, "ux1-viewer");
  await until(async () => (await chrome()) < 0.1, "写真を押しても、上下のボタンが隠れない", 3000);
  await shotIf(page, "ux1-viewer-bare");
  await page.mouse.click(vp.width / 2, vp.height / 2);
  await until(async () => (await chrome()) > 0.9, "もう一度押しても、上下のボタンが出ない", 3000);
  await page.getByLabel("画像をコピー（長押しで URL をコピー）").click();
  await until(() => visible(page, "画像をコピーしました"), "画像をコピーできない");
  const types = await page.evaluate(async () => (await navigator.clipboard.read()).flatMap((i) => [...i.types]));
  if (!types.includes("image/png")) throw new Error(`クリップボードに画像が入っていない（${types.join(",")}）`);
  return page;
});

test("細かい動き・見る：DM の絵文字だけのメッセージは吹き出しなしで大きく出る。書きかけの下書きは DM の一覧に「下書き：…」", async () => {
  const me = user("e2e-ux1-dm-me");
  const friend = user("e2e-ux1-dm-friend");
  await profile(friend);
  await sendRaw(nip17.wrapEvent(friend.sk, { publicKey: me.pk }, "ふつうの文です"));
  await sleep(1100);
  await sendRaw(nip17.wrapEvent(friend.sk, { publicKey: me.pk }, "🎉"));
  const page = await open(me);
  await page.goto(`${BASE}/dm/${friend.pk}`);
  await until(() => visible(page, "ふつうの文です"), "DM が出ない", 15_000);
  const jumbo = page.getByTestId("dm-jumbo").filter({ visible: true });
  await until(async () => (await jumbo.count()) > 0, "絵文字だけのメッセージが大きく出ない");
  const size = await jumbo.first().evaluate((el) => parseFloat(getComputedStyle(el.querySelector("div") ?? el).fontSize));
  if (!(size >= 40)) throw new Error(`絵文字だけのメッセージの字が大きくない（${size}px）`);
  const bg = await jumbo.first().evaluate((el) => getComputedStyle(el).backgroundColor);
  if (!/rgba\(0, 0, 0, 0\)|transparent/.test(bg)) throw new Error(`絵文字だけのメッセージに吹き出しの地がある（${bg}）`);
  await shotIf(page, "ux1-dm-jumbo");
  // 書きかけて一覧へ戻ると「下書き：…」
  await page.getByLabel("メッセージ", { exact: true }).fill("書きかけのことばです");
  await sleep(600);
  await goInApp(page, "/dm");
  await until(() => visible(page, "下書き："), "DM の一覧に「下書き：」が出ない");
  await until(() => visible(page, /書きかけのことばです/), "DM の一覧に下書きの文が出ない");
  await shotIf(page, "ux1-dm-draft");
  return page;
});

test("細かい動き・見る：投稿の請求書のカードに期限（あと何分・期限切れ）、コピー・QR コード。期限切れは払えない", async () => {
  const me = user("e2e-ux1-invoice-me");
  const author = user("e2e-ux1-invoice-author");
  await profile(author);
  const fresh = fakeBolt11(500, now() - 60);
  const stale = fakeBolt11(2100, now() - 7200);
  const target = await note(author, `払ってください ${fresh}\n古い請求書 lightning:${stale}`, 30);
  const page = await open(me);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
  await page.goto(`${BASE}/thread/${target.id}`);
  await until(() => visible(page, /^あと \d+ 分$/), "請求書に期限（あと何分）が出ない", 15_000);
  await until(() => visible(page, "期限切れ"), "期限の過ぎた請求書に「期限切れ」が出ない");
  await shotIf(page, "ux1-invoice");
  if (!(await page.getByRole("button", { name: "期限切れ" }).first().isDisabled().catch(() => false))) {
    const aria = await page.getByRole("button", { name: "期限切れ" }).first().getAttribute("aria-disabled");
    if (aria !== "true") throw new Error("期限切れの請求書の「払う」が押せる");
  }
  await page.getByLabel("請求書をコピー").filter({ visible: true }).first().click();
  await until(async () => (await page.evaluate(() => navigator.clipboard.readText()).catch(() => "")) === fresh, "請求書をコピーできない");
  await page.getByLabel("請求書の QR コードを出す").filter({ visible: true }).first().click();
  await until(() => visible(page, "500 sats の請求書"), "QR コードのシートが開かない");
  return page;
});

test("細かい動き・見る：パソコンで名前・アイコンにマウスを乗せると小さなプロフィールのカード、離れると消える。アイコンだけのボタンに説明（title）", async () => {
  const me = user("e2e-ux1-hover-me");
  const friend = user("e2e-ux1-hover-friend");
  await publish(friend, { kind: 0, created_at: now() - 3600, content: JSON.stringify({ name: "e2e-ux1-hover-friend", about: "丘の上でのろしを上げています" }) });
  await contacts(me, [friend]);
  await note(friend, "マウスを乗せる確認の投稿", 60);
  const page = await open(me, { width: 1280, height: 820 });
  await until(() => visible(page, "マウスを乗せる確認の投稿"), "投稿が出ない", 15_000);
  const name = page.getByRole("link", { name: "e2e-ux1-hover-friend", exact: true }).filter({ visible: true }).first();
  await name.hover();
  const card = page.getByTestId("hover-profile-card");
  await until(async () => (await card.filter({ visible: true }).count()) > 0, "名前にマウスを乗せても、プロフィールのカードが出ない");
  if (!(await card.first().textContent()).includes("丘の上でのろしを上げています")) throw new Error("カードに自己紹介が出ない");
  if ((await card.first().getByRole("button", { name: /にメッセージ$/ }).count()) === 0) throw new Error("カードにメッセージのボタンがない");
  await shotIf(page, "ux1-hovercard");
  await page.mouse.move(1270, 810);
  await until(async () => (await card.filter({ visible: true }).count()) === 0, "マウスを離しても、カードが消えない");
  // アイコンだけのボタン（投稿の「その他の操作」）に乗せると、説明が title に入る
  const more = page.getByLabel("その他の操作").filter({ visible: true }).first();
  await more.hover();
  await until(async () => (await more.getAttribute("title")) === "その他の操作", "アイコンだけのボタンに説明（title）が付かない");
  return page;
});

test("画面の操作の重さ：12 段続く返信でもたたむ数が合い、深いところをたたむと下が全部隠れる。写真の全画面は、見ているページと前後 1 枚だけ画像を置く", async () => {
  const me = user("e2e-heavy-ui-me");
  const author = user("e2e-heavy-ui-author");
  const [a, b] = ["e2e-heavy-ui-a", "e2e-heavy-ui-b"].map(user);
  for (const p of [author, a, b]) await profile(p);
  // 返信への返信への…（12 段）。数える・たたむは、祖先の並びをたどらず 1 回なめるだけにした（thread/[id].tsx）
  const root = await note(author, "長く続く会話の元", 900);
  let parent = root;
  for (let d = 1; d <= 12; d++) {
    parent = await publish(d % 2 ? a : b, {
      kind: 1,
      created_at: now() - 800 + d * 10,
      content: `続く返信 ${d} 段目`,
      tags: [["e", root.id, "", "root"], ...(parent.id === root.id ? [] : [["e", parent.id, "", "reply"]]), ["p", parent.pubkey]],
    });
  }
  const page = await open(me);
  await page.goto(`${BASE}/thread/${root.id}`);
  // 投稿のカードが大きくなったので（もちもち、10-77）、12 段は 1 画面に収まらない。下へ読み進めながら待つ
  const scrollThread = async (dy) => {
    await page.mouse.move(195, 500);
    await page.mouse.wheel(0, dy);
    await sleep(150);
  };
  await until(() => visible(page, "続く返信 1 段目"), "スレッドが出ない", 15_000);
  await until(async () => (await visible(page, "続く返信 12 段目")) || (await scrollThread(600), false), "12 段目の返信が出ない", 15_000);
  // 1 段目の下には 11 件、2 段目の下には 10 件
  for (const n of [11, 10, 1])
    await until(async () => (await page.getByRole("button", { name: `返信 ${n} 件をたたむ`, exact: true }).count()) > 0, `「返信 ${n} 件をたたむ」が出ない（数え方が合わない）`);
  // いちばん深い返信の左の線は、線の上限（6 本）まで
  const lines = await page.evaluate(() => {
    const el = [...document.querySelectorAll("div")].find((d) => d.textContent === "続く返信 12 段目" && d.children.length === 0);
    let row = el;
    while (row && !(parseFloat(getComputedStyle(row).paddingLeft) > 30)) row = row.parentElement;
    if (!row) return 0;
    return [...row.children].filter((ch) => getComputedStyle(ch).position === "absolute" && ch.getBoundingClientRect().width <= 3 && ch.getBoundingClientRect().height > 20).length;
  });
  if (lines !== 6) throw new Error(`12 段目の左の線が 6 本でない（${lines} 本）`);
  await scrollThread(-20_000);
  await page.getByRole("button", { name: "返信 10 件をたたむ", exact: true }).first().click();
  await page.mouse.move(2, 420);
  await until(async () => !(await visible(page, "続く返信 12 段目")), "2 段目をたたんでも、いちばん深い返信が隠れない");
  if (await visible(page, "続く返信 3 段目")) throw new Error("2 段目をたたんでも、すぐ下の返信が隠れない");
  if (!(await visible(page, "続く返信 2 段目"))) throw new Error("たたんだ返信そのものまで隠れた");
  await page.getByRole("button", { name: "10 件の返信を開く", exact: true }).first().click();
  await until(async () => (await visible(page, "続く返信 12 段目")) || (await scrollThread(600), false), "「＋10 件の返信」で開かない");

  // 写真 6 枚の投稿：全画面では、見ているページと前後 1 枚にだけ画像を置く（ほかは空き。めくると置き換わる）
  const files = ["icon-192.png", "icon-512.png", "icon-maskable-192.png", "icon-maskable-512.png", "apple-touch-icon.png", "favicon-48.png"];
  const photos = await note(author, `写真 6 枚 ${files.map((f) => `${BASE}/e2e/${f}`).join(" ")}`, 60);
  await page.goto(`${BASE}/thread/${photos.id}`);
  await page.getByLabel(/^画像 1\/6/).filter({ visible: true }).first().click();
  await until(() => visible(page, "1/6"), "全画面にならない");
  const placed = () => page.getByRole("button", { name: "画像", exact: true }).count();
  await until(async () => (await placed()) === 2, "1 枚目を開いたのに、前後 1 枚より多く（または少なく）画像を置いている");
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press("ArrowRight");
    await sleep(350);
  }
  await until(() => visible(page, "4/6"), "← → でめくれない");
  await until(async () => (await placed()) === 3, "4 枚目で、前後 1 枚（3・4・5 枚目）だけに画像を置いていない");
  return page;
});

test("軽さ・リレー通信：認証の要る DM 用リレーがつなぎ直しても封筒を since なしで読み直さず（新しい DM は届く）、通知に足した種類（コメント・バッジ・出欠）は DM 用リレーに聞かない", async () => {
  // 前は認証できるたびに DM 用リレーの購読を作り直し（limit 500・since なし）、iPhone で裏から戻るたびに封筒 500 通を読み直していた。
  // 通知に足した種類（kind 1111・8・31925）は、送り先を NDK に任せて DM 用リレーにまで聞いていた
  const url = EXTRA_RELAY(3);
  let extra = await startRelay(portOf(url), { AUTH: "1" });
  /** u として認証してから、認証の要るリレーに送る */
  const sendAuthed = async (u, event) => {
    const ws = new WebSocket(url);
    const inbox = [];
    ws.on("message", (d) => inbox.push(JSON.parse(String(d))));
    await new Promise((resolve, reject) => {
      ws.once("open", resolve);
      ws.once("error", reject);
    });
    const wait = async (pred) => {
      for (let i = 0; i < 200; i++) {
        const k = inbox.findIndex(pred);
        if (k >= 0) return inbox.splice(k, 1)[0];
        await sleep(25);
      }
      throw new Error("認証の要るリレーが返事をしない");
    };
    try {
      const [, challenge] = await wait((m) => m[0] === "AUTH");
      const auth = finalizeEvent({ kind: 22242, created_at: now(), content: "", tags: [["relay", url], ["challenge", challenge]] }, u.sk);
      ws.send(JSON.stringify(["AUTH", auth]));
      await wait((m) => m[0] === "OK" && m[1] === auth.id);
      ws.send(JSON.stringify(["EVENT", event]));
      const ok = await wait((m) => m[0] === "OK" && m[1] === event.id);
      if (!ok[2]) throw new Error(`認証の要るリレーが受け取らない：${ok[3]}`);
    } finally {
      ws.close();
    }
  };
  try {
    const me = user("e2e-light-authdm-me");
    const friend = user("e2e-light-authdm-friend");
    await profile(friend);
    await dmRelays(me, [url]);
    const page = await open(me);
    const dmReqs = async () => ((await statsAt(url)).recent ?? []).filter((r) => r.filters.some((f) => f.kinds?.includes(1059)));
    await until(async () => (await dmReqs()).length > 0, "認証の要る DM 用リレーで、認証のあとに DM を聞かない", 20_000);
    // 認証のあとの作り直し（5 秒に 1 回まで）が起きるなら、起きるまで待つ
    await sleep(6000);
    const shapes = (await statsAt(url)).shapes ?? {};
    const extraAsked = Object.keys(shapes).filter((k) => /kinds\[1111/.test(k));
    if (extraAsked.length > 0) throw new Error(`DM 用リレーに、通知に足した種類の REQ を送った：${extraAsked.join(" / ")}`);
    extra.kill();
    await sleep(1500);
    extra = await startRelay(portOf(url), { AUTH: "1" });
    await until(async () => (await dmReqs()).length > 0, "つなぎ直した認証の要る DM 用リレーに、認証のあと DM を聞き直さない", 30_000);
    await sleep(8000);
    const after = await dmReqs();
    if (process.env.E2E_TRACE) log(`      つなぎ直したあとの DM の REQ：${JSON.stringify(after.map((r) => r.filters))}`);
    const full = after.filter((r) => r.filters.some((f) => f.kinds?.includes(1059) && f.since === undefined));
    if (full.length > 0) throw new Error(`つなぎ直した認証の要る DM 用リレーで、封筒を since なしで読み直した（${full.length} 個）`);
    if (after.length > 4) throw new Error(`つなぎ直した認証の要る DM 用リレーに、DM の REQ を ${after.length} 個送った`);
    // つなぎ直したあとに届いた DM（時刻を散らした封筒）も読める
    await sendAuthed(friend, wrapAt(friend, me.pk, "つなぎ直した認証の要るリレーに届いた DM", now(), now() - 36 * 3600));
    await page.getByLabel(/^DM/).filter({ visible: true }).first().click();
    await until(() => visible(page, "e2e-light-authdm-friend"), "つなぎ直したあとに認証の要る DM 用リレーへ届いた DM が出ない", 20_000);
    return page;
  } finally {
    extra.kill();
  }
});

test("バッジ：バッジの画面に絵・名前・説明・作った人・もらった人（作った人の贈りものだけ）・飾っている人の数が出て、もらった人はその場で飾れる。プロフィール・投稿の naddr・通知から開ける", async () => {
  const me = user("e2e-bdg2-me");
  const issuer = user("e2e-bdg2-issuer");
  const friend = user("e2e-bdg2-friend");
  const faker = user("e2e-bdg2-faker");
  const stranger = user("e2e-bdg2-stranger");
  for (const u of [me, issuer, friend, faker, stranger]) await profile(u);
  const coord = `30009:${issuer.pk}:e2e-bdg2`;
  await publish(issuer, { kind: 30009, content: "", tags: [["d", "e2e-bdg2"], ["name", "丘の上の見張り番"], ["description", "最初にのろしを上げた人"]] });
  const award = await publish(issuer, { kind: 8, content: "", tags: [["a", coord], ["p", me.pk], ["p", friend.pk]] });
  // 作った人でない人が「贈った」ことにしたもの（偽物）。それを飾っている人も数えない
  const fake = await publish(faker, { kind: 8, content: "", tags: [["a", coord], ["p", stranger.pk]] });
  await publish(friend, { kind: 10008, content: "", tags: [["a", coord], ["e", award.id]] });
  await publish(stranger, { kind: 10008, content: "", tags: [["a", coord], ["e", fake.id]] });
  const naddr = nip19.naddrEncode({ kind: 30009, pubkey: issuer.pk, identifier: "e2e-bdg2" });
  const post = await note(friend, `バッジをもらいました nostr:${naddr}`, 30);

  const page = await open(me);
  await goInApp(page, `/badge/${naddr}`);
  await until(() => visible(page, "最初にのろしを上げた人"), "バッジの画面に説明が出ない", 15_000);
  await until(() => visible(page, `${issuer.name} が作ったバッジ`), "バッジの画面に作った人が出ない", 15_000);
  await until(async () => (await page.getByLabel("もらった人 2 人").count()) > 0, "もらった人が 2 人と出ない（偽の贈りものを数えた？）", 15_000);
  await until(async () => (await page.getByLabel("飾っている人 1 人").count()) > 0, "飾っている人の数が 1 と出ない（偽の贈りものを飾った人を数えた？）", 15_000);
  if (await visible(page, stranger.name)) throw new Error("作った人でない人の贈りものをもらった人が、一覧に出た");
  await until(() => visible(page, friend.name), "もらった人の一覧に名前が出ない", 15_000);

  // その場で飾る（10008 と 30008 の両方に、a と e の組で）
  const hasPair = (e) => {
    if (!e) return false;
    const i = e.tags.findIndex((t) => t[0] === "a" && t[1] === coord);
    return i >= 0 && e.tags[i + 1]?.[0] === "e" && e.tags[i + 1][1] === award.id;
  };
  await until(async () => (await page.getByLabel("プロフィールに飾る").filter({ visible: true }).count()) > 0, "もらったバッジに「プロフィールに飾る」が出ない", 15_000);
  await page.getByLabel("プロフィールに飾る").filter({ visible: true }).first().click();
  await until(async () => hasPair(await latestOwn(me, 10008)), "飾ったバッジが kind 10008 に書かれない", 20_000);
  await until(async () => {
    const legacy = await latestOwn(me, 30008);
    return hasPair(legacy) && legacy.tags.find((t) => t[0] === "d")?.[1] === "profile_badges";
  }, "飾ったバッジが古い kind 30008 に書かれない", 20_000);
  await until(async () => (await page.getByLabel("プロフィールから外す").filter({ visible: true }).count()) > 0, "飾ったあと「外す」にならない", 15_000);

  // プロフィールのバッジを押すと、バッジの画面
  await goInApp(page, `/user/${me.pk}`);
  await until(async () => (await page.getByLabel("バッジ：丘の上の見張り番").filter({ visible: true }).count()) > 0, "プロフィールにバッジが出ない", 15_000);
  await page.getByLabel("バッジ：丘の上の見張り番").filter({ visible: true }).first().click();
  await until(async () => (await page.getByLabel("もらった人 2 人").filter({ visible: true }).count()) > 0, "プロフィールのバッジから、バッジの画面が開かない", 15_000);

  // その人のバッジの一覧
  await goInApp(page, `/user-badges/${me.pk}`);
  await until(() => visible(page, "プロフィールに飾っている 1 個"), "その人のバッジの一覧が出ない", 15_000);

  // 投稿の中の naddr は、バッジのカード（押すとバッジの画面）
  await goInApp(page, `/thread/${post.id}`);
  await until(async () => (await page.getByLabel("バッジ「丘の上の見張り番」を開く").filter({ visible: true }).count()) > 0, "投稿の中の naddr がバッジのカードにならない", 15_000);
  await page.getByLabel("バッジ「丘の上の見張り番」を開く").filter({ visible: true }).first().click();
  await until(async () => (await page.getByLabel("飾っている人 1 人").filter({ visible: true }).count()) > 0, "カードからバッジの画面が開かない", 15_000);

  // 通知（もらった）から、バッジの画面
  await goInApp(page, "/alerts");
  await until(() => visible(page, "がバッジを贈りました"), "バッジ（kind 8）が通知に出ない", 15_000);
  await page.getByText("がバッジを贈りました").filter({ visible: true }).first().click();
  await until(async () => (await page.getByLabel("もらった人 2 人").filter({ visible: true }).count()) > 0, "通知からバッジの画面が開かない", 15_000);
  return page;
});

test("バッジ：まとめの画面で、もらったものをその場で飾る・並べ替える・外す・隠す、作ったものを直す（同じ d・ほかのタグは残す）、贈ったものを取り消す（kind 5）、フォローの人のバッジをさがす", async () => {
  const me = user("e2e-bdg3-me");
  const issuer = user("e2e-bdg3-issuer");
  const friend = user("e2e-bdg3-friend");
  for (const u of [me, issuer, friend]) await profile(u);
  await contacts(me, [friend]);
  const coords = {};
  const awards = {};
  for (const [d, name, ago] of [
    ["b1", "一番星", 300],
    ["b2", "二番星", 200],
    ["b3", "いたずら", 100],
  ]) {
    coords[d] = `30009:${issuer.pk}:${d}`;
    await publish(issuer, { kind: 30009, created_at: now() - 600, content: "", tags: [["d", d], ["name", name]] });
    awards[d] = await publish(issuer, { kind: 8, created_at: now() - ago, content: "", tags: [["a", coords[d]], ["p", me.pk]] });
  }
  // さがす：フォローの人が作ったもの・もらったもの
  await publish(friend, { kind: 30009, content: "", tags: [["d", "fr-made"], ["name", "友だちの手作り"]] });
  await publish(issuer, { kind: 30009, content: "", tags: [["d", "fr-got"], ["name", "友だちの勲章"]] });
  await publish(issuer, { kind: 8, content: "", tags: [["a", `30009:${issuer.pk}:fr-got`], ["p", friend.pk]] });
  // ほかのクライアントで作った自分のバッジ（Noroshi の知らないタグつき）
  await publish(me, {
    kind: 30009,
    created_at: now() - 3600,
    content: "",
    tags: [["d", "mine-1"], ["name", "古い名前"], ["description", "古い説明"], ["image", `${BASE}/e2e/icon-192.png`, "192x192"], ["t", "noroshi"]],
  });

  const page = await open(me);
  await goInApp(page, "/badges");
  const order = (e) => (e?.tags ?? []).filter((t) => t[0] === "a").map((t) => t[1]);
  await until(async () => (await page.getByLabel("一番星 を飾る").count()) > 0, "もらったバッジに「飾る」が出ない", 15_000);
  if ((await page.getByLabel(/^バッジ：いたずら（新しい）/).count()) === 0) throw new Error("新しくもらったバッジに NEW が付かない");
  await page.getByLabel("一番星 を飾る").click();
  await until(async () => order(await latestOwn(me, 10008)).join(",") === coords.b1, "飾ったバッジが kind 10008 に書かれない", 20_000);
  await until(async () => (await page.getByLabel("二番星 を飾る").count()) > 0 && (await page.getByLabel("一番星 を外す").count()) > 0, "飾ったあと「外す」にならない", 15_000);
  await page.getByLabel("二番星 を飾る").click();
  await until(async () => order(await latestOwn(me, 10008)).join(",") === `${coords.b1},${coords.b2}`, "2 つ目が後ろに足されない", 20_000);
  await until(async () => (await page.getByLabel("二番星 を上へ").count()) > 0 && (await page.getByLabel("二番星 を上へ").isEnabled()), "並べ替えのボタンが出ない", 15_000);
  await page.getByLabel("二番星 を上へ").click();
  await until(async () => order(await latestOwn(me, 10008)).join(",") === `${coords.b2},${coords.b1}`, "上へで並びが変わらない（10008）", 20_000);
  await until(async () => order(await latestOwn(me, 30008)).join(",") === `${coords.b2},${coords.b1}`, "上へで並びが変わらない（古い 30008）", 20_000);
  await until(async () => (await page.getByLabel("一番星 を外す").count()) > 0 && (await page.getByLabel("一番星 を外す").isEnabled()), "「外す」が押せない", 15_000);
  await page.getByLabel("一番星 を外す").click();
  await until(async () => order(await latestOwn(me, 10008)).join(",") === coords.b2, "外したバッジが残る", 20_000);
  // 隠す（端末の中だけ）
  await until(async () => (await page.getByLabel("いたずら を一覧から隠す").count()) > 0 && (await page.getByLabel("いたずら を一覧から隠す").isEnabled()), "「隠す」が出ない", 15_000);
  await page.getByLabel("いたずら を一覧から隠す").click();
  await until(async () => (await page.getByLabel(/^バッジ：いたずら/).count()) === 0, "隠したバッジが一覧に残る", 10_000);
  await page.getByText("隠したバッジ（1）を見る").click();
  await until(async () => (await page.getByLabel("いたずら を一覧に戻す").count()) > 0, "隠したバッジを見られない", 10_000);

  // 作った：直す（同じ d で出し直し、知らないタグ・絵は残す）
  await page.getByRole("tab", { name: "作った" }).click();
  await until(async () => (await page.getByLabel("「古い名前」を直す").count()) > 0, "作ったバッジが一覧に出ない", 15_000);
  await page.getByLabel("「古い名前」を直す").click();
  await page.getByLabel("バッジの名前").fill("新しい名前");
  await page.getByText("この内容で直す", { exact: true }).click();
  await until(
    async () => {
      const defs = (await query({ kinds: [30009], authors: [me.pk], "#d": ["mine-1"] })).sort((a, b) => b.created_at - a.created_at);
      const e = defs[0];
      const v = (k) => e?.tags.find((t) => t[0] === k)?.[1];
      return v("name") === "新しい名前" && v("description") === "古い説明" && v("image") === `${BASE}/e2e/icon-192.png` && v("t") === "noroshi";
    },
    "直したバッジ（kind 30009）が、同じ d で、ほかのタグを残して出し直されない",
    20_000,
  );
  // 贈る → 贈った → 取り消す
  await until(async () => (await page.getByLabel("「新しい名前」を贈る").count()) > 0, "直した名前が一覧に出ない", 15_000);
  await page.getByLabel("「新しい名前」を贈る").click();
  await page.getByLabel("贈る人の npub").fill(nip19.npubEncode(friend.pk));
  await page.getByLabel("npub の人に贈る").click();
  await until(async () => (await query({ kinds: [8], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "p" && t[1] === friend.pk)), "バッジを贈れない（kind 8）", 15_000);
  const given = (await query({ kinds: [8], authors: [me.pk] }))[0];
  await page.getByRole("tab", { name: "贈った" }).click();
  const revoke = () => page.getByLabel("「新しい名前」の贈りもの（1 人）を取り消す");
  await until(async () => (await revoke().count()) > 0, "贈ったものが「贈った」に出ない", 15_000);
  await revoke().click();
  await until(
    async () => (await query({ kinds: [5], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "e" && t[1] === given.id) && e.tags.some((t) => t[0] === "k" && t[1] === "8")),
    "取り消し（kind 5 の e と k=8）が出ない",
    15_000,
  );
  await until(async () => (await revoke().count()) === 0, "取り消したものが「贈った」に残る", 10_000);

  // さがす：フォローの人が作ったもの・もらったもの
  await page.getByRole("tab", { name: "さがす" }).click();
  await until(() => visible(page, "友だちの手作り"), "フォローの人が作ったバッジが出ない", 15_000);
  await until(() => visible(page, "友だちの勲章"), "フォローの人がもらったバッジが出ない", 15_000);
  if (await visible(page, "新しい名前")) throw new Error("取り消した贈りものが「さがす」に出た");
  return page;
});

test("軽さ・署名：ホームの投稿は見えている行の分だけ署名を確かめ、さかのぼって出した偽物もそこで隠す", async () => {
  // 前は、ホームの購読に届いた投稿（リレーごとに 50 件）を NDK が全部確かめていた（iPhone の Hermes では 1 件 10ms ほど）。
  // いまは出すときに、見えている行とその下 5 行だけを確かめる（verifyShown.ts）
  const me = user("e2e-lazysig-me");
  const friend = user("e2e-lazysig-friend");
  await profile(friend);
  // 1 ページ（50 件）ぶん：本物 48 件と、いちばん上・下のほうに偽物を 1 つずつ（リレーを切るのは 3 つからなので、2 つにしておく）
  for (let i = 0; i < 48; i++) await note(friend, `確かめの投稿 ${String(i).padStart(2, "0")}`, 600 + i * 60);
  await sendRaw(forge(friend, { kind: 1, created_at: now() - 300, content: "上の偽物の投稿" }));
  await sendRaw(forge(friend, { kind: 1, created_at: now() - 600 - 44 * 60 - 30, content: "下の偽物の投稿" }));
  await contacts(me, [friend]);
  const page = await open(me);
  await until(() => visible(page, "確かめの投稿 00"), "ホームに投稿が出ない", 15_000);
  await sleep(2500);
  if (await visible(page, "上の偽物の投稿")) throw new Error("見えている偽の署名の投稿が隠れない");
  // 重さの記録（10 秒ごと）で、確かめた数を数える。前はホームの 50 件を全部確かめていた
  await until(async () => (await page.evaluate(() => globalThis.__noroshiSamples?.() ?? [])).length > 0, "重さの記録がとれない", 15_000);
  const verifiedCount = async () =>
    (await page.evaluate(() => globalThis.__noroshiSamples?.() ?? [])).reduce((n, l) => n + Number(l.match(/署名 (\d+) 件/)?.[1] ?? 0), 0);
  const first = await verifiedCount();
  if (process.env.E2E_TRACE) log(`      開いて 10 秒ほどで確かめた署名：${first} 件`);
  if (first >= 35) throw new Error(`ホームに届いた投稿を全部確かめている（開いて 10 秒ほどで ${first} 件）`);
  // 下まで読み進めると、そこで確かめて、偽物は隠す（本物は出る）
  await page.mouse.move(195, 600);
  for (let i = 0; i < 40 && !(await visible(page, "確かめの投稿 47")); i++) {
    await page.mouse.wheel(0, 700);
    await sleep(300);
  }
  await until(() => visible(page, "確かめの投稿 47"), "下まで読み進められない", 15_000);
  await sleep(2500);
  if (!(await visible(page, "確かめの投稿 44"))) throw new Error("下のほうの本物の投稿が出ない");
  if (await visible(page, "下の偽物の投稿")) throw new Error("さかのぼって出した偽の署名の投稿が隠れない");
  return page;
});
