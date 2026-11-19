// リレー通信の効率（同じ理由でつないだリレーを数える・投稿の送り先・DM の購読・フィードのリレー）
import { finalizeEvent, nip19 } from "nostr-tools";
import path from "node:path";
import { bytesToHex } from "@noble/hashes/utils.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { AUTH_RELAY, BASE, DEAD_RELAY, EXTRA_RELAY, RELAY, configRelay, contacts, dmRelays, goInApp, log, note, now, open, portOf, profile, publish, query, queryAt, sendAt, sleep, startRelay, statsAt, test, until, user, visible } from "../harness.mjs";

/** 裏に回した・戻したことにする（react-native-web の AppState は visibilitychange を見る） */
const setPageVisibility = (page, v) =>
  page.evaluate((state) => {
    window.__vis = state;
    if (!window.__visPatched) {
      window.__visPatched = true;
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => window.__vis });
      Object.defineProperty(document, "hidden", { configurable: true, get: () => window.__vis === "hidden" });
    }
    document.dispatchEvent(new Event("visibilitychange"));
  }, v);

test("リレー通信：部屋（NIP-29）の話題を開いて戻っても、部屋のリレーを切らず、部屋の新しい発言が届く", async () => {
  // 同じ理由（nip29）でリレーをつないだ画面が重なっていても、先に閉じた画面（話題）が、まだ開いている部屋の画面のリレーを切っていた
  const url = EXTRA_RELAY(9);
  const extra = await startRelay(portOf(url));
  try {
    const me = user("e2e-nest-room-me");
    const host = user("e2e-nest-room-host");
    const friend = user("e2e-nest-room-friend");
    await profile(friend);
    const at = (u, t) => sendAt(url, finalizeEvent({ created_at: now(), content: "", tags: [], ...t }, u.sk));
    await at(host, { kind: 39000, tags: [["d", "nestroom"], ["name", "重ねる部屋"], ["public"], ["open"]] });
    await at(host, { kind: 39002, tags: [["d", "nestroom"], ["p", friend.pk], ["p", me.pk]] });
    await at(friend, { kind: 9, created_at: now() - 120, content: "はじめの発言", tags: [["h", "nestroom"]] });
    await at(friend, { kind: 11, created_at: now() - 60, content: "重ねる話題の本文", tags: [["h", "nestroom"], ["title", "重ねる話題"]] });
    const page = await open(me);
    await goInApp(page, `/group/nestroom?relay=${encodeURIComponent(url)}`);
    await until(() => visible(page, "はじめの発言"), "部屋の発言が出ない", 15_000);
    await page.getByLabel("この部屋の話題（スレッド）を見る").filter({ visible: true }).first().click();
    await until(() => visible(page, "重ねる話題"), "部屋の話題が出ない", 15_000);
    await page.getByLabel(/^話題：重ねる話題/).filter({ visible: true }).first().click();
    await until(() => visible(page, "重ねる話題の本文"), "話題を開いても本文が出ない", 15_000);
    const before = (await statsAt(url)).browserConnections;
    // 話題 → 話題の一覧 → 部屋へ戻る
    await page.getByLabel("戻る").filter({ visible: true }).first().click();
    await sleep(1000);
    await page.getByLabel("戻る").filter({ visible: true }).first().click();
    await sleep(1500);
    await at(friend, { kind: 9, content: "戻ったあとの発言", tags: [["h", "nestroom"]] });
    await until(() => visible(page, "戻ったあとの発言"), "話題を開いて戻ったら、部屋の新しい発言が届かない（まだ開いている部屋のリレーを切った）", 15_000);
    const after = (await statsAt(url)).browserConnections;
    if (after !== before) throw new Error(`話題を開いて戻ったら、部屋のリレーにつなぎ直した（${after - before} 回）`);
    return page;
  } finally {
    extra.kill();
  }
});

