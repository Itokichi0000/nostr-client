// みんなで遊ぶ（まとまり live8）：焚き火部屋・乾杯・絵しりとり・リレー小説・じゃんけん・深夜タイムライン・一斉投稿・会場チェックイン
import WebSocket from "ws";
import { bytesToHex } from "@noble/hashes/utils.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { nip19 } from "nostr-tools";
import { BASE, RELAY, contacts, dmRelays, goInApp, noteMenuItem, now, open, openComposeMore, post1Chip, post1Compose, post1Send, post1Sent, profile, publish, query, rumorsFor, shotIf, sleep, test, until, user, visible } from "../harness.mjs";

/** テスト用リレーを別の接続で購読し、届いたもの（一時イベントも）を集める */
async function live8Watch(filter) {
  const ws = new WebSocket(RELAY);
  const events = [];
  await new Promise((r) => ws.on("open", r));
  ws.on("message", (d) => {
    const m = JSON.parse(String(d));
    if (m[0] === "EVENT") events.push(m[2]);
  });
  ws.send(JSON.stringify(["REQ", `lw${Math.random().toString(36).slice(2)}`, filter]));
  return { events, close: () => ws.close() };
}
const live8Room = (name) => [["t", "noroshi-campfire"], ["noroshi-room", name]];
const live8Seats = (page) => page.getByTestId("campfire-seat").filter({ visible: true }).count();
/** 返信のタグ（NIP-10） */
const live8Reply = (root, parent, extra = []) => [["e", root.id, "", "root"], ...(parent && parent.id !== root.id ? [["e", parent.id, "", "reply"]] : []), ["p", (parent ?? root).pubkey], ...extra];

