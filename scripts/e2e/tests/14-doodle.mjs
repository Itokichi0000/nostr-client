// 落書き（docs/doodle.md）────────────────
import { gcm } from "@noble/ciphers/aes.js";
import { hexToBytes } from "@noble/hashes/utils.js";
import { BASE, RELAY, WEB_PORT, blobs, composeBox, composeTool, contacts, countPixels, dmRelays, doodlePaper, doodleStroke, imetaOf, latestOwn, note, noteMenuItem, now, open, profile, publish, query, rumorsFor, shotIf, sleep, test, until, user, visible } from "../harness.mjs";

/** 投稿が指している描き順のイベント（kind 2773）を取ってきて、形を確かめる。返すのは { ref: タグ, event, doc: 中身 } */
async function strokesOf(ev, author) {
  const ref = ev.tags.find((t) => t[0] === "noroshi-doodle");
  if (!ref) throw new Error(`投稿に、描き順への参照（noroshi-doodle）がない（${JSON.stringify(ev.tags)}）`);
  const x = imetaOf(ev).x;
  if (!/^[0-9a-f]{64}$/.test(ref[1]) || ref[3] !== x) throw new Error(`描き順への参照がおかしい（${JSON.stringify(ref)}）`);
  if (ev.tags.some((t) => t[0] === "e" && t[1] === ref[1])) throw new Error("描き順のイベントを e タグで指している（返信・メンションと読まれる）");
  let event;
  await until(async () => {
    event = (await query({ kinds: [2773], authors: [author.pk] })).find((e) => e.id === ref[1]);
    return !!event;
  }, "描き順のイベント（kind 2773）が上がらない");
  if (!event.tags.some((t) => t[0] === "x" && t[1] === x)) throw new Error("描き順のイベントに、絵のハッシュ（x）がない");
  if (!event.tags.some((t) => t[0] === "alt")) throw new Error("描き順のイベントに alt（NIP-31）がない");
  if (event.tags.some((t) => ["p", "t", "e"].includes(t[0]))) throw new Error(`描き順のイベントに、中身から作ったタグが付いた（${JSON.stringify(event.tags)}）`);
  if (event.content.length > 40_000) throw new Error(`描き順のデータが大きすぎる（${event.content.length} 文字）`);
  const doc = JSON.parse(event.content);
  if (doc.v !== 1 || !Array.isArray(doc.s)) throw new Error("描き順のデータの形がおかしい");
  return { ref, event, doc };
}

/** タイムライン・スレッドで「描くところを見る」を押し、再生が始まって、終わるとふつうの画像に戻るのを確かめる */
async function watchReplay(page, { skip = false } = {}) {
  const play = page.getByRole("button", { name: "描くところを見る" }).filter({ visible: true }).first();
  await play.waitFor({ timeout: 15_000 });
  await play.click();
  const playing = page.getByLabel(/^描くところを再生しています/).filter({ visible: true });
  await until(async () => (await playing.count()) > 0, "描くところの再生が始まらない");
  // 再生のあいだ、線が増えていく（SVG の path の数を見る）
  const paths = () => playing.first().locator("path").count();
  if (skip) {
    await playing.first().click();
    await until(async () => (await playing.count()) === 0, "押しても再生が終わらない", 2000);
  } else {
    let most = 0;
    await until(
      async () => {
        most = Math.max(most, await paths().catch(() => 0));
        return (await playing.count()) === 0;
      },
      "再生が終わらない（数秒に縮めているはず）",
      9000,
    );
    if (most < 1) throw new Error("再生のあいだ、線が 1 本も出なかった");
  }
  await until(async () => (await page.getByRole("button", { name: "描くところを見る" }).filter({ visible: true }).count()) > 0, "再生のあと、ボタンが戻らない");
}