test("リレー通信：いいねは、自分の DM 用リレーのように読むためにつないでいるだけのリレーには送らない", async () => {
  // NDK の送り先は、つながっている「使うと決めたリレー」全部（DM 用リレー・部屋・検索・フィードのリレー）を足していた
  const url = EXTRA_RELAY(10);
  const extra = await startRelay(portOf(url));
  try {
    const me = user("e2e-like-targets-me");
    const author = user("e2e-like-targets-author");
    await profile(author);
    const target = await note(author, "送り先を確かめる投稿", 60);
    await dmRelays(me, [url]);
    const page = await open(me);
    await until(async () => (await statsAt(url)).recent.some((r) => r.filters.some((f) => f.kinds?.includes(1059))), "DM 用リレーにつながらない（テストの準備）", 15_000);
    await goInApp(page, `/thread/${target.id}`);
    await until(() => visible(page, "送り先を確かめる投稿"), "投稿が出ない", 15_000);
    await page.getByLabel(/^リアクション \d+件。押すと絵文字/).filter({ visible: true }).first().click({ delay: 800 });
    await until(async () => (await query({ kinds: [7], authors: [me.pk], "#e": [target.id] })).length > 0, "いいねがふだんのリレーに届かない", 15_000);
    await sleep(2000);
    if ((await queryAt(url, { kinds: [7], authors: [me.pk] })).length > 0) throw new Error("いいねを、読むためにつないでいるだけの DM 用リレーにも送った");
    return page;
  } finally {
    extra.kill();
  }
});

test("リレー通信：コミュニティ（NIP-72）への投稿は、定義に書かれたリレー全部に送る（a タグの 1 つ目だけにしない）", async () => {
  const url = EXTRA_RELAY(13);
  const extra = await startRelay(portOf(url));
  try {
    const me = user("e2e-comm-relays-me");
    const owner = user("e2e-comm-relays-owner");
    await profile(owner);
    await publish(owner, { kind: 34550, content: "", tags: [["d", "hill"], ["name", "リレーの丘"], ["description", "x"], ["p", owner.pk, "", "moderator"], ["relay", RELAY], ["relay", url]] });
    const page = await open(me);
    await goInApp(page, `/community/${nip19.naddrEncode({ kind: 34550, pubkey: owner.pk, identifier: "hill" })}`);
    await until(() => visible(page, "リレーの丘"), "コミュニティが開けない", 15_000);
    await page.getByText("ここに投稿", { exact: true }).click();
    await page.locator("textarea").first().fill("丘のリレー全部へ");
    await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
    await until(async () => (await query({ kinds: [1111], authors: [me.pk] })).some((e) => e.content === "丘のリレー全部へ"), "コミュニティへの投稿が上がらない", 15_000);
    await until(
      async () => (await queryAt(url, { kinds: [1111], authors: [me.pk] })).some((e) => e.content === "丘のリレー全部へ"),
      "コミュニティの 2 つ目のリレーに投稿が届かない",
      15_000,
    );
    return page;
  } finally {
    extra.kill();
  }
});

test("リレー通信：自分の DM 用リレーには、封筒（kind 1059）を読む REQ を 1 つだけ送る（ふだんの購読と二重にしない）", async () => {
  const url = EXTRA_RELAY(11);
  const extra = await startRelay(portOf(url));
  try {
    const me = user("e2e-inbox-once-me");
    await dmRelays(me, [url]);
    const page = await open(me);
    const wraps = async () =>
      (await statsAt(url)).recent.filter((r) => r.filters.some((f) => f.kinds?.includes(1059) && f["#p"]?.includes(me.pk) && f.since === undefined));
    await until(async () => (await wraps()).length > 0, "DM 用リレーに封筒を聞きにいかない", 15_000);
    await sleep(5000);
    const got = await wraps();
    if (process.env.E2E_TRACE) log(`      DM 用リレーへの封筒の REQ：${JSON.stringify(got.map((r) => r.filters))}`);
    if (got.length !== 1) throw new Error(`自分の DM 用リレーに、封筒を読む REQ を ${got.length} 個送った`);
    // ふだんのリレーにも、封筒を聞いている（DM 用リレーを出していない人の DM・前の DM のため）
    const main = (await statsAt(RELAY)).recent.filter((r) => r.filters.some((f) => f.kinds?.includes(1059) && f["#p"]?.includes(me.pk)));
    if (main.length === 0) throw new Error("ふだんのリレーに封筒を聞きにいかない");
    return page;
  } finally {
    extra.kill();
  }
});

