// ラジオたいそう皆勤賞の見張り番を、開発用リレー（../scripts/dev-relay.mjs）と署名アプリのまねで最後まで動かす。
// 時計は TAISO_TEST_SHIFT_MS で日本時間の朝 7 時にずらす（いつ流しても朝になるように）
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { finalizeEvent, generateSecretKey, getPublicKey, nip04, nip44 } from "nostr-tools";

const relayScript = fileURLToPath(new URL("../../scripts/dev-relay.mjs", import.meta.url));
const mainScript = fileURLToPath(new URL("../src/taiso-main.js", import.meta.url));
const root = fileURLToPath(new URL("../../", import.meta.url));
const canRun = existsSync(relayScript) && existsSync(new URL("../../node_modules/ws", import.meta.url)) && typeof WebSocket === "function";
const procs = [];
after(() => {
  for (const p of procs) p.kill();
  setTimeout(() => process.exit(), 200);
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** リレーに 1 つ送る */
function publish(url, event) {
  return new Promise((resolve) => {
    const ws = new WebSocket(url);
    ws.onopen = () => ws.send(JSON.stringify(["EVENT", event]));
    ws.onmessage = () => {
      ws.close();
      resolve();
    };
  });
}

/** リレーに問い合わせる */
function query(url, filter) {
  return new Promise((resolve) => {
    const ws = new WebSocket(url);
    const got = [];
    ws.onopen = () => ws.send(JSON.stringify(["REQ", "q", filter]));
    ws.onmessage = (m) => {
      const msg = JSON.parse(String(m.data));
      if (msg[0] === "EVENT") got.push(msg[2]);
      if (msg[0] === "EOSE") {
        ws.close();
        resolve(got);
      }
    };
  });
}

/** 開発用リレーに、開発用のメッセージ（CONFIG・STATS）を 1 つ送って返事を待つ */
function devMessage(url, msg) {
  return new Promise((resolve) => {
    const ws = new WebSocket(url);
    ws.onopen = () => ws.send(JSON.stringify(msg));
    ws.onmessage = (m) => {
      ws.close();
      resolve(JSON.parse(String(m.data))[1]);
    };
  });
}

/** 開発用リレーを動かし、待ち受けを始めるまで待つ */
async function startRelay(port) {
  const relay = spawn(process.execPath, [relayScript], { cwd: root, env: { ...process.env, PORT: String(port) } });
  procs.push(relay);
  await new Promise((resolve) => relay.stdout.once("data", resolve));
  return relay;
}

/** 署名アプリ（NIP-46）のまね。公式アカウントの鍵で sign_event に答える */
function fakeBunker(url, officialSk) {
  const sk = generateSecretKey();
  const pk = getPublicKey(sk);
  const ws = new WebSocket(url);
  const reply = (to, body) =>
    ws.send(JSON.stringify(["EVENT", finalizeEvent({ kind: 24133, created_at: Math.floor(Date.now() / 1000), tags: [["p", to]], content: nip44.encrypt(JSON.stringify(body), nip44.getConversationKey(sk, to)) }, sk)]));
  const ready = new Promise((resolve) => {
    ws.onopen = () => {
      ws.send(JSON.stringify(["REQ", "bunker", { kinds: [24133], "#p": [pk], since: Math.floor(Date.now() / 1000) - 5 }]));
      resolve();
    };
  });
  ws.onmessage = (m) => {
    const msg = JSON.parse(String(m.data));
    if (msg[0] !== "EVENT" || msg[1] !== "bunker") return;
    const e = msg[2];
    let body;
    try {
      body = JSON.parse(nip44.decrypt(e.content, nip44.getConversationKey(sk, e.pubkey)));
    } catch {
      body = JSON.parse(nip04.decrypt(sk, e.pubkey, e.content));
    }
    const { id, method, params } = body;
    if (method === "connect") reply(e.pubkey, { id, result: "ack" });
    else if (method === "get_public_key") reply(e.pubkey, { id, result: getPublicKey(officialSk) });
    else if (method === "sign_event") reply(e.pubkey, { id, result: JSON.stringify(finalizeEvent(JSON.parse(params[0]), officialSk)) });
    else reply(e.pubkey, { id, result: "", error: `unknown ${method}` });
  };
  return { uri: `bunker://${pk}?relay=${encodeURIComponent(url)}`, ready, close: () => ws.close() };
}

test("ラジオたいそう：公式をフォローして 2 日続けて朝に投稿した人に、公式の名前で皆勤賞を贈る。プロフィールのない人・つながりのない人には贈らない", { skip: !canRun && "ルートで npm install が必要", timeout: 60000 }, async () => {
  const port = 18000 + Math.floor(Math.random() * 1000);
  const relay = spawn(process.execPath, [relayScript], { cwd: root, env: { ...process.env, PORT: String(port) } });
  procs.push(relay);
  await new Promise((resolve) => relay.stdout.once("data", resolve));
  const url = `ws://localhost:${port}`;

  // 時計：日本時間の今日の朝 7 時
  const jstNow = new Date(Date.now() + 9 * 3600_000);
  const morning = Date.UTC(jstNow.getUTCFullYear(), jstNow.getUTCMonth(), jstNow.getUTCDate(), 7 - 9);
  const shift = morning - Date.now();
  const nowSec = () => Math.floor((Date.now() + shift) / 1000);
  const yesterday = new Date(morning + 9 * 3600_000 - 86400_000).toISOString().slice(0, 10);

  const official = generateSecretKey();
  const good = generateSecretKey();
  const stranger = generateSecretKey();
  const pk = (sk) => getPublicKey(sk);
  const real = Math.floor(Date.now() / 1000);
  // 公式は good をフォロー（つながりあり）。stranger は公式をフォローしているが、プロフィールもつながりもない
  await publish(url, finalizeEvent({ kind: 3, created_at: real - 100, tags: [["p", pk(good)]], content: "" }, official));
  await publish(url, finalizeEvent({ kind: 0, created_at: real - 100, tags: [], content: JSON.stringify({ name: "朝の人" }) }, good));
  for (const sk of [good, stranger]) await publish(url, finalizeEvent({ kind: 3, created_at: real - 100, tags: [["p", pk(official)]], content: "" }, sk));

  // 昨日の朝のハンコは、記録にあることにする
  const dataDir = mkdtempSync(path.join(os.tmpdir(), "taiso-e2e-"));
  writeFileSync(path.join(dataDir, "taiso.json"), JSON.stringify({ people: { [pk(good)]: { days: [yesterday] }, [pk(stranger)]: { days: [yesterday] } } }));

  const bunker = fakeBunker(url, official);
  await bunker.ready;
  const logs = [];
  const bot = spawn(process.execPath, [mainScript], {
    env: {
      ...process.env,
      DATA_DIR: dataDir,
      TAISO_OFFICIAL: pk(official),
      TAISO_RELAYS: url,
      TAISO_DAYS: "2",
      TAISO_MIN_TRUST: "1",
      TAISO_BUNKER: bunker.uri,
      TAISO_TEST: "1",
      TAISO_TEST_SHIFT_MS: String(shift),
      TAISO_TEST_CHECK_MS: "1000",
    },
  });
  procs.push(bot);
  bot.stdout.on("data", (d) => logs.push(String(d)));
  bot.stderr.on("data", (d) => logs.push(String(d)));
  const waitLog = async (re, ms = 20000) => {
    for (let t = 0; t < ms; t += 200) {
      if (re.test(logs.join(""))) return;
      await sleep(200);
    }
    throw new Error(`見張り番の記録に ${re} が出ない：\n${logs.join("")}`);
  };

  try {
    await waitLog(/参加 2 人/);
    await waitLog(/署名アプリにつながりました/);
    // 昔の時刻にずらした投稿は数えない（今日の分にならない）
    await publish(url, finalizeEvent({ kind: 1, created_at: nowSec() - 86400, tags: [], content: "昨日のふり" }, good));
    await publish(url, finalizeEvent({ kind: 1, created_at: nowSec() + 3600, tags: [], content: "未来のふり" }, good));
    await sleep(2500);
    assert.doesNotMatch(logs.join(""), /2 日目/, "時刻をずらした投稿をハンコにした");
    assert.equal((await query(url, { kinds: [8], authors: [pk(official)] })).length, 0, "今朝の投稿の前に贈った");
    // 今朝の投稿
    for (const sk of [good, stranger]) await publish(url, finalizeEvent({ kind: 1, created_at: nowSec(), tags: [], content: "おはよう、今日も体操" }, sk));
    await waitLog(/2 日目/);

    let awards = [];
    for (let t = 0; t < 15000 && awards.length === 0; t += 300) {
      awards = await query(url, { kinds: [8], authors: [pk(official)] });
      if (awards.length === 0) await sleep(300);
    }
    assert.equal(awards.length, 1, `皆勤賞が贈られない：\n${logs.join("")}`);
    const a = awards[0];
    assert.deepEqual(a.tags.find((t) => t[0] === "a"), ["a", `30009:${pk(official)}:noroshi-radio-taiso-10`]);
    const ps = a.tags.filter((t) => t[0] === "p").map((t) => t[1]);
    assert.deepEqual(ps, [pk(good)], "プロフィール・つながりのない人にまで贈った");
    // 同じ人に 2 回は贈らない
    await sleep(2500);
    assert.equal((await query(url, { kinds: [8], authors: [pk(official)] })).length, 1);
  } finally {
    bunker.close();
    bot.kill();
    relay.kill();
  }
});

test("ラジオたいそう：リレーが 1 回に返す数に上限があっても参加者を全員読み、リレーが落ちて戻ったら購読し直して数え続ける", { skip: !canRun && "ルートで npm install が必要", timeout: 60000 }, async () => {
  const port = 24000 + Math.floor(Math.random() * 1000);
  let relay = await startRelay(port);
  const url = `ws://localhost:${port}`;

  const jstNow = new Date(Date.now() + 9 * 3600_000);
  const morning = Date.UTC(jstNow.getUTCFullYear(), jstNow.getUTCMonth(), jstNow.getUTCDate(), 7 - 9);
  const shift = morning - Date.now();
  const nowSec = () => Math.floor((Date.now() + shift) / 1000);

  const official = generateSecretKey();
  const people = Array.from({ length: 12 }, () => generateSecretKey());
  const real = Math.floor(Date.now() / 1000);
  for (const [i, sk] of people.entries()) await publish(url, finalizeEvent({ kind: 3, created_at: real - 100 - i, tags: [["p", getPublicKey(official)]], content: "" }, sk));
  // 公開リレーの上限（strfry は 500）のまね：1 回に 5 件まで
  await devMessage(url, ["CONFIG", { maxLimit: 5 }]);

  const dataDir = mkdtempSync(path.join(os.tmpdir(), "taiso-e2e-"));
  const logs = [];
  const bot = spawn(process.execPath, [mainScript], {
    env: {
      ...process.env,
      DATA_DIR: dataDir,
      TAISO_OFFICIAL: getPublicKey(official),
      TAISO_RELAYS: url,
      TAISO_BUNKER: "",
      TAISO_TEST: "1",
      TAISO_TEST_SHIFT_MS: String(shift),
      TAISO_TEST_CHECK_MS: "60000",
      TAISO_TEST_WATCHDOG_MS: "1000",
    },
  });
  procs.push(bot);
  bot.stdout.on("data", (d) => logs.push(String(d)));
  bot.stderr.on("data", (d) => logs.push(String(d)));
  const waitLog = async (re, ms = 20000) => {
    for (let t = 0; t < ms; t += 200) {
      if (re.test(logs.join(""))) return;
      await sleep(200);
    }
    throw new Error(`見張り番の記録に ${re} が出ない：\n${logs.join("")}`);
  };

  try {
    // 5 件ずつ until でさかのぼって、12 人とも参加者になる（前は 1 回だけ読んで 5 人になっていた）
    await waitLog(/参加 12 人/);

    // リレーが落ちて戻る（中身は空になる）。NDK は購読を送り直さないので、見張り番が作り直す
    const exited = new Promise((resolve) => relay.once("exit", resolve));
    relay.kill();
    await exited;
    relay = await startRelay(port);
    let open = 0;
    for (let t = 0; t < 15000 && open === 0; t += 300) {
      open = (await devMessage(url, ["STATS"])).subscriptions;
      if (open === 0) await sleep(300);
    }
    assert.ok(open > 0, `戻ったリレーに購読を送り直していない：\n${logs.join("")}`);

    await publish(url, finalizeEvent({ kind: 1, created_at: nowSec(), tags: [], content: "おはよう" }, people[3]));
    await waitLog(new RegExp(`${getPublicKey(people[3]).slice(0, 8)}… の朝のハンコ`));
  } finally {
    bot.kill();
    relay.kill();
  }
});