test("落書き：線を描いて（色・太さ・ひとつ戻す・やり直す）添付すると、1080 四方の PNG の URL と imeta が kind 1 に入り、描きかけは閉じても戻る", async () => {
  const me = user("e2e-draw-me");
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("描いてみた");
  await composeTool(page, "落書き");
  let box = await doodlePaper(page);
  await doodleStroke(page, box, [0.15, 0.3], [0.85, 0.35]);
  await page.getByLabel("筆の色：朱").click();
  await page.getByLabel("筆の太さ：太い").click();
  await doodleStroke(page, box, [0.2, 0.7], [0.8, 0.6]);
  await doodleStroke(page, box, [0.5, 0.1], [0.5, 0.9]);
  // ひとつ戻す（最後の線だけ消える）→ やり直す（戻る）→ もう一度戻す
  await page.getByLabel("ひとつ戻す").click();
  await page.getByLabel("やり直す").click();
  await page.getByLabel("ひとつ戻す").click();
  // 誤って閉じても、描きかけは残る：閉じて開き直す・ページを読み込み直して開き直す、のどちらでも続きから描ける
  await page.getByLabel("落書きを閉じる").click();
  await until(async () => (await page.getByLabel(/^落書きの紙/).filter({ visible: true }).count()) === 0, "落書きが閉じない");
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("描いてみた");
  await composeTool(page, "落書き");
  box = await doodlePaper(page);
  await until(() => visible(page, "描きかけを戻しました"), "読み込み直したあと、描きかけが戻らない");
  // 戻した絵で、戻す・やり直すも続けられる
  await page.getByLabel("ひとつ戻す").click();
  await page.getByLabel("筆の色：朱").click();
  await page.getByLabel("筆の太さ：太い").click();
  await doodleStroke(page, box, [0.2, 0.7], [0.8, 0.6]);
  await shotIf(page, "doodle-pad");
  await page.getByRole("button", { name: "この絵を添付する" }).click();
  await until(async () => (await page.getByLabel("添付 1 に説明を付ける").count()) > 0, "描いた絵が添付に並ばない");
  await until(async () => (await page.getByLabel(/^添付 1（置いています）/).count()) === 0, "描いた絵を置き終わらない");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
  let ev;
  await until(
    async () => {
      ev = (await query({ kinds: [1], authors: [me.pk] })).find((e) => e.content.startsWith("描いてみた"));
      return !!ev;
    },
    "落書きの投稿が上がらない",
    15_000,
  );
  const imeta = imetaOf(ev);
  if (!imeta.url || !ev.content.includes(imeta.url)) throw new Error("描いた絵の URL が投稿に入っていない");
  if (imeta.m !== "image/png" || imeta.dim !== "1080x1080" || !/^[0-9a-f]{64}$/.test(imeta.x ?? "") || imeta.alt !== "落書き") throw new Error(`描いた絵の imeta がおかしい（${JSON.stringify(imeta)}）`);
  const stored = blobs.get(imeta.x);
  if (!stored || stored.subarray(1, 4).toString() !== "PNG") throw new Error("置いた絵が PNG でない");
  // 紙の色でない点（線）があり、朱の線も入っている。最後の線（縦の線）は「ひとつ戻す」で消えている
  // 和紙の色（#fbf6ea）のまわり
  const PAPER_MIN = [0xfb - 7, 0xf6 - 7, 0xea - 7, 250];
  const PAPER_MAX = [255, 0xf6 + 7, 0xea + 7, 255];
  const counts = await countPixels(page, imeta.url, {
    paper: { min: PAPER_MIN, max: PAPER_MAX },
    red: { min: [201, 0, 0, 250], max: [255, 109, 89, 255] },
    // 縦の線のあったところ（真ん中の上のほう）
    topAll: { box: [0.497, 0.147, 0.503, 0.153] },
    topPaper: { min: PAPER_MIN, max: PAPER_MAX, box: [0.497, 0.147, 0.503, 0.153] },
  });
  const ink = counts.total - counts.paper;
  if (counts.width !== 1080 || counts.height !== 1080) throw new Error(`絵の大きさが 1080 四方でない（${counts.width}x${counts.height}）`);
  if (ink < 2000 || counts.red < 1000) throw new Error(`描いた線が絵に入っていない（${JSON.stringify(counts)}）`);
  if (counts.topAll === 0 || counts.topPaper !== counts.topAll) throw new Error(`「ひとつ戻す」で消した線が残っている（${JSON.stringify(counts)}）`);
  // 添付したあとは、描きかけを残さない（次に開くと白い紙）
  await page.goto(`${BASE}/compose`);
  await composeTool(page, "落書き");
  await doodlePaper(page);
  if (await visible(page, "描きかけを戻しました")) throw new Error("添付した絵が、描きかけとして残っている");
  return page;
});

