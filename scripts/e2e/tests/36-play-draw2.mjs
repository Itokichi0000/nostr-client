// 描く（draw2）：ドット絵・手描きアイコン・署名・写真フレーム・投稿カード（docs/notes/draw2.md）
import path from "node:path";
import fs from "node:fs";
import { BASE, ROOT, composeTool, countPixels, doodlePaper, doodleStroke, goInApp, imetaOf, note, open, openComposeMore, profile, query, shotIf, sleep, test, turnOnPlay, until, user, visible } from "../harness.mjs";

/** ドット絵の紙の上をなぞる（from・to は紙の中の割合） */
async function pixelStroke(page, from, to) {
  const paper = page.getByLabel("ドット絵の紙。指やマウスでなぞると塗れます").filter({ visible: true }).first();
  await paper.waitFor({ timeout: 15_000 });
  const box = await paper.boundingBox();
  await page.mouse.move(box.x + box.width * from[0], box.y + box.height * from[1]);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) {
    const t = i / 12;
    await page.mouse.move(box.x + box.width * (from[0] + (to[0] - from[0]) * t), box.y + box.height * (from[1] + (to[1] - from[1]) * t));
  }
  await page.mouse.up();
}

test("ドット絵：なぞって塗り（色・ひとつ戻す）、描きかけは閉じても戻り、添付すると 512 四方のぼやけない PNG と alt「ドット絵」が kind 1 に入る", async () => {
  const me = user("e2e-pixel-me");
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("ドット絵を描いた");
  await composeTool(page, "ドット絵");
  await page.getByLabel("ドットの色：赤").click();
  await pixelStroke(page, [0.1, 0.5], [0.9, 0.5]);
  await page.getByLabel("ドットの色：青").click();
  await pixelStroke(page, [0.5, 0.1], [0.5, 0.9]);
  // ひとつ戻す：青の線だけ消える
  await page.getByLabel("ひとつ戻す").filter({ visible: true }).first().click();
  // 閉じて開き直すと、描きかけが戻る
  await page.getByLabel("ドット絵を閉じる").click();
  await until(async () => (await page.getByLabel("ドット絵の紙。指やマウスでなぞると塗れます").filter({ visible: true }).count()) === 0, "ドット絵が閉じない");
  await composeTool(page, "ドット絵");
  await until(() => visible(page, "描きかけを戻しました"), "閉じたあと、描きかけが戻らない");
  await shotIf(page, "pixel-pad");
  await page.getByRole("button", { name: "このドット絵を添付する" }).click();
  // はじめから説明（alt）「ドット絵」が付いている
  await until(async () => (await page.getByLabel("画像の説明：ドット絵").count()) > 0, "ドット絵が説明つきで添付に並ばない");
  await until(async () => (await page.getByLabel(/^添付 1（置いています）/).count()) === 0, "ドット絵を置き終わらない");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
  let ev;
  await until(
    async () => {
      ev = (await query({ kinds: [1], authors: [me.pk] })).find((e) => e.content.startsWith("ドット絵を描いた"));
      return !!ev;
    },
    "ドット絵の投稿が上がらない",
    15_000,
  );
  const imeta = imetaOf(ev);
  if (!imeta.url || !ev.content.includes(imeta.url)) throw new Error("ドット絵の URL が投稿に入っていない");
  if (imeta.m !== "image/png" || imeta.dim !== "512x512" || imeta.alt !== "ドット絵") throw new Error(`ドット絵の imeta がおかしい（${JSON.stringify(imeta)}）`);
  // 色はぴったり（ぼやけない）：赤（#e0452f）・白い地だけで、間の色がない。青は「ひとつ戻す」で消えた
  const counts = await countPixels(page, imeta.url, {
    red: { min: [0xe0, 0x45, 0x2f, 255], max: [0xe0, 0x45, 0x2f, 255] },
    white: { min: [255, 255, 255, 255] },
    blue: { min: [0x2f, 0x6f, 0xe0, 255], max: [0x2f, 0x6f, 0xe0, 255] },
  });
  if (counts.width !== 512 || counts.height !== 512) throw new Error(`ドット絵の大きさが 512 四方でない（${counts.width}x${counts.height}）`);
  if (counts.red < 512 * 32 * 0.8) throw new Error(`赤の線が入っていない（${JSON.stringify(counts)}）`);
  if (counts.blue > 0) throw new Error(`「ひとつ戻す」で消した青が残っている（${JSON.stringify(counts)}）`);
  if (counts.red + counts.white !== counts.total) throw new Error(`ぼやけた色が混ざっている（${JSON.stringify(counts)}）`);
  // 添付したあとは描きかけを残さない
  await page.goto(`${BASE}/compose`);
  await composeTool(page, "ドット絵");
  await page.getByLabel("ドット絵の紙。指やマウスでなぞると塗れます").filter({ visible: true }).first().waitFor();
  await sleep(500);
  if (await visible(page, "描きかけを戻しました")) throw new Error("添付したドット絵が、描きかけとして残っている");
  // 小さな iPhone の幅（375）：送るボタンがはみ出さないよう、ドット絵は設定の札の段（横にすべらせる）に出る
  const small = await open(me, { width: 375, height: 667, prefs: { mediaServer: `${BASE}/blossom` }, play: { photoFrame: true } });
  await small.goto(`${BASE}/compose`);
  await small.locator("textarea").first().fill("小さな幅");
  await sleep(600);
  const send = await small.getByRole("button", { name: /のろしを上げる/ }).filter({ visible: true }).last().boundingBox();
  if (!send || send.x + send.width > 375) throw new Error(`375 の幅で、送るボタンが画面の外にはみ出した（${JSON.stringify(send)}）`);
  // ドット絵・写真をかざるは「そのほか」の一覧にある
  await openComposeMore(small);
  for (const label of ["ドット絵", "写真をかざる"]) if ((await small.getByRole("button", { name: label, exact: true }).count()) !== 1) throw new Error(`375 の幅で「${label}」が 1 つだけ出ていない`);
  await small.getByRole("button", { name: "ドット絵", exact: true }).click();
  await small.getByLabel("ドット絵の紙。指やマウスでなぞると塗れます").filter({ visible: true }).first().waitFor({ timeout: 10_000 });
  await small.close();
  // オフにすると道具が出ない
  await page.getByLabel("ドット絵を閉じる").click();
  await turnOnPlay(page, { pixelArt: false });
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().waitFor();
  await sleep(500);
  if ((await page.getByRole("button", { name: "ドット絵", exact: true }).count()) > 0) throw new Error("オフにしても「ドット絵」の道具が出ている");
  return page;
});

