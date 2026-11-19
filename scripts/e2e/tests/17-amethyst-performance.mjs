// Amethyst・重さ（見えている行だけ聞く・まとめて取り寄せる・さかのぼりの抜け・裏で止める・プロフィールの聞き直し・先読み）
import { finalizeEvent, nip19 } from "nostr-tools";
import WebSocket from "ws";
import { BASE, PORT_OFFSET, RELAY, contacts, dmRelays, goInApp, log, note, now, open, profile, publish, sendRaw, sleep, startRelay, test, until, user, visible } from "../harness.mjs";

/** ページが送った・受け取った WebSocket のメッセージ（読み込み直す前に呼ぶ。読めないものは捨てる） */
function wsLog(page) {
  const out = { sent: [], received: [] };
  const parse = (f) => {
    try {
      return JSON.parse(typeof f.payload === "string" ? f.payload : f.payload.toString());
    } catch {
      return null;
    }
  };
  page.on("websocket", (ws) => {
    ws.on("framesent", (f) => {
      const m = parse(f);
      if (m) out.sent.push(m);
    });
    ws.on("framereceived", (f) => {
      const m = parse(f);
      if (m) out.received.push(m);
    });
  });
  return out;
}
/** 送った REQ の条件（1 つの REQ に条件がいくつもあれば、それぞれ） */
const sentFilters = (f) => f.sent.filter((m) => m[0] === "REQ").map((m) => ({ id: m[1], filters: m.slice(2) }));

test("Amethyst・重さ：反応の数は、見えている行と少し下の行の分だけを聞き、下へ読むとその分を聞く（メモリを減らしても一覧は壊れない）", async () => {
  const me = user("e2e-perf-stats-me");
  const author = user("e2e-perf-stats-author");
  await profile(author);
  await contacts(me, [author]);
  const notes = [];
  for (let i = 0; i < 40; i++) notes.push(await note(author, `見える数の確認 ${i} 番`, 60 + i * 60));
  const page = await open(me);
  // 開き直して、はじめから REQ を見る（ログインは残っている）
  const frames = wsLog(page);
  await page.goto(BASE);
  await until(() => visible(page, "見える数の確認 0 番"), "ホームに投稿が出ない", 15_000);
  await sleep(2500);
  const asked = () => new Set(sentFilters(frames).flatMap((r) => r.filters.filter((f) => f["#e"] && f.kinds?.includes(7)).flatMap((f) => f["#e"])));
  if (!asked().has(notes[0].id)) throw new Error("見えている投稿の反応の数を聞いていない");
  const far = notes.slice(20).filter((n) => asked().has(n.id)).length;
  // 直す前は、読み込んだ 40 件を全部聞いていた
  if (far > 0) throw new Error(`見えていない下の投稿 ${far} 件の反応の数まで聞いた`);
  // 下へ読み進めると、その分を聞く
  for (let i = 0; i < 40 && !(await visible(page, "見える数の確認 30 番")); i++) {
    await page.mouse.move(195, 600);
    await page.mouse.wheel(0, 700);
    await sleep(250);
  }
  await until(() => asked().has(notes[30].id), "下へ読んだ投稿の反応の数を聞かない", 8000);
  // メモリが足りないときに覚えているもの（解析した本文・画像の大きさ・取り寄せた投稿）を減らしても、一覧はそのまま読める
  await page.evaluate(() => window.__noroshiTrimMemory?.("hard"));
  await page.mouse.wheel(0, -20_000);
  await until(() => visible(page, "見える数の確認 0 番"), "メモリを減らしたあと、先頭に戻っても投稿が出ない", 8000);
  return page;
});

test("Amethyst・重さ：引用された投稿は、1 件ずつではなく、まとめて 1 つの問い合わせで取り寄せる", async () => {
  const me = user("e2e-perf-quote-me");
  const author = user("e2e-perf-quote-author");
  const stranger = user("e2e-perf-quote-stranger");
  await Promise.all([profile(author), profile(stranger)]);
  await contacts(me, [author]);
  // 引用されるのは、フォローしていない人の投稿（ホームには入っていないので、取り寄せる）
  const targets = [];
  for (let i = 0; i < 6; i++) targets.push(await note(stranger, `引用されたのろし ${i} 番`, 7200 + i));
  for (let i = 0; i < 6; i++) await note(author, `引用します ${i} nostr:${nip19.noteEncode(targets[i].id)}`, 60 + i * 30);
  const page = await open(me);
  const frames = wsLog(page);
  await page.goto(BASE);
  await until(async () => {
    for (let i = 0; i < 3; i++) if (!(await visible(page, `引用されたのろし ${i} 番`))) return false;
    return true;
  }, "引用された投稿が出ない", 15_000);
  const wanted = new Set(targets.map((t) => t.id));
  const reqs = sentFilters(frames).filter((r) => r.filters.some((f) => f.ids?.some((id) => wanted.has(id))));
  if (process.env.E2E_TRACE) log(`      引用を取り寄せた REQ：${reqs.length}`);
  // 直す前は、引用 1 つにつき 1 つの REQ を送っていた
  if (reqs.length > 2) throw new Error(`引用された投稿を ${reqs.length} 回に分けて取り寄せた`);
  if (!reqs.some((r) => r.filters.some((f) => (f.ids ?? []).filter((id) => wanted.has(id)).length >= 3))) throw new Error("いくつもの引用を 1 つの条件にまとめていない");
  return page;
});