test("焚き火部屋：入ると「いる」を公開の一時イベントで出し、同じ部屋のフォローの人の顔が焚き火のまわりに並ぶ。知らない人・別の部屋の人は出さない。オフなら画面は案内だけ", async () => {
  const me = user("e2e-fire-me");
  const friend = user("e2e-fire-friend");
  const stranger = user("e2e-fire-stranger");
  const other = user("e2e-fire-other");
  await Promise.all([profile(me), profile(friend), profile(stranger), profile(other)]);
  await contacts(me, [friend, other]);
  // オフのとき：中身を読み込まずに案内だけ
  const off = await open(me);
  await goInApp(off, "/campfire");
  await until(() => visible(off, "焚き火部屋はオフになっています"), "オフのとき、案内が出ない");
  await off.context().close();

  const heard = await live8Watch({ kinds: [20771, 20772], "#t": ["noroshi-campfire"] });
  const page = await open(me, { play: { campfireRoom: true } });
  await goInApp(page, "/campfire");
  await until(() => page.getByText(/だれでも読めます/).count().then((n) => n > 0), "公開の一時イベントの注意が出ない");
  await page.getByLabel("部屋の名前").fill("e2e-ひろば");
  await page.getByText("部屋に入る", { exact: true }).click();
  let mine;
  await until(() => !!(mine = heard.events.find((e) => e.pubkey === me.pk && e.kind === 20771)), "部屋に入っても、「いる」の一時イベント（kind 20771）を出さない", 15_000);
  if (mine.content !== "" || !mine.tags.some((t) => t[0] === "t" && t[1] === "noroshi-campfire") || !mine.tags.some((t) => t[0] === "noroshi-room" && t[1] === "e2e-ひろば")) throw new Error(`「いる」の形が違う：${JSON.stringify(mine)}`);
  // フォローの人・知らない人が同じ部屋に、フォローの人が別の部屋にいる（一時イベントは保存されないので、出しなおしながら待つ）
  await until(
    async () => {
      await publish(friend, { kind: 20771, tags: live8Room("e2e-ひろば") });
      await publish(stranger, { kind: 20771, tags: live8Room("e2e-ひろば") });
      await publish(other, { kind: 20771, tags: live8Room("e2e-ちがう部屋") });
      return (await live8Seats(page)) === 2 && (await visible(page, "e2e-fire-friend"));
    },
    "同じ部屋のフォローの人が、焚き火のまわりに並ばない",
    20_000,
  );
  if (await visible(page, "e2e-fire-stranger")) throw new Error("フォローしていない人を、はじめから出している");
  if (await visible(page, "e2e-fire-other")) throw new Error("別の部屋の人を出している");
  await until(() => page.getByText(/フォローしていない 1 人は出していません/).count().then((n) => n > 0), "知らない人の数を知らせない");
  // 「フォローしている人だけ表示」を切ると、知らない人も出る
  await page.getByRole("switch", { name: "フォローしている人だけ表示" }).click();
  await until(async () => (await live8Seats(page)) === 3, "切り替えても、知らない人が出ない");
  await shotIf(page, "live8-campfire");
  // 出ていくと止まる
  await page.getByText("出ていく", { exact: true }).click();
  await until(() => visible(page, "部屋に入る"), "出ていっても、部屋の名前の画面に戻らない");
  heard.close();
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("乾杯ボタン：同じ 10 秒のあいだに押した人どうしで「〇〇さんと乾杯！」と紙吹雪。押したことは一時イベント（kind 20772）で出す", async () => {
  const me = user("e2e-kanpai-me");
  const friend = user("e2e-kanpai-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  const heard = await live8Watch({ kinds: [20772], "#t": ["noroshi-campfire"] });
  const page = await open(me, { play: { campfireRoom: true, kanpai: true } });
  await goInApp(page, "/campfire");
  await page.getByLabel("部屋の名前").fill("e2e-乾杯");
  await page.getByText("部屋に入る", { exact: true }).click();
  await until(
    async () => {
      await publish(friend, { kind: 20771, tags: live8Room("e2e-乾杯") });
      return (await live8Seats(page)) === 2;
    },
    "フォローの人が部屋に出ない",
    20_000,
  );
  await page.evaluate(() => (window.__noroshiFx = []));
  await page.getByText("乾杯！", { exact: true }).click();
  await until(() => heard.events.some((e) => e.pubkey === me.pk && e.kind === 20772 && e.tags.some((t) => t[0] === "noroshi-room" && t[1] === "e2e-乾杯")), "乾杯を押しても、一時イベント（kind 20772）を出さない", 15_000);
  if (await visible(page, "🍻 e2e-kanpai-friend さんと乾杯！")) throw new Error("相手が押す前に乾杯になっている");
  await publish(friend, { kind: 20772, tags: live8Room("e2e-乾杯") });
  await until(() => visible(page, "🍻 e2e-kanpai-friend さんと乾杯！"), "同じ 10 秒に押しても、乾杯にならない", 10_000);
  await until(async () => (await page.evaluate(() => window.__noroshiFx.join())).includes("confetti"), "乾杯で紙吹雪が出ない", 5_000);
  heard.close();
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("絵しりとり：落書きの返信のつながりを、いちばん長い 1 本の絵の列として読む（投稿の「⋯」→「そのほか…」と、落書きの返信の札から）", async () => {
  const me = user("e2e-shiri-me");
  const a = user("e2e-shiri-a");
  const b = user("e2e-shiri-b");
  const c = user("e2e-shiri-c");
  await Promise.all([profile(me), profile(a), profile(b), profile(c)]);
  const img = (n) => `${BASE}/e2e/icon-${n}.png`;
  const pic = (n) => ["imeta", `url ${img(n)}`, "m image/png", "dim 192x192"];
  const doodle = ["noroshi-doodle", "a".repeat(64), "", "b".repeat(64)];
  const root = await publish(a, { kind: 1, created_at: now() - 400, content: `絵しりとり：りんご\n${img(192)}`, tags: [pic(192)] });
  const r1 = await publish(b, { kind: 1, created_at: now() - 300, content: `ごりら\n${img(512)}`, tags: live8Reply(root, root, [pic(512), doodle]) });
  const r2 = await publish(a, { kind: 1, created_at: now() - 200, content: `らっぱ\n${img(192)}`, tags: live8Reply(root, r1, [pic(192), doodle]) });
  await publish(c, { kind: 1, created_at: now() - 250, content: `りす（分かれた続き）\n${img(512)}`, tags: live8Reply(root, root, [pic(512), doodle]) });
  const page = await open(me, { play: { drawShiritori: true } });
  await goInApp(page, `/thread/${r2.id}`);
  await until(() => visible(page, "らっぱ"), "スレッドが開かない", 15_000);
  // 落書きの返信には札が出る
  await until(() => page.getByLabel("絵しりとりで読む").filter({ visible: true }).count().then((n) => n > 0), "落書きの返信に「絵しりとりで読む」の札が出ない");
  // メニューの項目（投稿の下の札と同じ文なので、あとから出たメニューのほうを押す）
  await page.getByLabel("その他の操作").filter({ visible: true }).first().click();
  await page.getByText("そのほか…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByRole("button", { name: /^絵しりとりで読む/ }).filter({ visible: true }).first().click();
  await until(() => page.url().includes(`/shiritori/${r2.id}`), "メニューから絵しりとりの画面が開かない");
  const steps = page.getByTestId("shiritori-step").filter({ visible: true });
  await until(async () => (await steps.count()) === 3, "根から 3 枚の本筋が並ばない", 15_000);
  const texts = await steps.allInnerTexts();
  if (!/りんご/.test(texts[0]) || !/ごりら/.test(texts[1]) || !/らっぱ/.test(texts[2])) throw new Error(`並びが違う：${JSON.stringify(texts)}`);
  if ((await page.getByTestId("shiritori-image").filter({ visible: true }).count()) !== 3) throw new Error("絵が 3 枚出ない");
  if (texts.join().includes("http")) throw new Error("絵の URL を文として出している");
  await until(() => page.getByText(/1 枚目から分かれた/).count().then((n) => n > 0), "分かれた続きが「ほかの続き」に出ない");
  await shotIf(page, "live8-shiritori");
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("リレー小説：返信のつながりのいちばん長い 1 本を、本のように続けて読む。分かれた続きは「ほかの続き」に出て、押すとそこから読む", async () => {
  const me = user("e2e-novel-me");
  const a = user("e2e-novel-a");
  const b = user("e2e-novel-b");
  const c = user("e2e-novel-c");
  await Promise.all([profile(me), profile(a), profile(b), profile(c)]);
  const root = await publish(a, { kind: 1, created_at: now() - 500, content: "むかしむかし、丘の上に" });
  const p1 = await publish(b, { kind: 1, created_at: now() - 400, content: "のろし台がひとつありました", tags: live8Reply(root, root) });
  const p2 = await publish(a, { kind: 1, created_at: now() - 300, content: "ある夜、けむりが上がりました", tags: live8Reply(root, p1) });
  const p3 = await publish(b, { kind: 1, created_at: now() - 200, content: "となりの丘にも届きました。おしまい", tags: live8Reply(root, p2) });
  await publish(c, { kind: 1, created_at: now() - 250, content: "べつの話：村は眠っていました", tags: live8Reply(root, p1) });
  const page = await open(me, { play: { relayNovel: true } });
  await goInApp(page, `/thread/${root.id}`);
  await until(() => visible(page, "むかしむかし、丘の上に"), "スレッドが開かない", 15_000);
  await noteMenuItem(page, "本のように読む", true);
  await until(() => page.url().includes(`/novel/${root.id}`), "メニューからリレー小説の画面が開かない");
  const passages = page.getByTestId("novel-passage").filter({ visible: true });
  await until(async () => (await passages.count()) === 4, "本筋の 4 段が並ばない", 15_000);
  const texts = await passages.allInnerTexts();
  const want = ["むかしむかし", "のろし台がひとつ", "けむりが上がり", "おしまい"];
  want.forEach((w, i) => {
    if (!texts[i]?.includes(w)) throw new Error(`${i} 段目が違う：${JSON.stringify(texts)}`);
  });
  const branches = page.getByTestId("novel-branches");
  await until(async () => (await branches.innerText().catch(() => "")).includes("べつの話"), "分かれた続きが「ほかの続き」に出ない");
  await shotIf(page, "live8-novel");
  await page.getByTestId("novel-branches").getByText("べつの話：村は眠っていました").click();
  await until(async () => {
    const t = await page.getByTestId("novel-passage").filter({ visible: true }).allInnerTexts();
    return t.length === 3 && t[2].includes("べつの話") && t[1].includes("のろし台がひとつ");
  }, "分かれた続きを押しても、そこから読み直さない");
  void p3;
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("じゃんけん：投稿画面で手を選ぶと、手は出さずにハッシュを付けて上げる。相手が返信で手を出し、出した本人が投稿を開くと手と乱数を明かし、ハッシュが合えば勝ち負けを出す", async () => {
  const me = user("e2e-janken-me");
  const friend = user("e2e-janken-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  const page = await open(me, { play: { janken: true } });
  await post1Compose(page, "じゃんけん勝負");
  await post1Chip(page, "じゃんけんを出す");
  await page.getByRole("radio", { name: "出す手：✊ グー" }).click();
  await post1Send(page);
  const ev = await post1Sent(me, "じゃんけん勝負", "じゃんけんの投稿がリレーに届かない");
  const tag = ev.tags.find((t) => t[0] === "noroshi-janken");
  if (!tag || tag[1] !== "v1" || !/^[0-9a-f]{64}$/.test(tag[2] ?? "")) throw new Error(`コミットのタグが違う：${JSON.stringify(ev.tags)}`);
  if (/rock|グー|✊/.test(JSON.stringify(ev))) throw new Error("手そのものを出している");
  // 相手が返信で手を出す
  await publish(friend, { kind: 1, content: "✌️ チョキ！", tags: live8Reply(ev, ev, [["noroshi-janken-move", "scissors"]]) });
  await goInApp(page, `/thread/${ev.id}`);
  let reveal;
  await until(
    async () => !!(reveal = (await query({ kinds: [1], authors: [me.pk], "#e": [ev.id] })).find((e) => e.tags.some((t) => t[0] === "noroshi-janken-reveal"))),
    "出した本人が開いても、手を明かさない",
    20_000,
  );
  const [, hand, salt] = reveal.tags.find((t) => t[0] === "noroshi-janken-reveal");
  if (hand !== "rock") throw new Error(`明かした手が違う：${hand}`);
  if (bytesToHex(sha256(new TextEncoder().encode(`noroshi-janken:v1:${hand}:${salt}`))) !== tag[2]) throw new Error("明かした手と乱数が、はじめのハッシュに合わない");
  await until(() => visible(page, "出した手：✊ グー"), "勝ち負けが出ない", 15_000);
  const result = await page.getByTestId("janken-result").first().innerText();
  if (!/e2e-janken-friend/.test(result) || !/負け/.test(result)) throw new Error(`勝ち負けが違う：${result}`);
  await shotIf(page, "live8-janken");
  // 2 回は明かさない
  await sleep(1500);
  const reveals = (await query({ kinds: [1], authors: [me.pk], "#e": [ev.id] })).filter((e) => e.tags.some((t) => t[0] === "noroshi-janken-reveal"));
  if (reveals.length !== 1) throw new Error(`明かした返信が ${reveals.length} つある`);
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("深夜タイムライン：ホームの「深夜」は 0〜4 時（端末の時刻）だけ開き、その日の 0 時からのフォローの投稿を出す。札「朝までで消す」で朝 5 時の期限を付ける", async () => {
  const me = user("e2e-midnight-me");
  const friend = user("e2e-midnight-friend");
  // いちばん近い過去の 1:30（端末の時刻）
  const fake = new Date();
  fake.setHours(1, 30, 0, 0);
  if (fake.getTime() > Date.now()) fake.setDate(fake.getDate() - 1);
  const fakeSec = Math.floor(fake.getTime() / 1000);
  // プロフィール・フォロー一覧は、時計を戻したページから見て未来にならないよう、その前の時刻で出す（未来の一覧は信じない）
  for (const u of [me, friend]) await publish(u, { kind: 0, created_at: fakeSec - 7200, content: JSON.stringify({ name: u.name }) });
  await publish(me, { kind: 3, created_at: fakeSec - 3600, tags: [["p", friend.pk]] });
  const start = new Date(fake);
  start.setHours(0, 0, 0, 0);
  const morning = new Date(fake);
  morning.setHours(5, 0, 0, 0);
  await publish(friend, { kind: 1, created_at: fakeSec - 600, content: "深夜の投稿 e2e" });
  await publish(friend, { kind: 1, created_at: Math.floor(start.getTime() / 1000) - 3600, content: "前の夜の投稿 e2e" });
  // 深夜でないとき（いまの時刻が 5 時より後なら）：開かずに、開くまでの時間を出す
  if (new Date().getHours() >= 5) {
    const day = await open(me, { play: { midnightTL: true } });
    await day.getByRole("tab", { name: "深夜" }).click();
    await until(() => visible(day, "深夜タイムラインは 0 時から 5 時まで開きます"), "深夜でないのに、深夜のフィードが開いている");
    await day.context().close();
  }
  const page = await open(me, { clock: fake, play: { midnightTL: true } });
  await page.getByRole("tab", { name: "深夜" }).click();
  await until(() => visible(page, "深夜の投稿 e2e"), "深夜に、その夜のフォローの投稿が出ない", 30_000);
  if (await visible(page, "前の夜の投稿 e2e")) throw new Error("その日の 0 時より前の投稿を出している");
  await shotIf(page, "live8-midnight");
  // 朝 5 時に消える札
  await post1Compose(page, "夜ふかし e2e");
  await post1Chip(page, "朝までで消す");
  await post1Send(page);
  const ev = await post1Sent(me, "夜ふかし e2e", "深夜の投稿がリレーに届かない");
  const exp = ev.tags.find((t) => t[0] === "expiration")?.[1];
  if (Number(exp) !== Math.floor(morning.getTime() / 1000)) throw new Error(`期限が朝 5 時でない：${exp}（${Math.floor(morning.getTime() / 1000)}）`);
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("一斉投稿モード：日付から決まる時刻の前後 5 分だけ札「一斉に上げる」が出て t タグを付け、一斉投稿の画面にその時間の投稿だけが集まる", async () => {
  const me = user("e2e-bigbang-me");
  const friend = user("e2e-bigbang-friend");
  await Promise.all([profile(me), profile(friend)]);
  // アプリとは別に、決め方（docs/custom-events.md）をなぞる
  const jstDay = (sec) => new Date((sec + 9 * 3600) * 1000).toISOString().slice(0, 10);
  const bangOf = (day) => {
    const h = sha256(new TextEncoder().encode(`noroshi-bigbang:${day}`));
    const n = ((h[0] << 24) >>> 0) + (h[1] << 16) + (h[2] << 8) + h[3];
    return Date.parse(`${day}T00:00:00Z`) / 1000 - 9 * 3600 + (9 * 60 + (n % 780)) * 60;
  };
  let bang = bangOf(jstDay(now()));
  if (bang > now() - 120) bang = bangOf(jstDay(now() - 86400));
  await publish(friend, { kind: 1, created_at: bang - 30, content: "一斉の投稿 e2e", tags: [["t", "noroshi-bigbang"]] });
  await publish(friend, { kind: 1, created_at: bang - 1000, content: "時間外の一斉 e2e", tags: [["t", "noroshi-bigbang"]] });
  const page = await open(me, { clock: true, play: { bigBang: true } });
  // 時間外：札は出ない
  await page.getByLabel("投稿する（のろしを上げる）").filter({ visible: true }).first().click();
  await page.getByLabel("投稿の本文").fill("まだ e2e");
  await openComposeMore(page);
  if ((await page.getByRole("button", { name: "一斉に上げる", exact: true }).count()) > 0) throw new Error("一斉投稿の時間でないのに、札が出ている");
  await page.goBack();
  await page.clock.setSystemTime(new Date((bang + 60) * 1000));
  await post1Compose(page, "いっせいに e2e");
  await openComposeMore(page);
  await until(() => page.getByRole("button", { name: "一斉に上げる", exact: true }).count().then((n) => n > 0), "一斉投稿の時間なのに、札が出ない");
  await post1Chip(page, "一斉に上げる");
  await post1Send(page);
  const ev = await post1Sent(me, "いっせいに e2e", "一斉投稿がリレーに届かない");
  if (!ev.tags.some((t) => t[0] === "t" && t[1] === "noroshi-bigbang")) throw new Error(`t タグが付いていない：${JSON.stringify(ev.tags)}`);
  await goInApp(page, "/bigbang");
  await until(() => visible(page, "いまが一斉投稿の時間です！"), "一斉投稿の時間なのに、画面がそう出ない", 15_000);
  await until(() => visible(page, "一斉の投稿 e2e"), "その時間の一斉投稿が集まらない", 20_000);
  await until(() => visible(page, "いっせいに e2e"), "自分の一斉投稿が集まらない", 20_000);
  if (await visible(page, "時間外の一斉 e2e")) throw new Error("時間外の投稿まで集めている");
  await shotIf(page, "live8-bigbang");
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("会場チェックイン：参加者は会場の QR のリンクを開き、押したときだけ主催者に DM で知らせる。主催者は届いた一覧から確かめてバッジ（kind 8）を贈る", async () => {
  const host = user("e2e-checkin-host");
  const guest = user("e2e-checkin-guest");
  await Promise.all([profile(host), profile(guest)]);
  await dmRelays(host, [RELAY]);
  await dmRelays(guest, [RELAY]);
  await publish(host, { kind: 30009, tags: [["d", "e2e-venue"], ["name", "e2e 会場"]] });
  const coord = `30009:${host.pk}:e2e-venue`;
  const naddr = nip19.naddrEncode({ kind: 30009, pubkey: host.pk, identifier: "e2e-venue" });

  // 参加者：開いただけでは何も送らない
  const g = await open(guest, { play: { checkin: true } });
  await goInApp(g, `/checkin/${naddr}`);
  await until(() => visible(g, "e2e 会場"), "チェックインの画面にバッジの名前が出ない", 15_000);
  await sleep(1000);
  if ((await rumorsFor(host, (r) => r.tags.some((t) => t[0] === "noroshi-checkin"))).length > 0) throw new Error("開いただけで、主催者に送っている");
  await g.getByText("チェックインする", { exact: true }).click();
  await until(() => visible(g, "チェックインを主催者に知らせました"), "押しても、知らせたと出ない", 20_000);
  let rumor;
  await until(async () => !!(rumor = (await rumorsFor(host, (r) => r.tags.some((t) => t[0] === "noroshi-checkin" && t[1] === coord)))[0]), "主催者に DM（NIP-17）が届かない", 20_000);
  if (!rumor.content.includes(`nostr:${naddr}`)) throw new Error(`DM の本文にバッジの naddr がない：${rumor.content}`);
  if (g.errors.length > 0) throw new Error(`エラー：${g.errors[0]}`);
  await g.context().close();

  // 主催者：届いた一覧から贈る（自動では贈らない）
  const page = await open(host, { play: { checkin: true } });
  await goInApp(page, "/checkin");
  await page.getByLabel("「e2e 会場」で会場の QR を出す").click();
  await page.getByTestId("checkin-qr").waitFor({ timeout: 10_000 });
  await until(async () => (await page.getByTestId("checkin-row").filter({ visible: true }).count()) === 1, "チェックインした人が一覧に出ない", 30_000);
  if ((await query({ kinds: [8], authors: [host.pk] })).length > 0) throw new Error("押す前にバッジを贈っている");
  await shotIf(page, "live8-checkin");
  await page.getByLabel("e2e-checkin-guest にバッジを贈る").click();
  await until(
    async () => (await query({ kinds: [8], authors: [host.pk] })).some((e) => e.tags.some((t) => t[0] === "a" && t[1] === coord) && e.tags.some((t) => t[0] === "p" && t[1] === guest.pk)),
    "「贈る」を押しても、バッジ（kind 8）が出ない",
    20_000,
  );
  await until(() => visible(page, "贈りました"), "贈ったあと、一覧が「贈りました」にならない", 15_000);
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});