test("手描きアイコン：プロフィールの編集の「アイコンを変える」→「描いて作る」で描いた絵が、512 四方の PNG で置かれてアイコンになる", async () => {
  const me = user("e2e-drawavatar-me");
  await profile(me);
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  await page.goto(`${BASE}/profile-edit`);
  await page.getByLabel("表示名", { exact: true }).waitFor({ timeout: 15_000 });
  await page.getByLabel("アイコンを変える").click();
  await page.getByText("描いて作る", { exact: true }).click();
  const box = await doodlePaper(page);
  await page.getByLabel("筆の色：朱").click();
  await page.getByLabel("筆の太さ：太い").click();
  await doodleStroke(page, box, [0.2, 0.3], [0.8, 0.7]);
  await page.getByRole("button", { name: "アイコンにする" }).click();
  let url = "";
  await until(async () => {
    await page.getByLabel("画像の URL を開く").click().catch(() => {});
    url = await page.getByLabel("アイコン画像の URL", { exact: true }).inputValue().catch(() => "");
    return url.startsWith(`${BASE}/blossom/`);
  }, "描いた絵がアイコンにならない", 15_000);
  const counts = await countPixels(page, url, { red: { min: [201, 0, 0, 250], max: [255, 109, 89, 255] } });
  if (counts.width !== counts.height || counts.width > 512 || counts.width < 256) throw new Error(`アイコンの大きさがおかしい（${counts.width}x${counts.height}）`);
  if (counts.red < 200) throw new Error(`描いた線がアイコンに入っていない（${JSON.stringify(counts)}）`);
  return page;
});

