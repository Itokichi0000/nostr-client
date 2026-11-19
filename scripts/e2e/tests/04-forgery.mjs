// 偽物への守り：偽の署名のフォロー一覧・投稿・Zap の受領・プロフィール、同じ id の写し、署名だけ壊した写し
import { fakeBolt11 } from "../../fake-bolt11.mjs";
import { finalizeEvent, generateSecretKey, nip17, nip19 } from "nostr-tools";
import { AUTH_RELAY, BASE, DEAD_RELAY, EXTRA_RELAY, configRelay, contacts, dmRelays, forge, goInApp, note, now, open, portOf, profile, publish, query, sendRaw, sleep, startRelay, test, until, user, visible, withAuth } from "../harness.mjs";

test("フォローの一覧は、返事の遅いリレーを待たずに送り終わる（続けて 2 人フォローしても待たされない）", async () => {
  const me = user("e2e-fastlist-me");
  const a = user("e2e-fastlist-a");
  const b = user("e2e-fastlist-b");
  await Promise.all([profile(a), profile(b)]);
  await contacts(me, []);
  // 自分の DM 用リレーは、返事に 6 秒かかる（遠い・混んでいる公開リレーのまね）。DM を読むためにつないでいるリレーで、
  // 前の送り方（NDK の publish）は、つながっているリレー全部にフォロー一覧を送り、その返事を待っていた
  const slowUrl = EXTRA_RELAY(15);
  const slow = await startRelay(portOf(slowUrl), { LATENCY: "6000" });
  try {
    await dmRelays(me, [slowUrl]);
    const page = await open(me);
    await page.goto(`${BASE}/user/${a.pk}`);
    await until(() => visible(page, "e2e-fastlist-a"), "プロフィールが開かない");
    // DM 用リレーにつながるのを待つ
    await sleep(2500);
    const t0 = Date.now();
    await page.getByText("フォロー", { exact: true }).filter({ visible: true }).last().click();
    await goInApp(page, `/user/${b.pk}`);
    await until(() => visible(page, "e2e-fastlist-b"), "2 人目のプロフィールが開かない");
    await page.getByText("フォロー", { exact: true }).filter({ visible: true }).last().click();
    // 2 人目のフォローは 1 人目の送信が終わるのを待つ。前は 1 人目が DM 用リレーの返事（6 秒）を待っていた
    await until(
      async () => (await query({ kinds: [3], authors: [me.pk] })).some((e) => [a.pk, b.pk].every((pk) => e.tags.some((t) => t[1] === pk))),
      "続けて 2 人をフォローできない",
      15_000,
    );
    const took = Date.now() - t0;
    if (took > 5000) throw new Error(`返事の遅いリレーを待ってから送り終わっていた（${took}ms）`);
    return page;
  } finally {
    slow.kill();
  }
});

test("偽の署名のフォロー一覧を信じず、本物を土台にフォローする", async () => {
  const me = user("e2e-forge-me");
  const friend = user("e2e-forge-friend");
  const old = user("e2e-forge-old");
  const attacker = user("e2e-forge-attacker");
  await Promise.all([profile(friend), profile(old)]);
  // 本物のフォロー一覧（old をフォロー）と、そのあとの時刻の偽物（attacker だけをフォロー）
  await publish(me, { kind: 3, created_at: now() - 100, tags: [["p", old.pk]] });
  await sendRaw(forge(me, { kind: 3, created_at: now() - 10, tags: [["p", attacker.pk]] }));
  const page = await open(me);
  await page.goto(`${BASE}/user/${friend.pk}`);
  await until(() => visible(page, "e2e-forge-friend"), "プロフィールが開かない");
  await page.getByText("フォロー", { exact: true }).filter({ visible: true }).last().click();
  await until(async () => (await query({ kinds: [3], authors: [me.pk] })).some((e) => e.tags.some((t) => t[1] === friend.pk)), "フォローできない", 15_000);
  const latest = (await query({ kinds: [3], authors: [me.pk] })).sort((a, b) => b.created_at - a.created_at)[0];
  const people = latest.tags.filter((t) => t[0] === "p").map((t) => t[1]);
  if (people.includes(attacker.pk)) throw new Error("偽の一覧を土台にして、知らない人をフォローした");
  if (!people.includes(old.pk)) throw new Error("本物の一覧にいた人が消えた");
  return page;
});