test("落書きの再生：描き順は別のイベント（kind 2773）で上げ、投稿から独自のタグで指す。タイムラインの「描くところ」で描いた順に再生し、押すと終わる。投稿を消すと描き順も消す", async () => {
  const me = user("e2e-replay-me");
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("描く順番も見てね");
  await composeTool(page, "落書き");
  const box = await doodlePaper(page);
  await doodleStroke(page, box, [0.15, 0.25], [0.85, 0.3]);
  await page.getByLabel("筆の色：空").click();
  await doodleStroke(page, box, [0.2, 0.5], [0.8, 0.55]);
  // 紙の色のある絵の消しゴムは、紙の色で塗る線になる
  await page.getByLabel("消しゴム").click();
  await doodleStroke(page, box, [0.5, 0.15], [0.5, 0.65]);
  await page.getByLabel("消しゴム").click();
  await page.getByLabel("筆の色：朱").click();
  await doodleStroke(page, box, [0.2, 0.8], [0.8, 0.75]);
  await page.getByRole("button", { name: "この絵を添付する" }).click();
  await until(async () => (await page.getByLabel(/^添付 1（置いています）/).count()) === 0 && (await page.getByLabel("添付 1 に説明を付ける").count()) > 0, "描いた絵を置き終わらない");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
  let ev;
  await until(
    async () => {
      ev = (await query({ kinds: [1], authors: [me.pk] })).find((e) => e.content.startsWith("描く順番も見てね"));
      return !!ev;
    },
    "落書きの投稿が上がらない",
    15_000,
  );
  const { event, doc } = await strokesOf(ev, me);
  if (doc.w !== 1000 || doc.h !== 1000 || doc.bg !== "#fbf6ea" || doc.base !== undefined) throw new Error(`描き順のデータの紙がおかしい（${JSON.stringify({ ...doc, s: undefined })}）`);
  // 線は 4 本：色・太さ・開始時刻（最初の線が 0、あとの線ほど大きい）・かかった時間・点
  if (doc.s.length !== 4) throw new Error(`線の数がおかしい（${doc.s.length} 本）`);
  const colors = doc.s.map((x) => x[0]);
  if (colors[0] !== "#2a2723" || colors[1] !== "#3a8ee6" || colors[2] !== "" || colors[3] !== "#e0452f") throw new Error(`線の色（消しゴムは空の文字）がおかしい（${JSON.stringify(colors)}）`);
  const times = doc.s.map((x) => x[2]);
  if (times[0] !== 0 || !(times[1] > times[0] && times[2] > times[1] && times[3] > times[2])) throw new Error(`線の開始時刻がおかしい（${JSON.stringify(times)}）`);
  if (doc.s.some((x) => typeof x[4] !== "string" || x[4].length < 8 || !(x[3] > 0))) throw new Error("線の点・かかった時間が入っていない");
  // タイムラインに、ふつうの画像として出て、「描くところ」のボタンが付く。押すと描いた順に再生し、終わると元の画像に戻る
  await page.goto(`${BASE}/`);
  const hash = imetaOf(ev).x;
  await until(async () => (await page.locator(`img[src*="${hash}"]`).filter({ visible: true }).count()) > 0, "落書きがタイムラインに画像として出ない", 15_000);
  await watchReplay(page);
  await shotIf(page, "doodle-timeline");
  // 押すと、途中で終わる
  await watchReplay(page, { skip: true });
  // 投稿を消すと、描き順のイベントも一緒に消す（削除の依頼に e タグが 2 つ）
  await page.goto(`${BASE}/thread/${ev.id}`);
  await noteMenuItem(page, "この投稿を削除");
  let del;
  await until(async () => {
    del = (await query({ kinds: [5], authors: [me.pk] })).find((d) => d.tags.some((t) => t[0] === "e" && t[1] === ev.id));
    return !!del;
  }, "削除の依頼が上がらない");
  if (!del.tags.some((t) => t[0] === "e" && t[1] === event.id)) throw new Error("投稿を消したのに、描き順のイベントを消していない");
  return page;
});

test("落書きの再生：ほかの人が書いた描き順は使わず、ふつうの画像のまま（再生しない）", async () => {
  const me = user("e2e-replay-bad-me");
  const author = user("e2e-replay-bad-author");
  const other = user("e2e-replay-bad-other");
  await profile(author);
  await contacts(me, [author]);
  const x = "ab".repeat(32);
  const imeta = ["imeta", `url ${BASE}/e2e/icon-192.png`, "m image/png", `x ${x}`, "dim 192x192"];
  const good = { v: 1, w: 1000, h: 1000, bg: "#ffffff", s: [["#e0452f", 14, 0, 500, "ZGTIAcgB"]] };
  // ほかの人が書いた描き順（中身は正しい）を指した投稿
  const stolen = await publish(other, { kind: 2773, content: JSON.stringify(good), tags: [["x", x], ["alt", "x"]] });
  await publish(author, { kind: 1, created_at: now() - 30, content: `ほかの人の描き順 ${BASE}/e2e/icon-192.png`, tags: [imeta, ["noroshi-doodle", stolen.id, RELAY, x]] });
  const page = await open(me);
  await page.goto(`${BASE}/`);
  const play = page.getByRole("button", { name: "描くところを見る" }).filter({ visible: true });
  await until(async () => (await play.count()) === 1, "描き順への参照のある投稿に、ボタンが出ない", 15_000);
  await play.first().click();
  await until(() => visible(page, "描くところのデータが見つかりませんでした"), "ほかの人が書いた描き順なのに、知らせが出ない", 20_000);
  if ((await page.getByLabel(/^描くところを再生しています/).count()) > 0) throw new Error("ほかの人が書いた描き順を再生した");
  // 画像はそのまま出ている
  if ((await page.locator('img[src*="/e2e/icon-192"]').filter({ visible: true }).count()) === 0) throw new Error("再生できなかったあと、画像が出ていない");
  return page;
});

test("落書きの再生：形のおかしい描き順（線の色が色でない）は読まず、ふつうの画像のまま（再生しない）", async () => {
  const me = user("e2e-replay-broken-me");
  const author = user("e2e-replay-broken-author");
  await profile(author);
  await contacts(me, [author]);
  const x = "cd".repeat(32);
  const imeta = ["imeta", `url ${BASE}/e2e/icon-192.png`, "m image/png", `x ${x}`, "dim 192x192"];
  const broken = await publish(author, { kind: 2773, content: JSON.stringify({ v: 1, w: 1000, h: 1000, bg: "#ffffff", s: [["url(#x)", 14, 0, 500, "ZGTIAcgB"]] }), tags: [["x", x], ["alt", "x"]] });
  await publish(author, { kind: 1, created_at: now() - 30, content: `こわれた描き順 ${BASE}/e2e/icon-192.png`, tags: [imeta, ["noroshi-doodle", broken.id, RELAY, x]] });
  const page = await open(me);
  await page.goto(`${BASE}/`);
  const play = page.getByRole("button", { name: "描くところを見る" }).filter({ visible: true });
  await until(async () => (await play.count()) === 1, "ボタンが出ない", 15_000);
  await play.first().click();
  await until(() => visible(page, "描くところのデータが見つかりませんでした"), "形のおかしい描き順なのに、知らせが出ない", 20_000);
  if ((await page.getByLabel(/^描くところを再生しています/).count()) > 0) throw new Error("形のおかしい描き順を再生した");
  return page;
});