test("署名（遊び機能・初期オフ）：設定で描いて置くと、ふつうの投稿の最後に絵の URL と imeta（alt 署名）が付く。返信には付けない・外すと付かない", async () => {
  const me = user("e2e-signature-me");
  const friend = user("e2e-signature-friend");
  await Promise.all([profile(me), profile(friend)]);
  const target = await note(friend, "署名の返信先", 60);
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` }, play: { signature: true } });
  await goInApp(page, "/settings?section=play");
  const draw = page.getByRole("button", { name: "署名を描く", exact: true }).filter({ visible: true }).first();
  await until(async () => (await draw.count()) > 0, "遊び機能の設定に「署名を描く」がない", 15_000);
  if (!(await visible(page, "ほかのクライアントでは、投稿のたびに画像が 1 枚付いて見えます"))) throw new Error("ほかのクライアントでの見え方を書いていない");
  await draw.click();
  const box = await doodlePaper(page);
  await doodleStroke(page, box, [0.1, 0.6], [0.9, 0.4]);
  await page.getByRole("button", { name: "署名にする" }).click();
  await until(() => visible(page, "署名を置きました。次の投稿から付きます"), "署名を置けない", 15_000);
  await until(async () => (await page.getByLabel("いまの署名").count()) > 0, "置いた署名が設定に出ない");
  // ふつうの投稿：最後に絵の URL と imeta
  await goInApp(page, "/compose");
  await page.locator("textarea").first().fill("署名つきの投稿");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
  let ev;
  await until(async () => {
    ev = (await query({ kinds: [1], authors: [me.pk] })).find((e) => e.content.startsWith("署名つきの投稿"));
    return !!ev;
  }, "署名つきの投稿が上がらない", 15_000);
  const imeta = imetaOf(ev);
  if (!imeta.url || !ev.content.endsWith(`\n${imeta.url}`)) throw new Error(`署名の URL が本文の最後にない（${ev.content}）`);
  if (imeta.alt !== "署名" || imeta.m !== "image/png") throw new Error(`署名の imeta がおかしい（${JSON.stringify(imeta)}）`);
  const counts = await countPixels(page, imeta.url, { clear: { max: [255, 255, 255, 0] } });
  if (counts.clear < counts.total * 0.5) throw new Error(`署名の地が透明でない（${JSON.stringify(counts)}）`);
  // 返信には付けない
  await goInApp(page, `/compose?reply=${target.id}`);
  // 返信先の投稿が読み込めてから押す（読み込む前に押すと送らない）
  await until(() => visible(page, "署名の返信先"), "返信先の投稿が投稿画面に出ない", 15_000);
  await page.locator("textarea").first().fill("署名なしの返信");
  await page.getByText("返信する", { exact: true }).last().click();
  let reply;
  await until(async () => {
    reply = (await query({ kinds: [1], authors: [me.pk] })).find((e) => e.content.startsWith("署名なしの返信"));
    return !!reply;
  }, "返信が上がらない", 25_000);
  if (reply.content.includes(imeta.url)) throw new Error("返信に署名が付いた");
  // 外すと付かない
  await goInApp(page, "/settings?section=play");
  await page.getByRole("button", { name: "署名を外す", exact: true }).filter({ visible: true }).first().click();
  // 確かめ（Web 版はブラウザの confirm。確認ではいつも「OK」）
  await until(() => page.dialogs.some((m) => m.includes("署名を外しますか")), "署名を外す前に確かめない");
  await until(async () => (await page.getByLabel("いまの署名").count()) === 0, "署名を外せない");
  await goInApp(page, "/compose");
  await page.locator("textarea").first().fill("外したあとの投稿");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
  let after;
  await until(async () => {
    after = (await query({ kinds: [1], authors: [me.pk] })).find((e) => e.content.startsWith("外したあとの投稿"));
    return !!after;
  }, "外したあとの投稿が上がらない", 15_000);
  if (after.content.includes(imeta.url) || after.tags.some((t) => t[0] === "imeta")) throw new Error("外したのに署名が付いた");
  return page;
});

test("写真フレームとステッカー（遊び機能・初期オフ）：選んだ写真に枠（ポップ）と絵文字のステッカーを重ね、1 枚の PNG にして添付できる", async () => {
  const me = user("e2e-frame-me");
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` }, play: { photoFrame: true } });
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("かざった写真");
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), composeTool(page, "写真をかざる")]);
  await chooser.setFiles(path.join(ROOT, "assets/icon/icon-512.png"));
  await page.getByLabel(/^かざる写真/).filter({ visible: true }).first().waitFor({ timeout: 15_000 });
  await page.getByLabel("枠：ポップ").click();
  await page.getByLabel("ステッカー ⭐ を置く").click();
  await until(() => visible(page, "選んだステッカー"), "置いたステッカーが選ばれない");
  await page.getByLabel("ステッカーを大きく").click();
  await shotIf(page, "photo-frame");
  await page.getByRole("button", { name: "この写真を添付する" }).click();
  await until(async () => (await page.getByLabel("添付 1 に説明を付ける").count()) > 0, "かざった写真が添付に並ばない", 15_000);
  await until(async () => (await page.getByLabel(/^添付 1（置いています）/).count()) === 0, "かざった写真を置き終わらない");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
  let ev;
  await until(async () => {
    ev = (await query({ kinds: [1], authors: [me.pk] })).find((e) => e.content.startsWith("かざった写真"));
    return !!ev;
  }, "かざった写真の投稿が上がらない", 15_000);
  const imeta = imetaOf(ev);
  if (imeta.m !== "image/png") throw new Error(`かざった写真が PNG でない（${JSON.stringify(imeta)}）`);
  // ポップの枠：黄色の地とピンクの影が入っている
  const counts = await countPixels(page, imeta.url, {
    yellow: { min: [245, 218, 80, 250], max: [255, 238, 104, 255] },
    pink: { min: [245, 50, 125, 250], max: [255, 72, 150, 255] },
  });
  if (counts.yellow < counts.total * 0.05 || counts.pink < 500) throw new Error(`ポップの枠が絵に入っていない（${JSON.stringify(counts)}）`);
  return page;
});