test("偽の署名の投稿は、タイムラインに残らない", async () => {
  const me = user("e2e-forge2-me");
  const friend = user("e2e-forge2-friend");
  await profile(friend);
  await note(friend, "本物の投稿", 120);
  await sendRaw(forge(friend, { kind: 1, created_at: now() - 60, content: "偽物の投稿" }));
  await contacts(me, [friend]);
  const page = await open(me);
  await until(() => visible(page, "本物の投稿"), "本物の投稿が出ない", 15_000);
  await sleep(2500);
  if (await visible(page, "偽物の投稿")) throw new Error("署名の偽物がタイムラインに出ている");
  return page;
});

test("偽の Zap の受領（中のリクエストの署名が別人）は、通知に出ない", async () => {
  const me = user("e2e-fakezap-me");
  const fan = user("e2e-fakezap-fan");
  const liar = user("e2e-fakezap-liar");
  await Promise.all([profile(fan), profile(liar)]);
  const mine = await note(me, "Zap してね", 120);
  const page = await open(me);
  await sleep(2000);
  // fan からに見せかけた、署名の合わないリクエストを中に入れた受領
  const fake = forge(fan, { kind: 9734, tags: [["p", me.pk], ["e", mine.id], ["amount", "1000000000"]] });
  await publish(liar, { kind: 9735, tags: [["p", me.pk], ["e", mine.id], ["bolt11", fakeBolt11(1_000_000)], ["description", JSON.stringify(fake)]] });
  // 本物の小さな Zap（これは出る）
  const real = finalizeEvent({ kind: 9734, created_at: now(), content: "本物", tags: [["p", me.pk], ["e", mine.id], ["amount", "21000"]] }, fan.sk);
  await publish(liar, { kind: 9735, tags: [["p", me.pk], ["e", mine.id], ["bolt11", fakeBolt11(21)], ["description", JSON.stringify(real)]] });
  await page.getByLabel(/^通知/).filter({ visible: true }).first().click();
  await until(() => visible(page, "21 sats"), "本物の Zap が通知に出ない", 15_000);
  if (await visible(page, "1,000,000 sats")) throw new Error("偽の Zap の受領が通知に出ている");
  return page;
});

test("本物のイベントの id のまま中身を差し替えた偽物（なりすまし）は、タイムラインに出ない", async () => {
  const me = user("e2e-sameid-me");
  const friend = user("e2e-sameid-friend");
  const attacker = user("e2e-sameid-attacker");
  await profile(friend);
  // 攻撃する人の本物のプロフィール。アプリが読んで署名を確かめると、NDK はこの id を「確かめ済み」と覚える
  const real = await publish(attacker, { kind: 0, created_at: now() - 3600, content: JSON.stringify({ name: "e2e-sameid-attacker" }) });
  await note(friend, "友だちの本物の投稿", 120);
  await note(attacker, "攻撃する人のふつうの投稿", 100);
  await contacts(me, [friend, attacker]);
  const page = await open(me);
  await until(() => visible(page, "友だちの本物の投稿"), "本物の投稿が出ない", 15_000);
  await until(() => visible(page, "e2e-sameid-attacker"), "攻撃する人の名前が読み込まれない", 15_000);
  await sleep(1000);
  // id と署名は本物のプロフィールのまま、友だちが書いた投稿のふりをする
  await sendRaw({ ...real, kind: 1, pubkey: friend.pk, created_at: now() - 60, tags: [], content: "なりすましの投稿" });
  // 開いたまま（NDK が id を覚えているうちに）友だちのページへ。リレーは本物の投稿と一緒に偽物も返す
  await page.getByText("e2e-sameid-friend").filter({ visible: true }).first().click();
  await until(async () => page.url().includes("/user/"), "友だちのページに移らない", 10_000);
  await until(() => visible(page, "友だちの本物の投稿"), "友だちのページが開かない", 15_000);
  await sleep(2500);
  if (await visible(page, "なりすましの投稿")) throw new Error("id を使い回したなりすましの投稿が出ている");
  return page;
});