test("Amethyst・重さ：さかのぼって読むとき、新着の多いリレーと少ないリレーが混ざっていても、間の投稿を飛ばさない", async () => {
  // 2 つ目のテスト用リレー（新着の少ないリレー）。この確認のあいだだけ立てる
  const port2 = 7795 + PORT_OFFSET;
  const relay2 = `ws://localhost:${port2}`;
  const proc = await startRelay(port2);
  const ws2 = new WebSocket(relay2);
  await new Promise((r) => ws2.on("open", r));
  const send2 = (event) =>
    new Promise((resolve) => {
      const on = (d) => {
        const m = JSON.parse(String(d));
        if (m[0] === "OK" && m[1] === event.id) {
          ws2.off("message", on);
          resolve();
        }
      };
      ws2.on("message", on);
      ws2.send(JSON.stringify(["EVENT", event]));
    });
  try {
    const me = user("e2e-perf-gap-me");
    const owner = user("e2e-perf-gap-owner");
    await profile(owner);
    // 2 つ目のリレーを、はじめからつないでおく（自分の DM 用リレーにする）
    await dmRelays(me, [relay2]);
    await publish(owner, { kind: 34550, content: "", tags: [["d", "gap"], ["name", "すきまの丘"], ["description", "x"], ["p", owner.pk, "", "moderator"], ["relay", RELAY], ["relay", relay2]] });
    const coord = `34550:${owner.pk}:gap`;
    const post = (content, ago) =>
      finalizeEvent({ kind: 1111, created_at: now() - ago, content, tags: [["A", coord, ""], ["a", coord, ""], ["K", "34550"], ["k", "34550"], ["P", owner.pk], ["p", owner.pk]] }, owner.sk);
    // 新着の多いリレー：1 分おきに 70 件（1 回に返す 50 件では 50 分前までしか届かない）。少ないリレー：3 日前の 5 件
    for (let i = 0; i < 70; i++) await sendRaw(post(`にぎやかなリレー ${i} 番`, 60 + i * 60));
    for (let i = 0; i < 5; i++) await send2(post(`しずかなリレー ${i} 番`, 3 * 86400 + i * 3600));
    const page = await open(me);
    await sleep(2500);
    await goInApp(page, `/community/${nip19.naddrEncode({ kind: 34550, pubkey: owner.pk, identifier: "gap" })}`);
    await until(() => visible(page, "にぎやかなリレー 0 番"), "コミュニティの投稿が出ない", 15_000);
    // 下まで読み進めながら、出てきた投稿を数える（一覧は画面のまわりの行しか描かない）
    const seen = new Set();
    const collect = async () => {
      const text = await page.evaluate(() => document.body.innerText);
      for (const m of text.matchAll(/(にぎやかなリレー|しずかなリレー) (\d+) 番/g)) seen.add(`${m[1]} ${m[2]}`);
    };
    // 終わりの印が出てからも、いちばん下まで読み進めて数える（カードの背が高いと、印が先に描かれ、下の行はまだ描かれていない）
    let tail = 0;
    for (let i = 0; i < 120 && tail < 5; i++) {
      await collect();
      if (await visible(page, "これより前の投稿はありません")) tail += 1;
      await page.mouse.move(195, 600);
      await page.mouse.wheel(0, 900);
      await sleep(350);
    }
    await collect();
    const missingBusy = Array.from({ length: 70 }, (_, i) => i).filter((i) => !seen.has(`にぎやかなリレー ${i}`));
    const missingQuiet = Array.from({ length: 5 }, (_, i) => i).filter((i) => !seen.has(`しずかなリレー ${i}`));
    // 直す前は、少ないリレーの 3 日前を下限にして、にぎやかなリレーの 50〜69 番を取りに行かなかった
    if (missingBusy.length > 0) throw new Error(`にぎやかなリレーの投稿が抜けた（${missingBusy.slice(0, 8).join("・")} 番など ${missingBusy.length} 件）`);
    if (missingQuiet.length > 0) throw new Error(`しずかなリレーの投稿が出ない（${missingQuiet.join("・")} 番）`);
    return page;
  } finally {
    ws2.close();
    proc.kill();
  }
});