test("手描きスタンプ：正方形・透明な紙に描いて 256px の透明な PNG にし、名前を付けて絵文字リスト（kind 10030）に足す。リアクション（kind 7）に :名前: と emoji タグで使え、一覧から外せる", async () => {
  const me = user("e2e-doodle-stamp-me");
  const friend = user("e2e-doodle-stamp-friend");
  await profile(friend);
  await contacts(me, [friend]);
  const target = await publish(friend, { kind: 1, content: "手描きのスタンプください", tags: [] });
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  await page.goto(`${BASE}/stamps`);
  await page.getByRole("button", { name: "描いて作る" }).click();
  const box = await doodlePaper(page);
  if (Math.abs(box.width / box.height - 1) > 0.02) throw new Error("スタンプの紙が正方形でない");
  await until(() => visible(page, "スタンプを描く"), "スタンプを描く画面の見出しが出ない");
  // 紙の色は選べない（透明）
  if ((await page.getByLabel(/^紙の色：/).count()) > 0) throw new Error("スタンプなのに、紙の色を選べる");
  await page.getByLabel("筆の色：朱").click();
  await doodleStroke(page, box, [0.2, 0.3], [0.8, 0.3]);
  await doodleStroke(page, box, [0.2, 0.7], [0.8, 0.7]);
  // 消しゴムは線を本当に消す（透明に戻る）：上の線の真ん中
  await page.getByLabel("消しゴム").click();
  await doodleStroke(page, box, [0.5, 0.15], [0.5, 0.45]);
  await shotIf(page, "doodle-stamp");
  // 描いた線が、透明のしるしの市松模様の上に見えている（Web 版で、市松模様が線の上にかぶっていた）
  const onTop = await page.evaluate(
    ({ x, y }) => {
      const svgs = document.elementsFromPoint(x, y).map((el) => el.closest("svg")).filter(Boolean);
      const ink = svgs.findIndex((el) => el.getAttribute("viewBox") === "0 0 1000 1000");
      const checker = svgs.findIndex((el) => el.getAttribute("viewBox") !== "0 0 1000 1000");
      return ink >= 0 && (checker < 0 || ink < checker);
    },
    { x: box.x + box.width * 0.3, y: box.y + box.height * 0.7 },
  );
  if (!onTop) throw new Error("スタンプの紙で、描いた線が市松模様の下に隠れている");
  await page.getByRole("button", { name: "スタンプにする" }).click();
  await until(async () => (await page.getByLabel("スタンプの画像を選び直す").count()) > 0, "描いた絵が、スタンプの画像に入らない");
  // 名前は半角の英数字と _ だけ（ほかの文字は入らない）
  await page.getByLabel("スタンプの名前").fill("neko-ねこ_1");
  if ((await page.getByLabel("スタンプの名前").inputValue()) !== "neko_1") throw new Error("スタンプの名前に、英数字と _ のほかの文字が入った");
  await page.getByText("スタンプを足す").click();
  let list;
  await until(
    async () => {
      list = (await query({ kinds: [10030], authors: [me.pk] })).find((e) => e.tags.some((t) => t[0] === "emoji" && t[1] === "neko_1"));
      return !!list;
    },
    "手描きスタンプが絵文字リスト（kind 10030）に入らない",
    15_000,
  );
  const url = list.tags.find((t) => t[0] === "emoji" && t[1] === "neko_1")[2];
  if (!url.startsWith(`${BASE}/blossom/`)) throw new Error(`スタンプの画像の置き場所がおかしい（${url}）`);
  // 256 四方の透明な PNG：線のないところは透明、朱の線があり、消しゴムで消したところは透明に戻っている
  const counts = await countPixels(page, url, {
    clear: { max: [255, 255, 255, 0] },
    red: { min: [201, 0, 0, 250], max: [255, 109, 89, 255] },
    erasedAll: { box: [0.492, 0.25, 0.508, 0.35] },
    erasedClear: { max: [255, 255, 255, 0], box: [0.492, 0.25, 0.508, 0.35] },
  });
  if (counts.width !== 256 || counts.height !== 256) throw new Error(`スタンプの大きさが 256 四方でない（${counts.width}x${counts.height}）`);
  if (counts.clear < 40_000 || counts.red < 800) throw new Error(`スタンプが透明な地に線、になっていない（${JSON.stringify(counts)}）`);
  if (counts.erasedAll === 0 || counts.erasedClear !== counts.erasedAll) throw new Error(`消しゴムで消したところが透明に戻っていない（${JSON.stringify(counts)}）`);
  // 一覧に並ぶ
  await until(async () => (await page.getByLabel(":neko_1: を外す").count()) > 0, "足したスタンプが一覧に出ない");
  // リアクションのピッカーの「自分のスタンプ」から選んで送る：kind 7、中身は :neko_1:、emoji タグに画像の URL
  await page.goto(`${BASE}/thread/${target.id}`);
  await until(() => visible(page, "手描きのスタンプください"), "投稿が出ない", 15_000);
  await page.getByLabel(/^リアクション \d+件。押すと絵文字/).first().click();
  await page.getByLabel(":neko_1:").first().click();
  let reaction;
  await until(
    async () => {
      reaction = (await query({ kinds: [7], authors: [me.pk], "#e": [target.id] })).find((e) => e.content === ":neko_1:");
      return !!reaction;
    },
    "手描きスタンプのリアクション（kind 7）が送られない",
    15_000,
  );
  const tag = reaction.tags.find((t) => t[0] === "emoji");
  if (!tag || tag[1] !== "neko_1" || tag[2] !== url) throw new Error(`リアクションの emoji タグがおかしい（${JSON.stringify(tag)}）`);
  // 投稿の下に、絵として出る
  await until(async () => (await page.locator(`img[src="${url}"]`).filter({ visible: true }).count()) > 0, "送ったスタンプが、投稿の下に絵で出ない");
  // 一覧から外す（絵文字リストから消える）
  await page.goto(`${BASE}/stamps`);
  await page.getByLabel(":neko_1: を外す").click();
  await until(async () => !(await latestOwn(me, 10030))?.tags.some((t) => t[0] === "emoji" && t[1] === "neko_1"), "外したスタンプが、絵文字リストに残っている", 15_000);
  return page;
});