test("本物の投稿の署名だけ壊した写しが届いても、本物は消えない", async () => {
  const me = user("e2e-badcopy-me");
  const friend = user("e2e-badcopy-friend");
  await profile(friend);
  const real = await note(friend, "消されたくない投稿", 120);
  await contacts(me, [friend]);
  const page = await open(me);
  await until(() => visible(page, "消されたくない投稿"), "本物の投稿が出ない", 15_000);
  await sleep(1500);
  const garbage = finalizeEvent({ kind: 1, created_at: now(), content: "x", tags: [] }, generateSecretKey()).sig;
  await sendRaw({ ...real, sig: garbage });
  // 友だちのページを開くと、リレーは本物と署名だけ壊した写しの両方を返す
  await page.getByText("e2e-badcopy-friend").filter({ visible: true }).first().click();
  await until(async () => page.url().includes("/user/"), "友だちのページに移らない", 10_000);
  await sleep(3000);
  if (!(await visible(page, "消されたくない投稿"))) throw new Error("署名だけ壊した写しで、本物の投稿が消えた");
  return page;
});

test("自分の一覧：偽の署名の新しいフォロー一覧・ミュート一覧が届いても、本物の一覧でホームを出す", async () => {
  // NDK のセッション（@nostr-dev-kit/react）は、自分の一覧のいちばん新しいものを署名を見ずに使っていた。
  // 偽のフォロー一覧で知らない人が「フォローしている人」になり、偽のミュート一覧で本物のミュートが外れていた
  const me = user("e2e-sesslist-me");
  const friend = user("e2e-sesslist-friend");
  const noisy = user("e2e-sesslist-noisy");
  const attacker = user("e2e-sesslist-attacker");
  await Promise.all([profile(friend), profile(noisy), profile(attacker)]);
  await note(friend, "本物のフォローの人の投稿", 300);
  await note(noisy, "ミュートした人の投稿", 290);
  await note(attacker, "偽の一覧の人の投稿", 280);
  await publish(me, { kind: 3, created_at: now() - 100, tags: [["p", friend.pk], ["p", noisy.pk]] });
  await publish(me, { kind: 10000, created_at: now() - 100, tags: [["p", noisy.pk]] });
  await sendRaw(forge(me, { kind: 3, created_at: now() - 10, tags: [["p", attacker.pk]] }));
  await sendRaw(forge(me, { kind: 10000, created_at: now() - 10, tags: [] }));
  const page = await open(me);
  await until(() => visible(page, "本物のフォローの人の投稿"), "本物のフォロー一覧の人の投稿がホームに出ない（偽の一覧を使った）", 15_000);
  await sleep(2500);
  if (await visible(page, "偽の一覧の人の投稿")) throw new Error("偽の署名のフォロー一覧の人の投稿をホームに出した");
  if (await visible(page, "ミュートした人の投稿")) throw new Error("偽の署名のミュート一覧で、本物のミュートが外れた");
  return page;
});

/** スレッドの確かめ：自分の投稿・本物の返信・なりすましの返信（署名の偽物） */
async function forgedThread(tag) {
  const me = user(`e2e-${tag}-me`);
  const friend = user(`e2e-${tag}-friend`);
  await profile(friend);
  const root = await note(me, `スレッドの元（${tag}）`, 300);
  await publish(friend, { kind: 1, created_at: now() - 200, content: `本物の返信（${tag}）`, tags: [["e", root.id, "", "root"], ["p", me.pk]] });
  await sendRaw(forge(friend, { kind: 1, created_at: now() - 100, content: `なりすましの返信（${tag}）`, tags: [["e", root.id, "", "root"], ["p", me.pk]] }));
  return { me, friend, root };
}

test("スレッド：署名の正しくない返信（なりすまし）は出さない", async () => {
  const { me, root } = await forgedThread("tforge");
  const page = await open(me);
  await page.goto(`${BASE}/thread/${root.id}`);
  await until(() => visible(page, "本物の返信（tforge）"), "スレッドに本物の返信が出ない", 15_000);
  await sleep(2500);
  if (await visible(page, "なりすましの返信（tforge）")) throw new Error("署名の正しくない返信を、スレッドに出した");
  return page;
});