test("リレー通信：リレーを決めて読むフィードは、裏から戻って読み直しても、そのリレーを切ってつなぎ直さない", async () => {
  const url = EXTRA_RELAY(12);
  const extra = await startRelay(portOf(url));
  try {
    const me = user("e2e-feed-hold-me");
    const friend = user("e2e-feed-hold-friend");
    await profile(friend);
    await sendAt(url, finalizeEvent({ kind: 1, created_at: now() - 60, content: "決めたリレーの投稿", tags: [] }, friend.sk));
    const page = await open(me, { prefs: { globalRelay: url, homeFeeds: ["relay"] } });
    await page.getByText("リレー", { exact: true }).filter({ visible: true }).first().click();
    await until(() => visible(page, "決めたリレーの投稿"), "リレーのフィードに投稿が出ない", 15_000);
    await sleep(1500);
    const before = await statsAt(url);
    // 20 秒より長く裏にいてから戻ると、フィードを読み直す
    await setPageVisibility(page, "hidden");
    await sleep(21_000);
    await setPageVisibility(page, "visible");
    await until(
      async () => (await statsAt(url)).recent.some((r) => r.at > Date.now() - 8000 && r.filters.some((f) => f.kinds?.includes(1) && typeof f.since === "number")),
      "戻ってもフィードを読み直さない（テストの準備）",
      10_000,
    );
    await sleep(1500);
    const after = await statsAt(url);
    if (after.browserConnections !== before.browserConnections)
      throw new Error(`読み直すたびに、フィードのリレーを切ってつなぎ直した（${after.browserConnections - before.browserConnections} 回）`);
    return page;
  } finally {
    extra.kill();
  }
});

test("Kemuri：フォローを足しても、写真つき投稿の 24 時間ぶんをフォロー全員から読み直さず、足した人のぶんだけ読む（上限つき）", async () => {
  const me = user("e2e-kemuri-follow-me");
  const a = user("e2e-kemuri-follow-a");
  const c = user("e2e-kemuri-follow-c");
  await profile(a);
  await profile(c);
  await contacts(me, [a]);
  await note(c, "あとからフォローする人の投稿", 300);
  // 画面の中のリンクで行き来する（ページの URL を書き換えると、アプリごと作り直しになる）
  await note(a, `この人をフォローしよう nostr:${nip19.npubEncode(c.pk)}`, 200);
  const page = await open(me);
  // けむりの写真つき投稿の読み込み（kind 1 だけ・ちょうど 24 時間前から。プロフィールののろしの記録などは、もっと前から読む）
  const isPhotoRead = (f) => f.kinds?.length === 1 && f.kinds[0] === 1 && typeof f.since === "number" && Math.abs(f.since - (now() - 24 * 3600)) < 600 && Array.isArray(f.authors);
  const photoReqs = async (after) => (await statsAt(RELAY)).recent.filter((r) => r.at >= after && r.filters.some(isPhotoRead));
  const started = Date.now() - 60_000;
  await until(async () => (await photoReqs(started)).some((r) => r.filters.some((f) => isPhotoRead(f) && f.authors.includes(a.pk))), "けむりの写真つき投稿を読みにいかない（テストの準備）", 15_000);
  const unlimited = (await photoReqs(started)).filter((r) => r.filters.some((f) => isPhotoRead(f) && f.limit === undefined));
  if (unlimited.length > 0) throw new Error("フォロー全員の 24 時間ぶんの投稿を、上限なしに読んだ");
  const t = Date.now();
  await page.getByText("@e2e-kemuri-follow-c").filter({ visible: true }).first().click({ timeout: 15_000 });
  await until(() => visible(page, "あとからフォローする人の投稿"), "プロフィールが開かない", 15_000);
  await page.getByText("フォロー", { exact: true }).filter({ visible: true }).last().click();
  await sleep(1500);
  // ホームに戻ると、けむりの列がフォローの変わったのを受け取る
  await page.getByLabel("戻る").filter({ visible: true }).first().click();
  await until(async () => (await photoReqs(t)).some((r) => r.filters.some((f) => isPhotoRead(f) && f.authors.includes(c.pk))), "足した人の写真つき投稿を読まない", 15_000);
  await sleep(1500);
  const again = (await photoReqs(t)).filter((r) => r.filters.some((f) => isPhotoRead(f) && f.authors.includes(a.pk)));
  if (again.length > 0) throw new Error("フォローを足しただけで、前からフォローしている人の 24 時間ぶんを読み直した");
  return page;
});