test("手書き DM：描いたメモは送る前の欄に置き、送信で暗号化してから置いて kind 15 で送る（サーバーには暗号文だけ。公開のイベントには何も出ない）。受け取った側には絵で出る", async () => {
  const me = user("e2e-doodle-dm-me");
  const peer = user("e2e-doodle-dm-peer");
  await profile(peer);
  await profile(me);
  await dmRelays(me, [RELAY]);
  await dmRelays(peer, [RELAY]);
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  await page.goto(`${BASE}/dm/${peer.pk}`);
  await sleep(1000);
  const before = blobs.size;
  await page.getByLabel("手書きメモを送る（暗号化）").click();
  let box = await doodlePaper(page);
  await until(() => visible(page, "手書きメモ"), "手書きメモの見出しが出ない");
  await page.getByLabel("筆の色：朱").click();
  await page.getByLabel("筆の太さ：太い").click();
  await doodleStroke(page, box, [0.15, 0.4], [0.85, 0.45]);
  // 誤って閉じても、この会話の描きかけは残る
  await page.getByLabel("落書きを閉じる").click();
  await until(async () => (await page.getByLabel(/^落書きの紙/).filter({ visible: true }).count()) === 0, "手書きメモが閉じない");
  await page.getByLabel("手書きメモを送る（暗号化）").click();
  box = await doodlePaper(page);
  await until(() => visible(page, "描きかけを戻しました"), "手書きメモの描きかけが戻らない");
  await doodleStroke(page, box, [0.15, 0.7], [0.85, 0.65]);
  await shotIf(page, "doodle-dm-pad");
  await page.getByRole("button", { name: "このメモを使う" }).click();
  // 送る前の欄に置く（まだ送らない・まだ何も置かない）
  await until(async () => (await page.getByLabel("送る前の写真・動画 1 個").filter({ visible: true }).count()) > 0, "描いたメモが送る前の欄に置かれない", 5000);
  await sleep(1200);
  if ((await rumorsFor(peer, (r) => r.kind === 15)).length > 0) throw new Error("描いただけで、メモが送られた");
  if (blobs.size !== before) throw new Error("送る前に、メモをサーバーに置いた");
  await shotIf(page, "doodle-dm-staged");
  await page.getByLabel("送信", { exact: true }).click();
  let rumor;
  await until(
    async () => {
      rumor = (await rumorsFor(peer, (r) => r.kind === 15))[0];
      return !!rumor;
    },
    "手書きメモ（kind 15）が相手に届かない",
    20_000,
  );
  const tag = (n) => rumor.tags.find((t) => t[0] === n)?.[1];
  if (tag("file-type") !== "image/png" || tag("encryption-algorithm") !== "aes-gcm" || tag("dim") !== "1080x1080") throw new Error(`手書きメモのタグがおかしい（${JSON.stringify(rumor.tags)}）`);
  // サーバーにあるのは暗号文だけ。相手の鍵で開くと PNG になる
  const stored = blobs.get(tag("x"));
  if (!stored) throw new Error("暗号化したメモがサーバーにない");
  if (stored.subarray(1, 4).toString() === "PNG") throw new Error("サーバーに、暗号化していない絵が置かれている");
  if (blobs.size !== before + 1) throw new Error(`サーバーに置いたものが 1 つでない（${blobs.size - before}）`);
  const plain = Buffer.from(gcm(hexToBytes(tag("decryption-key")), hexToBytes(tag("decryption-nonce"))).decrypt(new Uint8Array(stored)));
  if (plain.subarray(1, 4).toString() !== "PNG") throw new Error("相手の鍵で開いたメモが PNG でない");
  // 公開のイベントには何も出ない（投稿・描き順のイベントを作らない。鍵と URL は封筒の中だけ）
  const mine = await query({ authors: [me.pk], kinds: [1, 20, 1111, 2773] });
  if (mine.length > 0) throw new Error(`手書き DM で、公開のイベントが上がった（kind ${mine.map((e) => e.kind).join(", ")}）`);
  const wraps = await query({ kinds: [1059], "#p": [peer.pk] });
  if (wraps.some((w) => w.content.includes(tag("x")) || JSON.stringify(w.tags).includes(tag("decryption-key")))) throw new Error("封筒の外に、メモの置き場所か鍵が出ている");
  // 送った側の画面に、絵で出る
  await until(async () => (await page.getByLabel(/暗号化された写真/).filter({ visible: true }).count()) > 0, "送ったメモが吹き出しに出ない", 10_000);
  // 送ったあとは、描きかけを残さない
  await page.getByLabel("手書きメモを送る（暗号化）").click();
  await doodlePaper(page);
  if (await visible(page, "描きかけを戻しました")) throw new Error("送ったメモが、描きかけとして残っている");
  await page.context().close();
  // 受け取った側：会話に絵で出る（復号して出す）
  const other = await open(peer);
  await other.goto(`${BASE}/dm/${me.pk}`);
  await until(async () => (await other.getByLabel(/暗号化された写真/).filter({ visible: true }).count()) > 0, "受け取った手書きメモが、絵で出ない", 20_000);
  await until(async () => (await other.locator('img[src^="blob:"]').filter({ visible: true }).count()) > 0, "受け取った手書きメモを復号した絵が出ない", 15_000);
  await shotIf(other, "doodle-dm-received");
  return other;
});