test("会話マップ：署名の正しくない返信（なりすまし）は木に入れない", async () => {
  const { me, root } = await forgedThread("mforge");
  const page = await open(me);
  await page.goto(`${BASE}/map/${root.id}`);
  await until(async () => (await page.getByLabel(/本物の返信（mforge）/).count()) > 0, "会話マップに本物の返信が出ない", 15_000);
  await sleep(2500);
  if ((await page.getByLabel(/なりすましの返信（mforge）/).count()) > 0) throw new Error("署名の正しくない返信を、会話マップに出した");
  return page;
});

test("反応した人：署名の正しくないいいね・リポスト（なりすまし）は一覧に出さない", async () => {
  const me = user("e2e-rforge-me");
  const fan = user("e2e-rforge-fan");
  const fake = user("e2e-rforge-fake");
  await Promise.all([profile(fan), profile(fake)]);
  const mine = await note(me, "反応した人の確かめ", 300);
  await publish(fan, { kind: 7, created_at: now() - 200, content: "+", tags: [["e", mine.id], ["p", me.pk]] });
  await sendRaw(forge(fake, { kind: 7, created_at: now() - 100, content: "+", tags: [["e", mine.id], ["p", me.pk]] }));
  await sendRaw(forge(fake, { kind: 6, created_at: now() - 90, content: "", tags: [["e", mine.id], ["p", me.pk]] }));
  const page = await open(me);
  await page.goto(`${BASE}/reactions/${mine.id}`);
  await until(() => visible(page, "e2e-rforge-fan"), "本物のいいねの人が出ない", 15_000);
  await sleep(2500);
  if (await visible(page, "e2e-rforge-fake")) throw new Error("署名の正しくないいいねの人を、反応した人に出した");
  await page.getByText(/^リポスト/).filter({ visible: true }).first().click();
  await sleep(2000);
  if (await visible(page, "e2e-rforge-fake")) throw new Error("署名の正しくないリポストの人を、反応した人に出した");
  return page;
});

test("押した人の顔：署名の正しくないリアクション（なりすまし）のカスタム絵文字の絵は使わない", async () => {
  // 反応の数は署名を確かめずに数える（stats.ts）。前は押した人の顔・名前とカスタム絵文字の画像まで、そのまま出していた
  const me = user("e2e-faceforge-me");
  const author = user("e2e-faceforge-author");
  const fan = user("e2e-faceforge-fan");
  const fake = user("e2e-faceforge-fake");
  await Promise.all([profile(author), profile(fan), profile(fake)]);
  await contacts(me, [author]);
  const post = await note(author, "押した人の顔の確かめ", 300);
  await publish(fan, { kind: 7, created_at: now() - 200, content: "🔥", tags: [["e", post.id], ["p", author.pk]] });
  await publish(fan, { kind: 7, created_at: now() - 190, content: ":okok:", tags: [["e", post.id], ["p", author.pk], ["emoji", "okok", `${BASE}/e2e/icon-192.png`]] });
  await sendRaw(forge(fake, { kind: 7, created_at: now() - 100, content: "🔥", tags: [["e", post.id], ["p", author.pk]] }));
  await sendRaw(forge(fake, { kind: 7, created_at: now() - 90, content: ":evil:", tags: [["e", post.id], ["p", author.pk], ["emoji", "evil", `${BASE}/e2e/icon-512.png`]] }));
  const page = await open(me);
  await until(() => visible(page, "押した人の顔の確かめ"), "投稿がホームに出ない", 15_000);
  // 本物のカスタム絵文字は、確かめたあとに絵で出る。偽物のカスタム絵文字の絵は使わない
  await until(async () => (await page.locator('img[src*="/e2e/icon-192"]').count()) > 0, "本物のカスタム絵文字の絵が出ない", 15_000);
  await sleep(2000);
  if ((await page.locator('img[src*="/e2e/icon-512"]').count()) > 0) throw new Error("署名の正しくないリアクションの、カスタム絵文字の絵を使った");
  return page;
});