test("投稿を画像にして共有：投稿の「⋯」→「共有・コピー」→「画像にして共有」で、名前・本文の白いカードの見本が出て、PNG で保存できる", async () => {
  const me = user("e2e-notecard-me");
  await profile(me);
  await note(me, "カードにする投稿です", 60);
  const page = await open(me);
  await page.goto(`${BASE}/user/${me.pk}`);
  await until(() => visible(page, "カードにする投稿です"), "投稿が出ない", 15_000);
  await page.getByLabel("その他の操作").first().click();
  await page.getByText("共有・コピー", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("画像にして共有", { exact: true }).filter({ visible: true }).first().click();
  await page.getByTestId("note-card-preview").filter({ visible: true }).first().waitFor({ timeout: 15_000 });
  await shotIf(page, "note-card");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "画像を保存" }).click()]);
  if (!/^noroshi-[0-9a-f]{8}\.png$/.test(download.suggestedFilename())) throw new Error(`保存するファイルの名前がおかしい（${download.suggestedFilename()}）`);
  const bytes = await fs.promises.readFile(await download.path());
  if (bytes.subarray(1, 4).toString() !== "PNG") throw new Error("保存した画像が PNG でない");
  // CSP が data: の読み込みを許さないので、ページの中で blob: にして数える
  const src = await page.evaluate((b64) => URL.createObjectURL(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: "image/png" })), bytes.toString("base64"));
  const counts = await countPixels(page, src, { white: { min: [250, 250, 250, 250] }, ink: { max: [80, 80, 90, 255] } });
  if (counts.width !== 1080) throw new Error(`カードの幅が 1080 でない（${counts.width}）`);
  if (counts.white < counts.total * 0.4 || counts.ink < 300) throw new Error(`白いカードと文字が入っていない（${JSON.stringify(counts)}）`);
  // オフにすると、メニューに出ない
  await turnOnPlay(page, { noteCard: false });
  await page.goto(`${BASE}/user/${me.pk}`);
  await until(() => visible(page, "カードにする投稿です"), "投稿が出ない", 15_000);
  await page.getByLabel("その他の操作").first().click();
  await page.getByText("共有・コピー", { exact: true }).filter({ visible: true }).first().click();
  await sleep(400);
  if (await visible(page, "画像にして共有")) throw new Error("オフにしても「画像にして共有」が出ている");
  return page;
});
