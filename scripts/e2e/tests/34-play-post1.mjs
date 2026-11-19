// 投稿の遊び（まとまり post1）：スクラッチ・手紙・サイコロとおみくじ・効果音・絵文字だけ・21 文字チャレンジ
import { BASE, contacts, goInApp, note, now, open, openComposeMore, post1Chip, post1Compose, post1Send, post1Sent, profile, publish, query, sleep, test, turnOnPlay, until, user, visible } from "../harness.mjs";

/** この文が、読み上げ・操作から隠した枠（aria-hidden）の中にあるか */
const post1Hidden = (page, text) =>
  page
    .getByText(text)
    .filter({ visible: true })
    .first()
    .evaluate((el) => !!el.closest('[aria-hidden="true"]'));
/** id の i 番の 4 バイトから n 面を振る（docs/custom-events.md の決め方を、アプリのコードとは別に書いたもの） */
function post1Roll(id, sides, from = 0) {
  const limit = Math.floor(0x100000000 / sides) * sides;
  for (let i = from; i < 8; i++) {
    const v = parseInt(id.slice(i * 8, i * 8 + 8), 16);
    if (v < limit) return (v % sides) + 1;
  }
  return (parseInt(id.slice(from * 8, from * 8 + 8), 16) % sides) + 1;
}