test("請求書の QR：とても長い請求書の文字を含む投稿でもエラーの画面にならず、ふつうの長さなら QR が出る", async () => {
  // QR にできる長さには上限がある（2,300 文字ほど）。前は長い請求書の QR を出そうとして、アプリ全体がエラーの画面になっていた
  const me = user("e2e-longpr-me");
  const author = user("e2e-longpr-author");
  await profile(author);
  const long = await note(author, `長い請求書の文字 lnbc210n1${"q".repeat(2600)}`, 120);
  const fine = await note(author, `ふつうの請求書の文字 lnbc210n1${"q".repeat(1900)}`, 60);
  const page = await open(me);
  await page.goto(`${BASE}/thread/${long.id}`);
  await until(() => visible(page, /長い請求書の文字/), "長い請求書の文字の投稿が出ない", 15_000);
  const qr = () => page.getByLabel("請求書の QR コードを出す").filter({ visible: true });
  if ((await qr().count()) > 0) {
    await qr().first().click();
    await sleep(1500);
  }
  if (await visible(page, "アプリの中でエラーが起きました")) throw new Error("長い請求書の文字で、エラーの画面になった");
  await page.goto(`${BASE}/thread/${fine.id}`);
  await until(async () => (await qr().count()) > 0, "ふつうの長さの請求書に QR のボタンが出ない", 15_000);
  await qr().first().click();
  await until(() => visible(page, /ほかの端末のウォレットで読み取って払えます/), "請求書の QR が出ない");
  if (await visible(page, "アプリの中でエラーが起きました")) throw new Error("請求書の QR を出したら、エラーの画面になった");
  return page;
});

test("引用：一度画面に出た偽の署名の投稿を、ほかの人の引用の中に本人の投稿として出さない", async () => {
  const me = user("e2e-qforge-me");
  const friend = user("e2e-qforge-friend");
  const quoter = user("e2e-qforge-quoter");
  await Promise.all([profile(friend), profile(quoter)]);
  await note(friend, "友だちの本物の投稿（引用の確かめ）", 200);
  const fake = forge(friend, { kind: 1, created_at: now() - 60, content: "なりすましの引用元の本文" });
  await sendRaw(fake);
  await contacts(me, [friend, quoter]);
  const page = await open(me);
  await until(() => visible(page, "友だちの本物の投稿（引用の確かめ）"), "本物の投稿が出ない", 15_000);
  // 偽物は一覧に一度描かれてから、確かめて隠れる（そのときメモリに覚えたものを、引用に使わない）
  await sleep(2500);
  await publish(quoter, { kind: 1, content: `これ見て nostr:${nip19.noteEncode(fake.id)}`, tags: [["q", fake.id]] });
  await until(() => visible(page, "これ見て"), "引用した投稿が出ない", 15_000);
  await sleep(2500);
  if (await visible(page, "なりすましの引用元の本文")) throw new Error("偽の署名の投稿を、引用の中に本人の投稿として出した");
  return page;
});

test("DM：相手の偽の署名の新しい DM 用リレー一覧を使わず、本物の一覧のリレーへ送る", async () => {
  const me = user("e2e-dmforge-me");
  const peer = user("e2e-dmforge-peer");
  await profile(peer);
  await publish(peer, { kind: 10050, created_at: now() - 100, tags: [["relay", AUTH_RELAY]] });
  // あとの時刻の偽物（だれも待っていないリレー）。前は偽物を見て「一覧がない人」にし、代わりのリレーへ送っていた
  await sendRaw(forge(peer, { kind: 10050, created_at: now() - 10, tags: [["relay", DEAD_RELAY]] }));
  const page = await open(me);
  await page.goto(`${BASE}/dm/${peer.pk}`);
  await page.getByLabel("メッセージ", { exact: true }).fill("本物の一覧のリレーへ");
  await page.getByLabel("送信", { exact: true }).click();
  await until(
    () =>
      withAuth(peer, async (r) =>
        (await r.query({ kinds: [1059], "#p": [peer.pk] })).some((w) => nip17.unwrapEvent(w, peer.sk).content === "本物の一覧のリレーへ"),
      ),
    "相手の本物の DM 用リレーに DM が届かない（偽の一覧を信じた）",
    20_000,
  );
  return page;
});

/** 署名だけ壊した写し（同じ id・同じ中身） */
const brokenCopy = (event) => ({ ...event, sig: finalizeEvent({ kind: 1, created_at: now(), content: "x", tags: [] }, generateSecretKey()).sig });