/** 投稿の「返信」を長押しして、「落書きで返信」を選ぶ（スレッドの画面で） */
async function openDoodleReply(page, noteId) {
  await page.goto(`${BASE}/thread/${noteId}`);
  const reply = page.getByLabel(/^返信 \d+件。返信する/).filter({ visible: true }).first();
  await reply.waitFor({ timeout: 15_000 });
  await reply.click({ delay: 800 });
  await page.getByRole("button", { name: "落書きで返信", exact: true }).filter({ visible: true }).first().click();
}

/** 落書きを添付して、返信として上げる。上がった返信（kind 1）を返す */
async function attachAndReply(page, me, text) {
  await page.getByRole("button", { name: "この絵を添付する" }).click();
  await until(async () => (await page.getByLabel("添付 1 に説明を付ける").count()) > 0, "描いた絵が添付に並ばない");
  await until(async () => (await page.getByLabel(/^添付 1（置いています）/).count()) === 0, "描いた絵を置き終わらない");
  await composeBox(page).fill(text);
  await page.getByText("返信する").filter({ visible: true }).last().click();
  let ev;
  await until(
    async () => {
      ev = (await query({ kinds: [1], authors: [me.pk] })).find((e) => e.content.startsWith(text));
      return !!ev;
    },
    "落書きの返信が上がらない",
    15_000,
  );
  return ev;
}

test("落書きで返信（テキストの投稿）：投稿のカードの上に描いて 1 枚の PNG にし、NIP-10 の root / reply と p タグで返信する", async () => {
  const me = user("e2e-doodle-reply-me");
  const alice = user("e2e-doodle-reply-alice");
  const bob = user("e2e-doodle-reply-bob");
  await profile(alice);
  await profile(bob);
  const root = await note(alice, "スレッドのはじまり", 300);
  // bob の返信（root の印つき）に、落書きで返信する
  const mid = await publish(bob, {
    kind: 1,
    created_at: now() - 120,
    content: "今夜は駅前でハードウェアウォレットの勉強会。セルフカストディを始めたい人ぜひ来てください #bitcoin",
    tags: [["e", root.id, "", "root", alice.pk], ["p", alice.pk]],
  });
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  await openDoodleReply(page, mid.id);
  const box = await doodlePaper(page);
  // カードは横長（幅 1000 × 高さ 620）
  if (Math.abs(box.width / box.height - 1000 / 620) > 0.03) throw new Error(`カードの紙の縦横比がおかしい（${box.width}x${box.height}）`);
  await until(() => visible(page, "元の投稿のカードの上に描けます"), "カードに描く案内が出ない");
  await page.getByLabel("筆の色：朱").click();
  await page.getByLabel("筆の太さ：太い").click();
  await doodleStroke(page, box, [0.1, 0.85], [0.9, 0.8]);
  await shotIf(page, "doodle-reply-card");
  const ev = await attachAndReply(page, me, "いいね！行きます");
  // NIP-10：root は元の投稿、reply は返信先。p は返信先の人が先頭
  const e = ev.tags.filter((t) => t[0] === "e");
  if (e.length !== 2 || e[0][1] !== root.id || e[0][3] !== "root" || e[1][1] !== mid.id || e[1][3] !== "reply" || e[1][4] !== bob.pk) throw new Error(`返信の e タグがおかしい（${JSON.stringify(e)}）`);
  const p = ev.tags.filter((t) => t[0] === "p").map((t) => t[1]);
  if (p[0] !== bob.pk || !p.includes(alice.pk) || p.includes(me.pk)) throw new Error(`返信の p タグがおかしい（${JSON.stringify(p)}）`);
  const imeta = imetaOf(ev);
  if (!ev.content.includes(imeta.url) || imeta.m !== "image/png" || imeta.dim !== "1080x670" || imeta.alt !== "落書きの返信") throw new Error(`返信の絵の imeta がおかしい（${JSON.stringify(imeta)}）`);
  // 1 枚の絵に、カード（白い地と文字）と朱の線が入っている
  const counts = await countPixels(page, imeta.url, {
    white: { min: [250, 250, 250, 255] },
    red: { min: [201, 0, 0, 250], max: [255, 109, 89, 255] },
    // カードの文字（濃い色）：本文のあたり
    text: { max: [90, 90, 100, 255], box: [0.06, 0.3, 0.94, 0.6] },
    clear: { max: [255, 255, 255, 5] },
  });
  if (counts.width !== 1080 || counts.height !== 670) throw new Error(`返信の絵の大きさがおかしい（${counts.width}x${counts.height}）`);
  if (counts.white < 300_000 || counts.red < 1000 || counts.text < 500 || counts.clear > 0) throw new Error(`カードと線が 1 枚に重なっていない（${JSON.stringify(counts)}）`);
  // 描き順のデータには、線と、下に敷いたカード（名前・日付・折り返した行）が入る。再生は、カードの上で線だけを描く
  const { doc } = await strokesOf(ev, me);
  if (doc.bg !== null || doc.base?.t !== "card" || doc.base.name !== "e2e-doodle-reply-bob" || !doc.base.lines.join("").includes("ハードウェアウォレット") || doc.w !== 1000 || doc.h !== 620)
    throw new Error(`描き順のデータに、カードが入っていない（${JSON.stringify({ ...doc, s: undefined })}）`);
  if (doc.s.length !== 1 || doc.s[0][0] !== "#e0452f") throw new Error("描き順のデータの線がおかしい");
  await page.goto(`${BASE}/thread/${ev.id}`);
  await watchReplay(page);
  return page;
});