test("Amethyst・リレー通信：通知・キーワード通知・反応の数は、DM 用リレーに問い合わせない", async () => {
  const me = user("e2e-roles-me");
  const friend = user("e2e-roles-friend");
  await profile(friend);
  await contacts(me, [friend]);
  await note(friend, "のろしの話をしよう", 300);
  await dmRelays(me, [AUTH_RELAY]);
  const shapesBefore = (await statsAt(AUTH_RELAY)).shapes;
  const page = await open(me, { prefs: { alertWords: ["のろし"] } });
  await until(() => visible(page, "のろしの話をしよう"), "ホームに投稿が出ない", 15_000);
  await sleep(6000);
  const shapes = (await statsAt(AUTH_RELAY)).shapes;
  const grew = Object.keys(shapes).filter((k) => (shapes[k] ?? 0) > (shapesBefore[k] ?? 0));
  if (process.env.E2E_TRACE) log(`      DM 用リレーに来た REQ の形：${grew.join(" / ")}`);
  const wrong = grew.filter((k) => k === "kinds[1]" || k.startsWith("#p+kinds[1,6,16,7,9735]") || k.startsWith("#e+kinds[1,6,16,7,9735]"));
  if (wrong.length > 0) throw new Error(`DM 用リレーに、通知・キーワード・反応の数の REQ を送った：${wrong.join(" / ")}`);
  return page;
});

test("Amethyst・リレー通信：つながないと決めたリレー（フィルタで断ったリレー）には、送るときも WebSocket を開かない", async () => {
  // 投票の relay タグに、つながないリレー（開発モードでは、このパソコンでないリレー）を書いておく。
  // NDK はフィルタで断ったリレーの部品も送り先に入れ、送るときにその場でつないでいた
  const me = user("e2e-filter-me");
  const friend = user("e2e-filter-friend");
  await profile(friend);
  const blocked = "wss://blocked.invalid";
  const poll = await publish(friend, {
    kind: 1068,
    content: "フィルタの確認",
    tags: [["option", "a", "はい"], ["option", "b", "いいえ"], ["polltype", "singlechoice"], ["endsAt", String(now() + 3600)], ["relay", blocked]],
  });
  const page = await open(me);
  // この画面から開いた WebSocket を数える（名前の引けないリレーは、ブラウザの WebSocket の知らせに出ないことがあるので、作るところで数える）
  await page.evaluate(() => {
    const Native = window.WebSocket;
    window.__opened = [];
    window.WebSocket = class extends Native {
      constructor(url, protocols) {
        window.__opened.push(String(url));
        super(url, protocols);
      }
    };
  });
  await goInApp(page, `/thread/${poll.id}`);
  await until(() => visible(page, "いいえ"), "投票の選択肢が出ない", 15_000);
  await page.getByLabel(/^いいえ/).first().click();
  await until(
    async () => (await query({ kinds: [1018], authors: [me.pk] })).some((r) => r.tags.some((t) => t[0] === "e" && t[1] === poll.id)),
    "投票の答えがふだんのリレーに届かない",
    15_000,
  );
  await sleep(3000);
  const bad = (await page.evaluate(() => window.__opened)).filter((u) => u.includes("blocked.invalid"));
  if (bad.length > 0) throw new Error(`つながないと決めたリレーに WebSocket を開いた（${bad.length} 回）`);
  return page;
});