test("署名だけ壊した写しが本物より先に届いても、本物の投稿はホームに出る", async () => {
  const me = user("e2e-copyfirst-me");
  const friend = user("e2e-copyfirst-friend");
  await profile(friend);
  const real = await note(friend, "先に偽の写しが届く投稿", 120);
  await contacts(me, [friend]);
  await sendRaw(brokenCopy(real));
  // テスト用リレーは、同じ id の写しを本物より先に配る（ほかのリレーが先に偽の写しを届けたのと同じ形）
  await configRelay({ fakesFirst: true });
  try {
    const page = await open(me);
    await until(() => visible(page, "先に偽の写しが届く投稿"), "偽の写しが先に届いた本物の投稿が、ホームに出ない", 15_000);
    return page;
  } finally {
    await configRelay(null);
  }
});

test("署名だけ壊した写しが本物より先に届いても、本物の返信は通知に出る", async () => {
  const me = user("e2e-copyfirst2-me");
  const friend = user("e2e-copyfirst2-friend");
  await profile(friend);
  const mine = await note(me, "写しの確かめの元", 300);
  const reply = await publish(friend, { kind: 1, created_at: now() - 100, content: "先に偽の写しが届く返信", tags: [["e", mine.id, "", "root"], ["p", me.pk]] });
  await sendRaw(brokenCopy(reply));
  await configRelay({ fakesFirst: true });
  try {
    const page = await open(me);
    await page.goto(`${BASE}/alerts`);
    await until(() => visible(page, "先に偽の写しが届く返信"), "偽の写しが先に届いた本物の返信が、通知に出ない", 15_000);
    return page;
  } finally {
    await configRelay(null);
  }
});

test("偽の署名を 3 つ送ってきたリレーは切る（同じ偽物を何度数えても 1 つ）", async () => {
  const me = user("e2e-forger-me");
  const friend = user("e2e-forger-friend");
  await profile(friend);
  await contacts(me, [friend]);
  // 1 つ目の偽物はホーム・のろし・プロフィールの購読がそれぞれ受け取るが、1 つと数える（上の「署名だけ壊した写し」で切らないことを確かめている）
  for (let i = 0; i < 3; i++) await sendRaw(forge(friend, { kind: 1, created_at: now() - 60 - i, content: `偽物 ${i} ${BASE}/e2e/icon-192.png` }));
  const page = await open(me);
  await until(() => visible(page, "偽の署名のイベントを送ってきたので"), "偽物を 3 つ送ってきたリレーを切らない", 15_000);
  return page;
});

test("Zap の受領：同じリクエストを包み直した受領は 1 回だけ、請求書のない受領は出さない", async () => {
  const me = user("e2e-zapdup-me");
  const fan = user("e2e-zapdup-fan");
  await profile(fan);
  const mine = await note(me, "Zap してね", 120);
  // 花火の札にも額が出るので、通知の一覧だけで数えられるよう花火は止める
  const page = await open(me, { prefs: { zapFireworks: false } });
  await sleep(2000);
  const request = finalizeEvent({ kind: 9734, created_at: now(), content: "一度だけ", tags: [["p", me.pk], ["e", mine.id], ["amount", "777000"]] }, fan.sk);
  const receipt = (extra = []) => publish(fan, { kind: 9735, tags: [["p", me.pk], ["e", mine.id], ...extra, ["description", JSON.stringify(request)]] });
  await receipt([["bolt11", fakeBolt11(777)]]);
  await receipt([["bolt11", fakeBolt11(777)], ["x", "包み直し"]]);
  // 請求書のない受領（中のリクエストの amount だけで額を決めさせない）
  const big = finalizeEvent({ kind: 9734, created_at: now(), content: "", tags: [["p", me.pk], ["e", mine.id], ["amount", "999000000"]] }, fan.sk);
  await publish(fan, { kind: 9735, tags: [["p", me.pk], ["e", mine.id], ["description", JSON.stringify(big)]] });
  await page.getByLabel(/^通知/).filter({ visible: true }).first().click();
  await until(() => visible(page, "777 sats"), "Zap が通知に出ない", 15_000);
  await sleep(1500);
  const shown = await page.getByText("777 sats").filter({ visible: true }).count();
  if (shown !== 1) throw new Error(`同じ Zap が ${shown} 回出ている`);
  if (await visible(page, "999,000 sats")) throw new Error("請求書のない受領が通知に出ている");
  return page;
});
