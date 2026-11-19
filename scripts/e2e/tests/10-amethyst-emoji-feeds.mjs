// Amethyst・絵文字とフィード（絵文字パック・おすすめのフィード・公開のチャンネル）
import path from "node:path";
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools";
import WebSocket from "ws";
import { BASE, RELAY, ROOT, contacts, forge, note, now, open, profile, publish, query, sendRaw, shotIf, sleep, test, until, user, visible } from "../harness.mjs";

test("Amethyst・絵文字とフィード：ほかの人の絵文字パックを見つけて「使う」と自分の一覧（kind 10030）に a タグで入り、ピッカーにパックの並びが出る。選ぶと emoji タグの 4 つ目にパック", async () => {
  const me = user("e2e-pack-me");
  const artist = user("e2e-pack-artist");
  const fan = user("e2e-pack-fan");
  await profile(artist);
  await contacts(me, [artist, fan]);
  const img = `${BASE}/e2e/icon-192.png`;
  const coord = `30030:${artist.pk}:neko`;
  await publish(artist, { kind: 30030, tags: [["d", "neko"], ["title", "ねこの絵文字"], ["description", "ねこがいっぱい"], ["emoji", "neko_wave", img], ["emoji", "neko_love", img], ["emoji", "bad name!", img]] });
  // 偽物の新しい版（署名が壊れている）は使わない
  await sendRaw(forge(artist, { kind: 30030, created_at: now() + 5, tags: [["d", "neko"], ["title", "にせもののパック"], ["emoji", "neko_fake", img]] }));
  // フォローの人が使っている
  await publish(fan, { kind: 10030, tags: [["a", coord]] });
  const target = await publish(artist, { kind: 1, content: "パックをつくったよ" });
  const page = await open(me);
  await page.goto(`${BASE}/emoji-packs`);
  await until(() => visible(page, "ねこの絵文字"), "新しいパックの一覧に、ほかの人のパックが出ない", 15_000);
  if (await visible(page, "にせもののパック")) throw new Error("署名の壊れた新しい版を出している");
  await shotIf(page, "amethyst-packs-new");
  // フォローの人のタブ：使っている人の数
  await page.getByRole("tab", { name: "フォローの人" }).click();
  await until(() => visible(page, /フォローの 1 人が使っています/), "フォローの人が使っている数が出ない", 15_000);
  // さがす
  await page.getByRole("tab", { name: "さがす" }).click();
  await page.getByLabel("絵文字パックを検索").fill("neko_love");
  await until(() => visible(page, "ねこの絵文字"), "絵文字の名前でパックが見つからない", 15_000);
  await page.getByLabel("「ねこの絵文字」を使う").first().click();
  await until(
    async () => (await query({ kinds: [10030], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "a" && t[1] === coord)),
    "「使う」を押しても、自分の一覧（kind 10030）に a タグが入らない",
    15_000,
  );
  // パックを開くと中の絵文字が並ぶ（形の正しくない名前は出さない）
  await page.getByLabel(/^絵文字パック「ねこの絵文字」/).first().click();
  await until(async () => (await page.getByLabel(":neko_wave:").count()) > 0, "パックを開いても絵文字が並ばない", 15_000);
  if ((await page.getByLabel(":bad name!:").count()) > 0) throw new Error("NIP-30 の形でない名前の絵文字を出している");
  await shotIf(page, "amethyst-pack-detail");
  // リアクションのピッカーに、パックの並びが出る
  await page.goto(`${BASE}/thread/${target.id}`);
  await until(() => visible(page, "パックをつくったよ"), "投稿が出ない", 15_000);
  await page.getByLabel(/^リアクション \d+件。押すと絵文字/).first().click();
  await until(async () => (await page.getByLabel("ねこの絵文字（たたむ）").count()) > 0, "ピッカーに、使っているパックの並びが出ない", 15_000);
  if ((await page.getByLabel(":neko_fake:").count()) > 0) throw new Error("偽物の版の絵文字がピッカーに出た");
  await shotIf(page, "amethyst-picker-packs");
  await page.getByLabel(":neko_love:").first().click();
  await until(
    async () =>
      (await query({ kinds: [7], authors: [me.pk], "#e": [target.id] })).some(
        (e) => e.content === ":neko_love:" && e.tags.some((t) => t[0] === "emoji" && t[1] === "neko_love" && t[2] === img && t[3] === coord),
      ),
    "パックの絵文字でリアクションしても、emoji タグの 4 つ目にパックが入らない",
    15_000,
  );
  return page;
});

test("Amethyst・絵文字とフィード：投稿・リアクションで見かけたカスタム絵文字を、自分のスタンプ（kind 10030）に足せる", async () => {
  const me = user("e2e-emoji-get-me");
  const friend = user("e2e-emoji-get-friend");
  const other = user("e2e-emoji-get-other");
  await profile(friend);
  await contacts(me, [friend]);
  const img = `${BASE}/e2e/icon-192.png`;
  const post = await publish(friend, { kind: 1, content: "きょうの気分 :party_parrot:", tags: [["emoji", "party_parrot", img]] });
  await publish(other, { kind: 7, content: ":blob_ok:", tags: [["e", post.id], ["p", friend.pk], ["emoji", "blob_ok", img]] });
  const page = await open(me);
  await page.goto(`${BASE}/thread/${post.id}`);
  await until(() => visible(page, "きょうの気分"), "投稿が出ない", 15_000);
  await page.getByLabel("その他の操作").first().click();
  await page.getByText("そのほか…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText(/^絵文字を自分のスタンプに足す/).filter({ visible: true }).first().click();
  await sleep(500);
  await shotIf(page, "amethyst-emoji-add-sheet");
  await page.getByLabel(":party_parrot: を自分のスタンプに足す").first().click();
  await until(
    async () => (await query({ kinds: [10030], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "emoji" && t[1] === "party_parrot" && t[2] === img)),
    "投稿の絵文字を足しても、自分の一覧（kind 10030）に入らない",
    15_000,
  );
  // 反応した人の画面：リアクションの絵文字を押して足す（前に足したものも残す）
  await page.goto(`${BASE}/reactions/${post.id}`);
  await until(async () => (await page.getByLabel(":blob_ok: を自分のスタンプに足す").count()) > 0, "反応した人の画面で、カスタム絵文字を押せない", 15_000);
  await page.getByLabel(":blob_ok: を自分のスタンプに足す").first().click();
  await page.getByLabel(":blob_ok: を自分のスタンプに足す").last().click();
  await until(
    async () => (await query({ kinds: [10030], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "emoji" && t[1] === "blob_ok") && e.tags.some((t) => t[0] === "emoji" && t[1] === "party_parrot")),
    "リアクションの絵文字を足しても、自分の一覧に入らない（前に足したものも残す）",
    15_000,
  );
  return page;
});

test("Amethyst・絵文字とフィード：自分の絵文字パックを作り、絵文字を足して名前を変えられる。作ったパックは自分の一覧でも使う", async () => {
  const me = user("e2e-pack-make");
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  await page.goto(`${BASE}/emoji-packs`);
  await page.getByLabel("新しいパックを作る").click();
  await page.getByLabel("パックの名前", { exact: true }).fill("のろしの仲間");
  await page.getByLabel("パックの説明", { exact: true }).fill("e2e のパック");
  await page.getByRole("button", { name: "作る", exact: true }).last().click();
  let pack;
  await until(async () => {
    pack = (await query({ kinds: [30030], authors: [me.pk] })).find((e) => e.tags.some((t) => t[0] === "title" && t[1] === "のろしの仲間"));
    return !!pack;
  }, "パック（kind 30030）が作られない", 15_000);
  const coord = `30030:${me.pk}:${pack.tags.find((t) => t[0] === "d")[1]}`;
  await until(
    async () => (await query({ kinds: [10030], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "a" && t[1] === coord)),
    "作ったパックが、自分の一覧（kind 10030）に入らない",
    15_000,
  );
  // 開いた画面で絵文字を足す
  await until(() => visible(page, "絵文字を足す"), "作ったパックの画面が開かない", 15_000);
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByLabel("絵文字の画像を選ぶ").click()]);
  await chooser.setFiles(path.join(ROOT, "assets/icon/icon-192.png"));
  await page.getByLabel("絵文字の名前").fill("my_flame");
  await page.getByText("パックに足す", { exact: true }).click();
  await until(
    async () => (await query({ kinds: [30030], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "emoji" && t[1] === "my_flame" && t[2].startsWith(`${BASE}/blossom/`))),
    "パックに絵文字が入らない",
    15_000,
  );
  await until(async () => (await page.getByLabel(":my_flame:").count()) > 0, "足した絵文字が画面に並ばない");
  await shotIf(page, "amethyst-pack-mine");
  // 名前を変える（足した絵文字は残す）
  await page.getByText("名前と説明を変える", { exact: true }).click();
  await page.getByLabel("パックの新しい名前").fill("のろしの仲間たち");
  await page.getByText("保存", { exact: true }).click();
  await until(
    async () => {
      const list = await query({ kinds: [30030], authors: [me.pk] });
      const newest = list.sort((a, b) => b.created_at - a.created_at)[0];
      return newest?.tags.some((t) => t[0] === "title" && t[1] === "のろしの仲間たち") && newest.tags.some((t) => t[0] === "emoji" && t[1] === "my_flame");
    },
    "名前を変えても届かない、または絵文字が消えた",
    15_000,
  );
  return page;
});

/** おすすめのフィードを出す DVM（NIP-90）のまね。kind 5300 の頼みを受けて、7000（途中・お金の要求）と 6300 で答える */
function fakeDvm(name, { paid = false, askMoney = false, answer = () => [] } = {}) {
  const sk = generateSecretKey();
  const d = { name, sk, pk: getPublicKey(sk), asks: [], ws: null };
  d.announce = () => publish(d, { kind: 31990, tags: [["k", "5300"], ["d", `feed-${d.pk.slice(0, 6)}`]], content: JSON.stringify({ name, about: `${name}が選びます`, ...(paid ? { amount: "1000" } : {}) }) });
  d.start = async () => {
    const ws = new WebSocket(RELAY);
    await new Promise((r) => ws.on("open", r));
    const reply = (template) => ws.send(JSON.stringify(["EVENT", finalizeEvent({ created_at: now(), content: "", ...template }, sk)]));
    ws.on("message", (data) => {
      const msg = JSON.parse(String(data));
      if (msg[0] !== "EVENT" || msg[1] !== "dvm") return;
      const req = msg[2];
      if (req.kind !== 5300 || !req.tags.some((t) => t[0] === "p" && t[1] === d.pk)) return;
      d.asks.push(req);
      const ref = [["e", req.id], ["p", req.pubkey]];
      if (askMoney) return reply({ kind: 7000, tags: [["status", "payment-required", "1000 sats ください"], ["amount", "1000000"], ...ref] });
      reply({ kind: 7000, tags: [["status", "processing", "えらんでいます"], ...ref] });
      setTimeout(() => reply({ kind: 6300, content: JSON.stringify(answer().map((id) => ["e", id, RELAY])), tags: [...ref, ["request", JSON.stringify(req)]] }), 300);
    });
    ws.send(JSON.stringify(["REQ", "dvm", { kinds: [5300], "#p": [d.pk], since: now() - 5 }]));
    d.ws = ws;
  };
  d.close = () => d.ws?.terminate();
  return d;
}

test("Amethyst・絵文字とフィード：おすすめのフィード（DVM）をホームに足すと、自分の鍵で頼み（kind 5300）、返事（6300）の投稿を DVM の順に並べる。偽物は出さず、お金の要る DVM は使わない", async () => {
  const me = user("e2e-dvm-me");
  const poster = user("e2e-dvm-poster");
  await profile(poster);
  const older = await note(poster, "おすすめのいちばん古い投稿", 300);
  const newer = await note(poster, "おすすめの新しい投稿", 30);
  const fake = forge(poster, { kind: 1, content: "にせもののおすすめ" });
  await sendRaw(fake);
  const free = fakeDvm("e2e みんなのおすすめ", { answer: () => [older.id, fake.id, newer.id] });
  const paid = fakeDvm("e2e 有料のおすすめ", { paid: true, answer: () => [newer.id] });
  const greedy = fakeDvm("e2e あとから有料", { askMoney: true });
  for (const d of [free, paid, greedy]) {
    await d.announce();
    await d.start();
  }
  try {
    const page = await open(me);
    await page.goto(`${BASE}/home-feeds`);
    await page.getByText("おすすめのフィードをさがす（DVM）", { exact: true }).click();
    await until(() => visible(page, "e2e みんなのおすすめ"), "DVM の一覧（kind 31990）が出ない", 15_000);
    await until(() => visible(page, "e2e 有料のおすすめ"), "お金の要る DVM が一覧に出ない", 15_000);
    if (!(await visible(page, "お金が要ります"))) throw new Error("お金の要る DVM に「お金が要ります」と出ない");
    await shotIf(page, "amethyst-dvm-list");
    await page.getByLabel("e2e 有料のおすすめ はお金が要るので使えません").click();
    await until(async () => page.dialogs.some((m) => m.includes("お金が要ります")), "お金の要る DVM を押しても、使えないわけを出さない");
    await page.getByLabel("e2e みんなのおすすめ をホームに足す").click();
    await page.goto(BASE);
    await until(async () => (await page.getByRole("tab", { name: "e2e みんなのおすすめ" }).count()) > 0, "ホームの上に、足した DVM のタブが出ない", 15_000);
    await until(async () => (await visible(page, "おすすめのいちばん古い投稿")) && (await visible(page, "おすすめの新しい投稿")), "DVM の返事の投稿が並ばない", 25_000);
    // 頼みは自分の鍵で署名した kind 5300（p に DVM、param user に自分）
    const asks = await query({ kinds: [5300], authors: [me.pk] });
    if (!asks.some((e) => e.tags.some((t) => t[0] === "p" && t[1] === free.pk) && e.tags.some((t) => t[0] === "param" && t[1] === "user" && t[2] === me.pk)))
      throw new Error("DVM への頼み（kind 5300）の形が違う");
    if (asks.some((e) => e.tags.some((t) => t[0] === "p" && t[1] === paid.pk))) throw new Error("お金の要る DVM に頼んだ");
    if (await visible(page, "にせもののおすすめ")) throw new Error("署名の壊れた投稿を、おすすめに並べた");
    // DVM の順（時刻の順ではない）：古い投稿が上
    const y = async (t) => (await page.getByText(t).filter({ visible: true }).first().boundingBox())?.y ?? -1;
    if (!((await y("おすすめのいちばん古い投稿")) < (await y("おすすめの新しい投稿")))) throw new Error("DVM の並び順のまま出していない");
    await shotIf(page, "amethyst-dvm-home");
    // あとからお金を求める DVM（kind 7000 の payment-required）は、払わずにやめる
    await page.goto(`${BASE}/dvm-feed/${greedy.pk}`);
    // URL から開いたとき（リンクと同じ）は、押してから頼む
    await page.getByRole("button", { name: "読み込む" }).click();
    await until(() => visible(page, "この DVM はお金が要ります"), "お金を求められても、使わないと知らせない", 20_000);
    await shotIf(page, "amethyst-dvm-paid");
    if ((await page.getByText("ホームに足す", { exact: true }).filter({ visible: true }).count()) > 0) throw new Error("お金を求めてきた DVM を、まだホームに足せる");
    return page;
  } finally {
    for (const d of [free, paid, greedy]) d.close();
  }
});

test("Amethyst・絵文字とフィード：公開のチャンネル（NIP-28）を作って書くと、別のアカウントで見つけて読み、返信できる。自分の画面で隠した発言は出さない", async () => {
  const me = user("e2e-channel-me");
  const friend = user("e2e-channel-friend");
  await profile(me);
  await profile(friend);
  const page = await open(me);
  await page.goto(`${BASE}/channels`);
  await page.getByLabel("チャンネルを作る").click();
  await page.getByLabel("チャンネルの名前", { exact: true }).fill("e2e 雑談チャンネル");
  await page.getByLabel("チャンネルの説明", { exact: true }).fill("なんでも話そう");
  await page.getByRole("button", { name: "作る", exact: true }).last().click();
  let channel;
  await until(async () => {
    channel = (await query({ kinds: [40], authors: [me.pk] }))[0];
    return !!channel;
  }, "チャンネル（kind 40）が作られない", 15_000);
  if (JSON.parse(channel.content).name !== "e2e 雑談チャンネル") throw new Error("チャンネルの名前が content に入らない");
  await until(
    async () => (await query({ kinds: [10005], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "e" && t[1] === channel.id)),
    "作ったチャンネルが、入っている一覧（kind 10005）に入らない",
    15_000,
  );
  await page.getByLabel("チャンネルに書く").fill("はじめまして");
  await page.getByLabel("発言する").click();
  let first;
  await until(async () => {
    first = (await query({ kinds: [42], authors: [me.pk] })).find((e) => e.content === "はじめまして");
    return !!first;
  }, "発言（kind 42）が届かない", 15_000);
  if (!first.tags.some((t) => t[0] === "e" && t[1] === channel.id && t[3] === "root")) throw new Error("発言に、チャンネルを指す root の e タグがない");
  // 別のアカウントで見つけて読む
  const other = await open(friend);
  await other.goto(`${BASE}/channels`);
  await other.getByRole("tab", { name: "新しい" }).click();
  await until(() => visible(other, "e2e 雑談チャンネル"), "別のアカウントの「新しい」にチャンネルが出ない", 15_000);
  await shotIf(other, "amethyst-channels-list");
  await other.getByLabel(/^チャンネル e2e 雑談チャンネル/).first().click();
  await until(() => visible(other, "はじめまして"), "別のアカウントで、チャンネルの発言が読めない", 15_000);
  await other.getByLabel("返信する").first().click();
  await other.getByLabel("チャンネルに書く").fill("よろしくね");
  await other.getByLabel("発言する").click();
  let answer;
  await until(async () => {
    answer = (await query({ kinds: [42], authors: [friend.pk] })).find((e) => e.content === "よろしくね");
    return !!answer;
  }, "返信が届かない", 15_000);
  if (
    !answer.tags.some((t) => t[0] === "e" && t[1] === channel.id && t[3] === "root") ||
    !answer.tags.some((t) => t[0] === "e" && t[1] === first.id && t[3] === "reply") ||
    !answer.tags.some((t) => t[0] === "p" && t[1] === me.pk)
  )
    throw new Error("返信の e（root・reply）・p タグの形が違う");
  // 作った人の画面にも新しい発言が届き、返信元が出る
  await until(() => visible(page, "よろしくね"), "作った人の画面に、返信が届かない", 15_000);
  await until(() => visible(page, /↪ はじめまして/), "返信元が出ない", 10_000);
  await shotIf(page, "amethyst-channel-chat");
  // 自分の画面で隠す（kind 43）
  await page.getByLabel("発言のメニュー").first().click();
  await page.getByText("この発言を隠す（自分の画面）", { exact: true }).filter({ visible: true }).first().click();
  await until(async () => !(await visible(page, "よろしくね")), "隠した発言が消えない");
  await until(async () => (await query({ kinds: [43], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "e" && t[1] === answer.id)), "隠したこと（kind 43）が届かない", 15_000);
  return page;
});