test("Amethyst・重さ：裏に回って 30 秒たつとタイムラインの購読を止め、戻ると離れていたあいだの投稿が出る", async () => {
  const me = user("e2e-perf-bg-me");
  const friend = user("e2e-perf-bg-friend");
  await profile(friend);
  await contacts(me, [friend]);
  await note(friend, "裏に回る前ののろし", 120);
  const page = await open(me, { clock: true });
  const frames = wsLog(page);
  await page.goto(BASE);
  await until(() => visible(page, "裏に回る前ののろし"), "ホームに投稿が出ない", 15_000);
  await sleep(1500);
  // ホームのタイムラインの購読（フォローの人の投稿、さかのぼる読み込みでないもの）
  const feedSubs = sentFilters(frames)
    .filter((r) => r.filters.some((f) => f.authors?.includes(friend.pk) && f.kinds?.includes(1) && f.kinds?.includes(6) && f.until === undefined))
    .map((r) => r.id);
  if (feedSubs.length === 0) throw new Error("ホームのタイムラインの購読が見つからない");
  const setVisible = (shown) =>
    page.evaluate((v) => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (v ? "visible" : "hidden") });
      Object.defineProperty(document, "hidden", { configurable: true, get: () => !v });
      document.dispatchEvent(new Event("visibilitychange"));
    }, shown);
  await setVisible(false);
  await page.clock.runFor(31_000);
  const closed = () => feedSubs.every((id) => frames.sent.some((m) => m[0] === "CLOSE" && m[1] === id));
  // 直す前は、隠れているあいだもずっと購読し続けていた
  await until(closed, "裏に回って 30 秒たっても、タイムラインの購読を閉じない", 6000);
  const hidden = await note(friend, "裏にいるあいだののろし");
  await sleep(1500);
  if (frames.received.some((m) => m[0] === "EVENT" && feedSubs.includes(m[1]) && m[2]?.id === hidden.id)) throw new Error("止めたはずのタイムラインの購読に新着が届いた");
  await setVisible(true);
  await until(() => visible(page, "裏にいるあいだののろし"), "戻っても、離れていたあいだの投稿が出ない", 15_000);
  return page;
});

test("Amethyst・重さ：はじめに読み込めなかったプロフィールも、間をあけて聞き直し、あとで名前になる", async () => {
  const me = user("e2e-perf-prof-me");
  const late = user("e2e-perf-prof-late");
  await contacts(me, [late]);
  await note(late, "名前はあとから付けます", 120);
  const page = await open(me);
  await until(() => visible(page, "名前はあとから付けます"), "ホームに投稿が出ない", 15_000);
  // はじめの問い合わせ（プロフィールなし）が終わってから、プロフィールを出す
  await sleep(3000);
  await publish(late, { kind: 0, content: JSON.stringify({ name: "あとから来た名前" }) });
  // 直す前は 1 回きりで、開き直すまで名前にならなかった
  await until(() => visible(page, "あとから来た名前"), "あとから出したプロフィールを聞き直さない（名前にならない）", 40_000);
  return page;
});

test("Amethyst・重さ：次に出てくる行の画像を、その行が出る前に読んでおく", async () => {
  const me = user("e2e-perf-img-me");
  const author = user("e2e-perf-img-author");
  await profile(author);
  await contacts(me, [author]);
  // 大きさのタグ（imeta）のない画像の投稿を 30 件（行ごとに別の URL）
  for (let i = 0; i < 30; i++) await note(author, `写真ののろし ${i} 番\n${BASE}/e2e/noroshi-art.png?row=${i}`, 60 + i * 60);
  const page = await open(me);
  const requested = new Set();
  page.on("request", (r) => {
    const m = r.url().match(/noroshi-art\.png\?row=(\d+)/);
    if (m) requested.add(Number(m[1]));
  });
  // 一度でも画面に置いた行（一覧は、はじめに多めに描いてから減らすことがある）
  await page.context().addInitScript(() => {
    window.__drawnRows = new Set();
    const scan = () => {
      for (const m of (document.body?.textContent ?? "").matchAll(/写真ののろし (\d+) 番/g)) window.__drawnRows.add(Number(m[1]));
    };
    new MutationObserver(scan).observe(document, { childList: true, subtree: true, characterData: true });
  });
  await page.goto(BASE);
  await until(() => visible(page, "写真ののろし 0 番"), "ホームに投稿が出ない", 15_000);
  await sleep(2000);
  // 少し読み進める（開いた直後は、一覧が多めに描くので）
  for (let i = 0; i < 4; i++) {
    await page.mouse.move(195, 600);
    await page.mouse.wheel(0, 500);
    await sleep(500);
  }
  await sleep(2000);
  const lastDrawn = await page.evaluate(() => Math.max(...window.__drawnRows));
  // 描いていない行の画像も、先に読んでいる（直す前は、行が出てから読んでいた）
  // （いちばん古い行の画像は、Kemuri の列が先に読む。それは数えない）
  const ahead = [...requested].filter((i) => i > lastDrawn && i < 20);
  if (process.env.E2E_TRACE) log(`      描いた行：${lastDrawn} 番まで、読んだ画像：${[...requested].sort((a, b) => a - b).join("・")}`);
  if (ahead.length === 0) throw new Error(`まだ出ていない行の画像を先に読まない（描いた行は ${lastDrawn} 番まで、読んだ画像は ${[...requested].sort((a, b) => a - b).join("・")}）`);
  return page;
});