test("スクラッチ投稿：札を選んで上げると閲覧注意と印のタグが付き、Noroshi では銀の面を横にこするとめくれる。「めくる」でも開く。オフではふつうの閲覧注意", async () => {
  const me = user("e2e-scratch-me");
  const friend = user("e2e-scratch-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  // 友だちのスクラッチ：本人が別に付けた閲覧注意もある（めくったあとに、いつもの閲覧注意が出る）
  await publish(friend, { kind: 1, created_at: now() - 60, content: "二重に隠した中身", tags: [["content-warning", "ネタバレ"], ["content-warning", "スクラッチ"], ["noroshi-scratch", "1"]] });
  const page = await open(me);
  await until(async () => (await page.getByTestId("scratch-cover").filter({ visible: true }).count()) === 1, "友だちのスクラッチ投稿に、銀の面が出ない", 15_000);

  // 札を選んで上げる（初期オン）。本文はそのまま、閲覧注意（NIP-36）と印のタグが付く
  await post1Compose(page, "スクラッチの中身のひみつ");
  await post1Chip(page, "スクラッチにする");
  await until(() => visible(page, "スクラッチで上げます"), "札をオンにしても、説明が出ない");
  await post1Send(page);
  const sent = await post1Sent(me, "スクラッチの中身のひみつ", "スクラッチ投稿がリレーに届かない（本文が変わった？）");
  if (!sent.tags.some((t) => t[0] === "content-warning" && t[1] === "スクラッチ")) throw new Error(`閲覧注意のタグがない：${JSON.stringify(sent.tags)}`);
  if (!sent.tags.some((t) => t[0] === "noroshi-scratch" && t[1] === "1")) throw new Error(`スクラッチの印のタグがない：${JSON.stringify(sent.tags)}`);

  // 自分の投稿も銀の面でおおわれる。中身は読み上げ・操作から隠れていて、閲覧注意の「もっと見る」は出ない
  const covers = page.getByTestId("scratch-cover").filter({ visible: true });
  await until(async () => (await covers.count()) === 2, "上げたスクラッチ投稿に、銀の面が出ない", 15_000);
  if (!(await post1Hidden(page, "スクラッチの中身のひみつ"))) throw new Error("おおっているのに、中身が読み上げから隠れていない");
  if ((await page.getByLabel(/^閲覧注意：スクラッチ/).filter({ visible: true }).count()) !== 0) throw new Error("スクラッチなのに、閲覧注意（理由：スクラッチ）の札が見えている");
  if (!(await visible(page, "こすってめくる"))) throw new Error("銀の面に「こすってめくる」が出ていない");

  // 縦に動かしはじめたら（スクロールしたい）、こすったと数えない。こするのは自分の投稿（いちばん上）の面
  // （一覧は行を位置で並べるので、DOM の順は画面の順と限らない）
  const boxes = (await Promise.all((await covers.all()).map((c) => c.boundingBox()))).filter(Boolean);
  const box = boxes.reduce((a, b) => (b.y < a.y ? b : a));
  const x0 = box.x + 8;
  const x1 = box.x + box.width - 8;
  await page.mouse.move(x0, box.y + 6);
  await page.mouse.down();
  await page.mouse.move(x0, box.y + box.height - 6, { steps: 6 });
  for (let i = 0; i < 3; i++) {
    await page.mouse.move(x1, box.y + box.height * 0.3, { steps: 10 });
    await page.mouse.move(x0, box.y + box.height * 0.7, { steps: 10 });
  }
  await page.mouse.up();
  await sleep(500);
  if ((await covers.count()) !== 2) throw new Error("縦に動かしはじめたのに、めくれた");
  if (page.url().includes("/thread/")) throw new Error("銀の面を押したら、投稿が開いた");

  // 横にこすると、半分ほどでめくれる。投稿は開かない
  await page.mouse.move(x0, box.y + box.height * 0.25);
  await page.mouse.down();
  await page.mouse.move(x1, box.y + box.height * 0.25, { steps: 14 });
  await page.mouse.move(x0, box.y + box.height * 0.75, { steps: 14 });
  await page.mouse.move(x1, box.y + box.height * 0.75, { steps: 14 });
  await page.mouse.up();
  await until(async () => (await covers.count()) === 1, "横にこすっても、めくれない", 10_000);
  if (await post1Hidden(page, "スクラッチの中身のひみつ")) throw new Error("めくったのに、中身が隠れたまま");
  await sleep(400);
  if (page.url().includes("/thread/")) throw new Error("こすって離したら、投稿が開いた");

  // 「めくる」のボタンでも開く。本人が付けた閲覧注意は、めくったあとに出る
  await page.getByRole("button", { name: "スクラッチをめくる" }).filter({ visible: true }).first().click();
  await until(async () => (await covers.count()) === 0, "「めくる」を押しても、めくれない", 10_000);
  await until(async () => (await page.getByLabel(/^閲覧注意：ネタバレ。タップで表示/).filter({ visible: true }).count()) === 1, "本人が付けた閲覧注意が、めくったあとに出ない", 10_000);
  if (await visible(page, "二重に隠した中身")) throw new Error("本人が付けた閲覧注意の中身が、めくっただけで見えた");

  // めくったことは覚えている（投稿を開いて戻っても、銀の面に戻らない）
  await page.getByText("スクラッチの中身のひみつ").filter({ visible: true }).first().click();
  await until(() => page.url().includes("/thread/"), "めくった投稿の本文を押しても、開かない", 10_000);
  if ((await covers.count()) !== 0) throw new Error("開いた投稿で、また銀の面に戻った");
  await page.goBack();
  await until(() => visible(page, "スクラッチの中身のひみつ"), "戻ったら、めくった投稿が出ない", 10_000);
  if ((await covers.count()) !== 0) throw new Error("戻ったら、また銀の面に戻った");

  // オフにすると、ふつうの閲覧注意の投稿に見える。投稿画面の札も出ない
  await turnOnPlay(page, { scratch: false });
  await until(async () => (await page.getByLabel(/^閲覧注意：スクラッチ。タップで表示/).filter({ visible: true }).count()) === 1, "オフのとき、ふつうの閲覧注意として出ない", 15_000);
  if ((await covers.count()) !== 0) throw new Error("オフなのに、銀の面が出た");
  await post1Compose(page, "オフのとき");
  await openComposeMore(page);
  if ((await page.getByRole("button", { name: "スクラッチにする", exact: true }).filter({ visible: true }).count()) !== 0) throw new Error("オフなのに、投稿画面にスクラッチの札がある");
  return page;
});

test("手紙モード：宛先のない手紙は送れず、返信で選ぶと印のタグが付く。Noroshi では封筒で届き、押すと開く。自分あては紙吹雪。オフではふつうの投稿", async () => {
  const me = user("e2e-letter-me");
  const friend = user("e2e-letter-friend");
  const other = user("e2e-letter-other");
  await Promise.all([profile(me), profile(friend), profile(other)]);
  await contacts(me, [friend]);
  const target = await note(friend, "返事を待っています", 300);
  await publish(friend, { kind: 1, created_at: now() - 120, content: "あなたへの手紙の本文", tags: [["p", me.pk], ["noroshi-letter", "1"]] });
  await publish(friend, { kind: 1, created_at: now() - 90, content: "ほかの人への手紙の本文", tags: [["p", other.pk], ["noroshi-letter", "1"]] });
  // 宛先のない「手紙」は、ふつうの投稿として出す
  await publish(friend, { kind: 1, created_at: now() - 60, content: "宛先のない手紙の本文", tags: [["noroshi-letter", "1"]] });
  const page = await open(me);
  await until(() => visible(page, "宛先のない手紙の本文"), "宛先のない手紙が、ふつうの投稿として出ない", 15_000);
  const envelopes = page.getByTestId("letter-envelope").filter({ visible: true });
  await until(async () => (await envelopes.count()) === 2, "手紙が封筒で出ない", 15_000);
  if ((await visible(page, "あなたへの手紙の本文")) || (await visible(page, "ほかの人への手紙の本文"))) throw new Error("開ける前に、手紙の本文が見えている");
  await until(() => visible(page, "あなた さんへ"), "自分あての封筒に「あなた さんへ」が出ない");
  await until(() => visible(page, `${other.name} さんへ`), "封筒に宛先の名前が出ない", 15_000);

  // ほかの人あての手紙を開ける：本文が出る。紙吹雪は出ない
  await page.evaluate(() => (window.__noroshiFx = []));
  await page.getByRole("button", { name: new RegExp(`^${other.name} さんへの手紙を開ける`) }).click();
  await until(() => visible(page, "ほかの人への手紙の本文"), "封筒を押しても、本文が出ない");
  await sleep(600);
  if ((await page.evaluate(() => window.__noroshiFx.length)) > 0) throw new Error("ほかの人あての手紙で、紙吹雪を出した");
  // 自分あての手紙を開ける：本文と、紙吹雪
  await page.getByRole("button", { name: /^あなた さんへの手紙を開ける/ }).click();
  await until(() => visible(page, "あなたへの手紙の本文"), "自分あての封筒を押しても、本文が出ない");
  await until(async () => (await page.evaluate(() => window.__noroshiFx.join())) === "confetti", "自分あての手紙を開けても、紙吹雪が出ない", 10_000);
  if ((await envelopes.count()) !== 0) throw new Error("開けたのに、封筒が残っている");

  // 宛先のない手紙は送れない（わけを出す）
  const before = (await query({ kinds: [1], authors: [me.pk] })).length;
  await post1Compose(page, "宛先を入れていない手紙");
  await post1Chip(page, "手紙にする");
  await until(() => visible(page, /手紙は公開の投稿です/), "手紙の札に、公開の投稿であることを書いていない");
  if ((await page.getByTestId("letter-needs-recipient").filter({ visible: true }).count()) !== 1) throw new Error("宛先がないことを、札に出していない");
  await post1Send(page);
  await until(() => visible(page, /手紙には宛先が要ります/), "宛先のない手紙を、わけを出さずに止めた（または送った）");
  await sleep(800);
  if ((await query({ kinds: [1], authors: [me.pk] })).length !== before) throw new Error("宛先のない手紙を送った");

  // 返信で手紙にする：印のタグと、宛先（p タグ）が付く。本文はそのまま
  await page.goto(`${BASE}/compose?reply=${target.id}`);
  await page.getByLabel("返信の本文").fill("お返事の手紙です");
  await openComposeMore(page);
  await until(async () => (await page.getByRole("button", { name: "手紙にする", exact: true }).filter({ visible: true }).count()) > 0, "返信の画面に、手紙の札が出ない", 15_000);
  await post1Chip(page, "手紙にする");
  await until(() => visible(page, "手紙で上げます"), "札をオンにしても、説明が出ない");
  if ((await page.getByTestId("letter-needs-recipient").filter({ visible: true }).count()) !== 0) throw new Error("返信なのに、宛先がないと出た");
  await page.getByText("返信する", { exact: true }).filter({ visible: true }).last().click();
  const sent = await post1Sent(me, "お返事の手紙です", "返信の手紙がリレーに届かない");
  if (!sent.tags.some((t) => t[0] === "noroshi-letter" && t[1] === "1")) throw new Error(`手紙の印のタグがない：${JSON.stringify(sent.tags)}`);
  if (!sent.tags.some((t) => t[0] === "p" && t[1] === friend.pk)) throw new Error("手紙に、宛先の p タグがない");
  if (sent.tags.some((t) => t[0] === "content-warning")) throw new Error("手紙に、閲覧注意が付いた");

  // オフにすると、ふつうの投稿に見える。投稿画面の札も出ない
  await turnOnPlay(page, { letter: false });
  await until(async () => (await visible(page, "あなたへの手紙の本文")) && (await visible(page, "ほかの人への手紙の本文")), "オフのとき、手紙がふつうの投稿として出ない", 15_000);
  if ((await envelopes.count()) !== 0) throw new Error("オフなのに、封筒が出た");
  await post1Compose(page, "オフのとき");
  await openComposeMore(page);
  if ((await page.getByRole("button", { name: "手紙にする", exact: true }).filter({ visible: true }).count()) !== 0) throw new Error("オフなのに、投稿画面に手紙の札がある");
  return page;
});

test("サイコロ投稿・おみくじ投稿（初期オフ）：札を選んで上げると印のタグが付き、結果は投稿の id から決まって本文の下に出る。オフではふつうの投稿", async () => {
  const me = user("e2e-fortune-me");
  const friend = user("e2e-fortune-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  // 知らない値のサイコロには、札を出さない
  await publish(friend, { kind: 1, created_at: now() - 60, content: "七面のサイコロ", tags: [["noroshi-dice", "d7"]] });
  const page = await open(me);
  await until(() => visible(page, "七面のサイコロ"), "投稿が出ない", 15_000);
  // 初期オフ：投稿画面に札がない
  await post1Compose(page, "まだオフ");
  await sleep(300);
  for (const label of ["サイコロを振る", "おみくじを引く"])
    if ((await page.getByRole("button", { name: label, exact: true }).filter({ visible: true }).count()) !== 0) throw new Error(`オフなのに、投稿画面に「${label}」がある`);

  await turnOnPlay(page, { dice: true, omikuji: true });
  await until(() => visible(page, "七面のサイコロ"), "投稿が出ない", 15_000);
  // サイコロ：d20 を選んで上げる
  await post1Compose(page, "サイコロを振ります");
  await post1Chip(page, "サイコロを振る");
  await page.getByRole("radio", { name: "サイコロ：d20" }).click();
  await until(async () => (await page.getByRole("radio", { name: "サイコロ：d20" }).getAttribute("aria-checked")) === "true", "d20 を選べない");
  await post1Send(page);
  const dice = await post1Sent(me, "サイコロを振ります", "サイコロ投稿がリレーに届かない（本文が変わった？）");
  if (!dice.tags.some((t) => t[0] === "noroshi-dice" && t[1] === "d20")) throw new Error(`サイコロのタグがない：${JSON.stringify(dice.tags)}`);
  if (dice.tags.some((t) => t[0] === "noroshi-omikuji")) throw new Error("選んでいないおみくじのタグが付いた");
  const roll = post1Roll(dice.id, 20);
  await until(async () => (await page.getByLabel(`サイコロ（d20）の目は ${roll}`, { exact: true }).filter({ visible: true }).count()) === 1, `サイコロの目が、id から決めた ${roll} になっていない`, 15_000);
  if ((await page.getByTestId("dice-badge").filter({ visible: true }).count()) !== 1) throw new Error("知らない値（d7）のサイコロに、札を出した");

  // おみくじ：運勢とひとことは id から
  await post1Compose(page, "おみくじを引きます");
  await post1Chip(page, "おみくじを引く");
  await post1Send(page);
  const omikuji = await post1Sent(me, "おみくじを引きます", "おみくじ投稿がリレーに届かない");
  if (!omikuji.tags.some((t) => t[0] === "noroshi-omikuji" && t[1] === "1")) throw new Error(`おみくじのタグがない：${JSON.stringify(omikuji.tags)}`);
  const pick = post1Roll(omikuji.id, 100, 2);
  const ranks = [["大吉", 16], ["中吉", 36], ["小吉", 56], ["吉", 78], ["末吉", 90], ["凶", 98], ["大凶", 100]];
  const rank = ranks.find(([, upTo]) => pick <= upTo)[0];
  await until(async () => (await page.getByLabel(new RegExp(`^おみくじは ${rank}。.+`)).filter({ visible: true }).count()) === 1, `おみくじの運勢が、id から決めた「${rank}」になっていない`, 15_000);

  // 開き直しても同じ結果。オフにすると、札は出ない（本文は、ふつうの投稿として出る）
  await turnOnPlay(page, {});
  await until(async () => (await visible(page, "サイコロを振ります")) && (await visible(page, "おみくじを引きます")), "オフのとき、ふつうの投稿として出ない", 15_000);
  if ((await page.getByTestId("dice-badge").count()) + (await page.getByTestId("omikuji-badge").count()) !== 0) throw new Error("オフなのに、結果の札が出た");
  await turnOnPlay(page, { dice: true, omikuji: true });
  await until(async () => (await page.getByLabel(`サイコロ（d20）の目は ${roll}`, { exact: true }).filter({ visible: true }).count()) === 1, "開き直したら、サイコロの目が変わった", 15_000);
  await until(async () => (await page.getByLabel(new RegExp(`^おみくじは ${rank}。`)).filter({ visible: true }).count()) === 1, "開き直したら、おみくじの運勢が変わった", 15_000);
  return page;
});

test("効果音付き投稿（初期オフ）：音を選んで上げると名前のタグが付き、札を押すと鳴る。投稿を開くと 1 回だけ自動で鳴る。知らない名前・オフでは札を出さない", async () => {
  const me = user("e2e-sound-me");
  const friend = user("e2e-sound-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  // 付けられない音（通知の音）・知らない名前には、札を出さない
  await publish(friend, { kind: 1, created_at: now() - 60, content: "通知の音を付けた投稿", tags: [["noroshi-sound", "alert"]] });
  const page = await open(me, { play: { soundPost: true } });
  await until(() => visible(page, "通知の音を付けた投稿"), "投稿が出ない", 15_000);
  await page.evaluate(() => (window.__noroshiSound = []));
  await post1Compose(page, "音の出る投稿です");
  await post1Chip(page, "効果音を付ける");
  // 選んだ音を、その場で聞かせる
  await page.getByRole("radio", { name: "効果音：たき火" }).click();
  await until(async () => (await page.evaluate(() => window.__noroshiSound.join())) === "crackle", "音を選んでも、ためしに鳴らさない");
  await post1Send(page);
  const sent = await post1Sent(me, "音の出る投稿です", "効果音付き投稿がリレーに届かない（本文が変わった？）");
  if (!sent.tags.some((t) => t[0] === "noroshi-sound" && t[1] === "crackle")) throw new Error(`効果音のタグがない：${JSON.stringify(sent.tags)}`);

  // 一覧では、押すまで鳴らさない。札を押すと鳴る（投稿は開かない）
  const badge = page.getByTestId("sound-badge").filter({ visible: true });
  await until(async () => (await badge.count()) === 1, "効果音の札が出ない（または、知らない名前の投稿にも出た）", 15_000);
  // 上げたときの「送った」の音が鳴り終わるのを待ってから、記録を空にする
  await sleep(1200);
  await page.evaluate(() => (window.__noroshiSound = []));
  await sleep(800);
  if ((await page.evaluate(() => window.__noroshiSound.length)) > 0) throw new Error("一覧で、押していないのに鳴らした");
  await badge.first().click();
  await until(async () => (await page.evaluate(() => window.__noroshiSound.join())) === "crackle", "札を押しても鳴らない");
  if (page.url().includes("/thread/")) throw new Error("札を押したら、投稿が開いた");

  // 投稿を開く（スレッドの主役）と、1 回だけ自動で鳴る
  await page.evaluate(() => (window.__noroshiSound = []));
  await page.getByText("音の出る投稿です").filter({ visible: true }).first().click();
  await until(() => page.url().includes("/thread/"), "投稿が開かない", 10_000);
  await until(async () => (await page.evaluate(() => window.__noroshiSound.join())) === "crackle", "投稿を開いても、自動で鳴らない", 10_000);
  await sleep(1500);
  if ((await page.evaluate(() => window.__noroshiSound.join())) !== "crackle") throw new Error("開いた投稿で、2 回以上鳴らした");

  // オフにすると、札は出ない（開いても鳴らない）
  await turnOnPlay(page, {});
  await until(() => visible(page, "音の出る投稿です"), "オフのとき、ふつうの投稿として出ない", 15_000);
  if ((await page.getByTestId("sound-badge").count()) !== 0) throw new Error("オフなのに、効果音の札が出た");
  await page.evaluate(() => (window.__noroshiSound = []));
  await page.getByText("音の出る投稿です").filter({ visible: true }).first().click();
  await until(() => page.url().includes("/thread/"), "投稿が開かない", 10_000);
  await sleep(1200);
  if ((await page.evaluate(() => window.__noroshiSound.length)) > 0) throw new Error("オフなのに、開いたら鳴った");
  return page;
});

test("絵文字だけ投稿（初期オフ）：札をオンにすると絵文字のほかは打てず、前に打った文は「絵文字のほかを消す」で消せる。上がるのはふつうの投稿", async () => {
  const me = user("e2e-emojionly-me");
  await profile(me);
  const page = await open(me);
  await post1Compose(page, "まだオフ");
  await sleep(300);
  await openComposeMore(page);
  if ((await page.getByRole("button", { name: "絵文字だけにする", exact: true }).filter({ visible: true }).count()) !== 0) throw new Error("オフなのに、投稿画面に「絵文字だけ」の札がある");

  await turnOnPlay(page, { emojiOnly: true });
  const input = page.getByLabel("投稿の本文");
  // 前に打ってあった文は、札をオンにしても勝手に消さない。そのままでは送れない
  await post1Compose(page, "こんにちは🔥");
  await post1Chip(page, "絵文字だけにする");
  await until(() => visible(page, "絵文字だけで上げます"), "札をオンにしても、説明が出ない");
  if ((await input.inputValue()) !== "こんにちは🔥") throw new Error("札をオンにしただけで、打ってあった文を消した");
  await post1Send(page);
  await until(() => visible(page, /絵文字だけにしてください/), "絵文字でない文が残っているのに、わけを出さずに止めた（または送った）");
  await page.getByRole("button", { name: "絵文字のほかを消す" }).filter({ visible: true }).first().click();
  await until(async () => (await input.inputValue()) === "🔥", "「絵文字のほかを消す」で、絵文字だけにならない");
  // 打っても、絵文字のほかは入らない（つないだ絵文字・国旗・カスタム絵文字は入る）
  await input.fill("abc🔥かな🎉 123 👨‍👩‍👧🇯🇵 :noroshi_iine: !");
  await until(async () => (await input.inputValue()) === "🔥🎉  👨‍👩‍👧🇯🇵 :noroshi_iine: ", `絵文字のほかが入った：${await input.inputValue()}`);
  await input.fill("🍣🍵\n🍡");
  await post1Send(page);
  const sent = await post1Sent(me, "🍣🍵\n🍡", "絵文字だけの投稿がリレーに届かない");
  if (sent.tags.some((t) => String(t[0]).startsWith("noroshi-"))) throw new Error(`絵文字だけ投稿に、独自のタグが付いた：${JSON.stringify(sent.tags)}`);
  if ((await query({ kinds: [1], authors: [me.pk] })).length !== 1) throw new Error("絵文字でない文の投稿も上がった");
  // 札を外すと、ふつうに打てる
  await post1Compose(page, "");
  await input.fill("ふつうの文も打てる");
  if ((await input.inputValue()) !== "ふつうの文も打てる") throw new Error("札をオンにしていないのに、文字が打てない");
  return page;
});

test("21 文字チャレンジ（初期オフ）：ちょうど 21 文字のときだけ送れ、リレーに届いたら達成を数えて紙吹雪。本当に 21 文字の投稿にだけ「21」の札が出る", async () => {
  const me = user("e2e-c21-me");
  const friend = user("e2e-c21-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  const exact = "のろしを上げて、遠くの丘の仲間へ知らせよう";
  if ([...exact].length !== 21) throw new Error("確認の文が 21 文字でない");
  // 印だけ付けた、21 文字でない投稿には、札を出さない。添付の URL は数えない
  await publish(friend, { kind: 1, created_at: now() - 90, content: "印だけ付けた、短い投稿", tags: [["noroshi-challenge21", "1"]] });
  const theirs = "友だちも二十一文字ちょうどで書いてみたよ！";
  if ([...theirs].length !== 21) throw new Error("確認の文（友だち）が 21 文字でない");
  await publish(friend, { kind: 1, created_at: now() - 60, content: `${theirs}\nhttps://example.com/a`, tags: [["noroshi-challenge21", "1"]] });
  const page = await open(me, { play: { challenge21: true } });
  await until(() => visible(page, "印だけ付けた、短い投稿"), "投稿が出ない", 15_000);
  await until(async () => (await page.getByTestId("challenge21-badge").filter({ visible: true }).count()) === 1, "21 文字の投稿にだけ札が出る、になっていない", 15_000);

  await page.evaluate(() => (window.__noroshiFx = []));
  await post1Compose(page, exact.slice(0, 20));
  await post1Chip(page, "21 文字チャレンジに挑む");
  const count = page.getByTestId("challenge21-count").filter({ visible: true });
  await until(async () => ((await count.textContent()) ?? "").replace(/\s/g, "") === "20/21", "文字数が出ない");
  if (!(await visible(page, "あと 1 文字"))) throw new Error("残りの文字数が出ない");
  // 20 文字では送れない（わけを出す）
  await post1Send(page);
  await until(() => visible(page, "21 文字ちょうどのときだけ送れます（いま 20 文字）"), "20 文字なのに、わけを出さずに止めた（または送った）");
  // 空白・改行・@ の言葉は数えない。22 文字は多い
  const input = page.getByLabel("投稿の本文");
  await input.fill(`${exact}！`);
  await until(() => visible(page, "1 文字多い"), "22 文字で「多い」と出ない");
  await input.fill(`のろしを上げて、\n遠くの丘の 仲間へ 知らせよう`);
  await until(() => visible(page, "ちょうど 21 文字！"), "空白・改行を数えている");
  await input.fill(exact);
  await sleep(600);
  if ((await query({ kinds: [1], authors: [me.pk] })).length !== 0) throw new Error("21 文字でない投稿を送った");
  if ((await page.evaluate(() => window.__noroshiFx.length)) > 0) throw new Error("送る前に、紙吹雪を出した");
  await post1Send(page);
  const sent = await post1Sent(me, exact, "21 文字の投稿がリレーに届かない（本文が変わった？）");
  if (!sent.tags.some((t) => t[0] === "noroshi-challenge21" && t[1] === "1")) throw new Error(`21 文字チャレンジのタグがない：${JSON.stringify(sent.tags)}`);
  // リレーが受け取ったあとに、達成を数えて紙吹雪
  await until(async () => (await page.evaluate(() => window.__noroshiFx.join())) === "confetti", "達成しても、紙吹雪が出ない", 15_000);
  await until(() => visible(page, "21 文字チャレンジ達成！（1 回目）"), "達成の知らせが出ない");
  const stored = await page.evaluate((pk) => localStorage.getItem(`noroshi.play.c21.${pk}`), me.pk);
  if (stored !== "1") throw new Error(`達成の数を端末に覚えていない：${stored}`);
  await until(async () => (await page.getByTestId("challenge21-badge").filter({ visible: true }).count()) === 2, "上げた 21 文字の投稿に、札が出ない", 15_000);
  // 次に開くと、これまでの数が出る
  await post1Compose(page, "");
  await post1Chip(page, "21 文字チャレンジに挑む");
  await until(() => visible(page, "これまでに 1 回"), "これまでの達成の数が出ない");

  // オフにすると、札は出ない（ふつうの投稿として出る）
  await turnOnPlay(page, {});
  await until(() => visible(page, exact), "オフのとき、ふつうの投稿として出ない", 15_000);
  if ((await page.getByTestId("challenge21-badge").count()) !== 0) throw new Error("オフなのに、「21」の札が出た");
  // ログアウトすると、達成の数を端末から消す
  await goInApp(page, "/settings?section=account");
  await page.getByRole("button", { name: /ログアウト/ }).filter({ visible: true }).first().click();
  await until(async () => (await page.evaluate((pk) => localStorage.getItem(`noroshi.play.c21.${pk}`), me.pk)) === null, "ログアウトしても、達成の数が端末に残っている", 15_000);
  return page;
});