test("Amethyst・リレー通信：1 週間つながっていない DM 用リレーは、設定の画面で知らせる", async () => {
  const me = user("e2e-silent-me");
  await profile(me);
  await dmRelays(me, [DEAD_RELAY]);
  const page = await open(me);
  // 8 日前から試していて、一度もつながっていない（端末に覚えたつながり方。中身はリレーの名前と時刻だけ）
  await page.evaluate((url) => {
    const t = Date.now();
    localStorage.setItem("noroshi.relay.seen.v1", JSON.stringify({ [`${url}/`]: { first: t - 8 * 86400_000, tried: t } }));
  }, DEAD_RELAY);
  await page.goto(`${BASE}/settings?section=dmRelays`);
  await until(() => visible(page, /に 1 週間つながっていません/), "1 週間つながっていない DM 用リレーを知らせない", 15_000);
  if (process.env.E2E_SHOTS) {
    await page.getByText(/に 1 週間つながっていません/).scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(process.env.E2E_SHOTS, "dm-inbox-silent.png") });
  }
  return page;
});

test("Amethyst・リレー通信：リレーに断られた（restricted）1 回の問い合わせは、時間切れを待たずに終わる", async () => {
  const me = user("e2e-settle-me");
  const missing = bytesToHex(sha256(new TextEncoder().encode(`missing-${Date.now()}`)));
  await configRelay({ closeNext: [{ match: { ids: [missing] }, reason: "restricted: not allowed", count: 10 }] });
  try {
    const page = await open(me);
    const t0 = Date.now();
    await goInApp(page, `/thread/${missing}`);
    // 前は、リレーが断っても EOSE が来ないので、12 秒の時間切れまで「読み込み中」だった
    await until(() => visible(page, "投稿が見つかりません"), "断られた問い合わせが、時間切れまで終わらない", 6000);
    if (process.env.E2E_TRACE) log(`      見つからないと出るまで：${((Date.now() - t0) / 1000).toFixed(1)} 秒`);
    return page;
  } finally {
    await configRelay(null);
  }
});

test("Amethyst・リレー通信：リレーが 1 回に返す数を切っても、反応の数を前へさかのぼって数え、自分のいいねもわかる", async () => {
  const me = user("e2e-cap-me");
  const author = user("e2e-cap-author");
  await profile(author);
  const target = await note(author, "人気の投稿", 3600);
  // 自分のいいねがいちばん古い（リレーが新しい順に 100 件で切ると、入らない）
  await publish(me, { kind: 7, created_at: now() - 3000, content: "+", tags: [["e", target.id], ["p", author.pk]] });
  for (let i = 0; i < 150; i++) {
    const fan = user(`fan-${i}`);
    await publish(fan, { kind: 7, created_at: now() - 2000 + i, content: "+", tags: [["e", target.id], ["p", author.pk]] });
  }
  await configRelay({ maxLimit: 100 });
  try {
    const page = await open(me);
    await goInApp(page, `/thread/${target.id}`);
    await until(() => visible(page, "人気の投稿"), "投稿が出ない", 15_000);
    await until(
      async () => (await page.getByLabel(/^リアクション 151件、.*でリアクション済み/).count()) > 0,
      "リレーが 100 件で切ると、反応の数が 151 にならない・自分のいいねが「リアクション済み」にならない",
      20_000,
    );
    return page;
  } finally {
    await configRelay(null);
  }
});