test("落書きで返信（画像の投稿）：元の画像を下に敷いて描き、縦横比を保った 1 枚にする。何枚かあれば選び、読めない画像はカードに描く", async () => {
  const me = user("e2e-doodle-image-me");
  const author = user("e2e-doodle-image-author");
  await profile(author);
  // 横長の写真 1 枚（同じサーバーなので、中身を読める）
  const photo = `${BASE}/e2e-media/gps.jpg`;
  const one = await note(author, `丘の写真 ${photo}`, 200);
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  const size = await page.evaluate(async (src) => {
    const bmp = await createImageBitmap(await (await fetch(src)).blob());
    return { w: bmp.width, h: bmp.height };
  }, photo);
  await openDoodleReply(page, one.id);
  let box = await doodlePaper(page);
  if (Math.abs(box.width / box.height - size.w / size.h) > 0.03) throw new Error(`紙の縦横比が、元の画像と違う（${box.width}x${box.height}、画像 ${size.w}x${size.h}）`);
  await page.getByLabel("筆の色：朱").click();
  await page.getByLabel("筆の太さ：太い").click();
  await doodleStroke(page, box, [0.1, 0.5], [0.9, 0.5]);
  // 消しゴムは、線だけを消す（下の画像は消えない）：線の真ん中を縦に消す
  await page.getByLabel("消しゴム").click();
  await doodleStroke(page, box, [0.5, 0.2], [0.5, 0.8]);
  await shotIf(page, "doodle-reply-image");
  const ev = await attachAndReply(page, me, "ここ！");
  const e = ev.tags.filter((t) => t[0] === "e");
  if (e.length !== 1 || e[0][1] !== one.id || e[0][3] !== "root") throw new Error(`返信の e タグがおかしい（${JSON.stringify(e)}）`);
  const imeta = imetaOf(ev);
  const [w, h] = imeta.dim.split("x").map(Number);
  if (Math.max(w, h) !== 1080 || Math.abs(w / h - size.w / size.h) > 0.02) throw new Error(`合成した絵が、元の画像の縦横比でない（${imeta.dim}）`);
  const counts = await countPixels(page, imeta.url, {
    red: { min: [201, 0, 0, 250], max: [255, 109, 89, 255] },
    clear: { max: [255, 255, 255, 250] },
    // 消しゴムで消したところ（線の真ん中）に、朱が残っていない
    erasedRed: { min: [201, 0, 0, 250], max: [255, 109, 89, 255], box: [0.495, 0.3, 0.505, 0.7] },
  });
  if (counts.red < 1000) throw new Error(`線が絵に入っていない（${JSON.stringify(counts)}）`);
  if (counts.clear > 0) throw new Error(`消しゴムで下の画像まで消えた・透明なところがある（${JSON.stringify(counts)}）`);
  if (counts.erasedRed > 0) throw new Error(`消しゴムで線が消えていない（${JSON.stringify(counts)}）`);
  // 描き順のデータには、元の画像の URL と線（朱の線と、消しゴムの線）が入る。再生は、元の画像の上で線だけを描く
  const strokes = await strokesOf(ev, me);
  if (strokes.doc.bg !== null || strokes.doc.base?.t !== "image" || strokes.doc.base.url !== photo) throw new Error(`描き順のデータに、元の画像が入っていない（${JSON.stringify(strokes.doc.base)}）`);
  if (strokes.doc.s.length !== 2 || strokes.doc.s[0][0] !== "#e0452f" || strokes.doc.s[1][0] !== "") throw new Error("描き順のデータの線（朱・消しゴム）がおかしい");
  await page.goto(`${BASE}/thread/${ev.id}`);
  await watchReplay(page);
  // 再生のあいだは、元の画像が下に出ている
  await page.getByRole("button", { name: "描くところを見る" }).filter({ visible: true }).first().click();
  await until(async () => (await page.getByLabel(/^描くところを再生しています/).locator(`image[href*="gps.jpg"]`).count()) > 0, "再生のとき、元の画像が下に出ていない");
  await shotIf(page, "doodle-replay-image");
  await page.getByLabel(/^描くところを再生しています/).first().click();

  // 何枚かある投稿：どの絵に描くかを選ぶ
  const two = await note(author, `2 枚あります ${BASE}/e2e/icon-192.png ${photo}`, 100);
  await openDoodleReply(page, two.id);
  await until(() => visible(page, "どの絵に描きますか？"), "何枚かあるのに、選ぶ画面が出ない");
  await shotIf(page, "doodle-reply-pick");
  await page.getByLabel("画像 1 に描く").click();
  box = await doodlePaper(page);
  if (Math.abs(box.width / box.height - 1) > 0.03) throw new Error("選んだ画像（正方形）の縦横比になっていない");
  // 選び直す → 投稿のカードに描く
  await page.getByRole("button", { name: "下の絵を選び直す" }).click();
  await page.getByRole("button", { name: "投稿のカードに描く" }).click();
  box = await doodlePaper(page);
  if (Math.abs(box.width / box.height - 1000 / 620) > 0.03) throw new Error("カードを選んだのに、カードの紙になっていない");
  await page.getByLabel("落書きを閉じる").click();

  // 中身を読ませないサーバーの画像（別のオリジンで、CORS を許していない）：カードに描く、と知らせる
  const blocked = await note(author, `読めない画像 http://127.0.0.1:${WEB_PORT}/e2e/icon-512.png`, 50);
  await openDoodleReply(page, blocked.id);
  await until(() => visible(page, "この画像は読み込めなかったので、投稿のカードに描きます"), "読めない画像のとき、カードに切り替わらない", 30_000);
  box = await doodlePaper(page);
  if (Math.abs(box.width / box.height - 1000 / 620) > 0.03) throw new Error("読めない画像のとき、カードの紙になっていない");
  // 画像が読めないことは、画面のエラー（CORS のコンソールの行）にしない
  page.errors.length = 0;
  return page;
});

test("Amethyst・動画と写真：「画像を押すまで読まない」「動画を押すまで読まない」で、投稿の画像・動画の表紙が灰色の枠になり、押すと出る", async () => {
  const me = user("e2e-lazy-me");
  const author = user("e2e-lazy-author");
  await profile(author);
  const target = await note(author, `写真です ${BASE}/e2e/icon-192.png`, 60);
  const clip = await publish(author, {
    kind: 21,
    created_at: now() - 30,
    content: "表紙のある動画",
    tags: [["title", "表紙の動画"], ["imeta", `url ${BASE}/e2e-media/clip.webm`, "m video/webm", `image ${BASE}/e2e/icon-512.png`]],
  });
  const page = await open(me, { prefs: { imagesOnTap: true, videosOnTap: true } });
  await page.goto(`${BASE}/thread/${target.id}`);
  await until(async () => (await page.getByLabel("画像を押して読む").filter({ visible: true }).count()) > 0, "画像が灰色の枠にならない", 15_000);
  if ((await page.locator('img[src*="/e2e/icon-192"]').count()) > 0) throw new Error("押す前から画像を読んでいる");
  await page.getByLabel("画像を押して読む").filter({ visible: true }).first().click();
  await until(async () => (await page.locator('img[src*="/e2e/icon-192"]').count()) > 0, "押しても画像が出ない");
  await page.goto(`${BASE}/thread/${clip.id}`);
  await until(async () => (await page.getByLabel("動画を押して読む").filter({ visible: true }).count()) > 0, "動画の表紙が灰色の枠にならない", 15_000);
  if ((await page.locator('img[src*="/e2e/icon-512"]').count()) > 0) throw new Error("押す前から動画の表紙を読んでいる");
  await page.getByLabel("動画を押して読む").filter({ visible: true }).first().click();
  await until(async () => (await page.locator('img[src*="/e2e/icon-512"]').count()) > 0, "押しても動画の表紙が出ない");
  // 設定 → 表示 で切り替えられる
  await page.goto(`${BASE}/settings?section=display`);
  await until(async () => (await page.getByRole("switch", { name: "画像を押すまで読まない" }).count()) > 0, "設定に「画像を押すまで読まない」がない");
  await until(async () => (await page.getByRole("switch", { name: "動画を押すまで読まない" }).count()) > 0, "設定に「動画を押すまで読まない」がない");
  return page;
});
