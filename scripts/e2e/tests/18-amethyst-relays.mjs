// Amethyst・リレー通信（つなぎ直し・断り・送り残し・用途ごとのリレー）
import { finalizeEvent, nip17 } from "nostr-tools";
import { bytesToHex } from "@noble/hashes/utils.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { EXTRA_RELAY, RELAY, configRelay, contacts, dmRelays, goInApp, log, now, open, portOf, profile, publish, query, queryAt, resubscribedSince, sendAt, sleep, startRelay, statsAt, test, until, user, visible, wrapAt } from "../harness.mjs";

test("投票：relay タグのリレーには、投票が画面に出ただけではつながず、投票したときに答えを送る", async () => {
  // 投票の relay タグは投票を作った人が決めたもの。前は投票が出ただけでつなぎ、開いた人の IP がそのリレーにわかっていた
  const url = EXTRA_RELAY(14);
  const extra = await startRelay(portOf(url));
  try {
    const me = user("e2e-pollrelay-me");
    const friend = user("e2e-pollrelay-friend");
    await profile(friend);
    await contacts(me, [friend]);
    const poll = await publish(friend, {
      kind: 1068,
      content: "どの色が好き？",
      tags: [["option", "a", "あか"], ["option", "b", "あお"], ["polltype", "singlechoice"], ["endsAt", String(now() + 3600)], ["relay", url]],
    });
    const page = await open(me);
    await until(() => visible(page, "どの色が好き？"), "投票がホームに出ない", 15_000);
    await goInApp(page, `/thread/${poll.id}`);
    await until(() => visible(page, "あお"), "投票の選択肢が出ない", 15_000);
    await sleep(3000);
    if ((await statsAt(url)).browserConnections > 0) throw new Error("投票が出ただけで、投票の relay タグのリレーにつないだ");
    await page.getByLabel(/^あお/).first().click();
    await until(
      async () => (await queryAt(url, { kinds: [1018], authors: [me.pk] })).some((r) => r.tags.some((t) => t[0] === "e" && t[1] === poll.id)),
      "投票したとき、投票の relay タグのリレーに答えを送らない",
      15_000,
    );
    await until(() => visible(page, "1 人が投票"), "投票したあと、数が出ない");
    return page;
  } finally {
    extra.kill();
  }
});

test("Amethyst・リレー通信：一時的につないだリレー（投票の relay タグ）がつなぎ直しても、そのリレーにだけ新しい分を聞き直し、新しい答えが届く", async () => {
  // NDK は socket が戻っても REQ を送り直さない。前は「使うと決めたリレー」のときだけ全部の購読を作り直し、
  // 一時的につないだリレー（フォローの人の書き込みリレー・投票の relay タグなど）は、戻っても黙って何も届かなくなっていた
  const url = EXTRA_RELAY(6);
  let extra = await startRelay(portOf(url));
  try {
    const me = user("e2e-replay-me");
    const friend = user("e2e-replay-friend");
    const voter = user("e2e-replay-voter");
    await profile(friend);
    const poll = await publish(friend, {
      kind: 1068,
      content: "どの季節が好き？",
      tags: [["option", "a", "春"], ["option", "b", "秋"], ["polltype", "singlechoice"], ["endsAt", String(now() + 3600)], ["relay", url]],
    });
    const page = await open(me);
    await goInApp(page, `/thread/${poll.id}`);
    await until(() => visible(page, "秋"), "投票の選択肢が出ない", 15_000);
    // 投票の relay タグのリレーは、出ただけではつながず、投票したあとに読む（polls.ts）
    await page.getByLabel(/^春/).first().click();
    await until(() => visible(page, "1 人が投票"), "投票したあと、数が出ない", 15_000);
    await until(async () => (await statsAt(url)).reqs >= 1, "投票したあと、投票のリレーに答えを聞きにいかない", 10_000);
    await sleep(1500);
    const mainBefore = Date.now();
    extra.kill();
    await sleep(1500);
    extra = await startRelay(portOf(url));
    // 戻ったリレーにだけ、新しい分（since 付き）を聞き直す
    await until(
      async () => (await statsAt(url)).recent.some((r) => r.filters.some((f) => f.kinds?.includes(1018) && typeof f.since === "number")),
      "つなぎ直した一時的なリレーに、続く購読を送り直さない（since 付きで）",
      20_000,
    );
    await sendAt(url, finalizeEvent({ kind: 1018, created_at: now(), content: "", tags: [["e", poll.id], ["response", "b"]] }, voter.sk));
    await until(() => visible(page, "2 人が投票"), "つなぎ直したあとの新しい答えが届かない", 15_000);
    const extraMain = await resubscribedSince(mainBefore, me.pk);
    if (process.env.E2E_TRACE) log(`      ほかのリレーに増えた REQ：${extraMain}`);
    if (extraMain > 2) throw new Error(`1 つのリレーがつなぎ直しただけで、ほかのリレーに ${extraMain} 個の REQ を送った`);
    return page;
  } finally {
    extra.kill();
  }
});

test("Amethyst・リレー通信：DM 用リレーがつなぎ直しても、ほかのリレーの購読は作り直さず、そのリレーにだけ 2 日前からを聞き直す（時刻を散らした封筒も届く）", async () => {
  const url = EXTRA_RELAY(7);
  let extra = await startRelay(portOf(url));
  try {
    const me = user("e2e-replay-dm-me");
    const friend = user("e2e-replay-dm-friend");
    await profile(friend);
    await dmRelays(me, [url]);
    const page = await open(me);
    await until(async () => (await statsAt(url)).recent.some((r) => r.filters.some((f) => f.kinds?.includes(1059))), "DM 用リレーに DM を聞きにいかない", 15_000);
    await sleep(3000);
    const before = Date.now();
    extra.kill();
    await sleep(1500);
    extra = await startRelay(portOf(url));
    await until(
      async () =>
        (await statsAt(url)).recent.some((r) => r.filters.some((f) => f.kinds?.includes(1059) && typeof f.since === "number" && f.since <= now() - 2 * 86400)),
      "つなぎ直した DM 用リレーに、2 日前からの封筒を聞き直さない",
      30_000,
    );
    // 36 時間前の時刻の封筒（NIP-59 は時刻を 2 日まで散らす）
    await sendAt(url, wrapAt(friend, me.pk, "つなぎ直したあとの、時刻を散らした DM", now(), now() - 36 * 3600));
    await sleep(4000);
    const extraMain = await resubscribedSince(before, me.pk);
    if (process.env.E2E_TRACE) log(`      ほかのリレーに増えた REQ：${extraMain}`);
    // 直す前は、通知・DM・ホームの購読を全部作り直して 3 つ以上増えていた
    if (extraMain > 1) throw new Error(`DM 用リレーがつなぎ直しただけで、ふだんのリレーに ${extraMain} 個の購読を作り直した`);
    await page.getByLabel(/^DM/).filter({ visible: true }).first().click();
    await until(() => visible(page, "e2e-replay-dm-friend"), "つなぎ直したあとに届いた、時刻を散らした DM が出ない", 15_000);
    return page;
  } finally {
    extra.kill();
  }
});

test("Amethyst・リレー通信：裏から戻ったとき、通知・DM は新しい分だけ聞き直す（300 件・500 通を読み直さない）", async () => {
  const me = user("e2e-resume-me");
  const page = await open(me);
  await until(() => visible(page, "1/1 リレー"), "リレーにつながらない");
  await sleep(2500);
  const setVis = (v) =>
    page.evaluate((state) => {
      window.__vis = state;
      if (!window.__visPatched) {
        window.__visPatched = true;
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => window.__vis });
        Object.defineProperty(document, "hidden", { configurable: true, get: () => window.__vis === "hidden" });
      }
      document.dispatchEvent(new Event("visibilitychange"));
    }, v);
  await setVis("hidden");
  await sleep(21_000);
  const startedAt = Date.now();
  await setVis("visible");
  await sleep(4000);
  const reqs = (await statsAt(RELAY)).recent.filter((r) => r.at >= startedAt);
  const mineReqs = reqs.filter((r) => r.filters.some((f) => f["#p"]?.includes(me.pk) && (f.kinds?.includes(7) || f.kinds?.includes(1059))));
  if (process.env.E2E_TRACE) log(`      戻ったときの REQ：${JSON.stringify(reqs.map((r) => r.filters))}`);
  const full = mineReqs.filter((r) => r.filters.some((f) => f["#p"]?.includes(me.pk) && f.since === undefined));
  if (full.length > 0) throw new Error(`戻ったときに、通知・DM を since なしで読み直した（${full.length} 個）`);
  if (!mineReqs.some((r) => r.filters.some((f) => f.kinds?.includes(7)))) throw new Error("戻ったときに、通知の新しい分を聞き直さない");
  return page;
});

test("Amethyst・リレー通信：auth-required で断られた購読は、認証が済んだらそのリレーにだけ送り直す（NIP-29 の部屋）", async () => {
  const me = user("e2e-closed-auth-me");
  const host = user("e2e-closed-auth-host");
  const friend = user("e2e-closed-auth-friend");
  await profile(friend);
  await publish(host, { kind: 39000, content: "", tags: [["d", "authroom"], ["name", "認証の部屋"], ["about", "認証が要る部屋"], ["public"], ["open"]] });
  await publish(host, { kind: 39002, content: "", tags: [["d", "authroom"], ["p", friend.pk]] });
  await publish(friend, { kind: 9, content: "認証したら読める発言", tags: [["h", "authroom"]] });
  await configRelay({ authKinds: [9] });
  try {
    const page = await open(me);
    await goInApp(page, "/groups");
    await until(() => visible(page, "認証の部屋"), "部屋の一覧に部屋が出ない", 15_000);
    await page.getByLabel("部屋 認証の部屋").click();
    await until(() => visible(page, "認証したら読める発言"), "auth-required で断られたあと、認証しても部屋の発言が出ない", 20_000);
    // 認証のあとに来た新しい発言は、続く購読でしか届かない（ほかの読み込みに混ざって届いたのではないことを確かめる）
    await sleep(2000);
    await publish(friend, { kind: 9, content: "認証のあとの新しい発言", tags: [["h", "authroom"]] });
    await until(() => visible(page, "認証のあとの新しい発言"), "auth-required で断られた続く購読が、認証のあとも戻らない（新しい発言が届かない）", 15_000);
    return page;
  } finally {
    await configRelay(null);
  }
});

test("Amethyst・リレー通信：rate-limited で断られた通知の購読は、間をあけて送り直し、あとのいいねが届く", async () => {
  const me = user("e2e-closed-rate-me");
  const friend = user("e2e-closed-rate-friend");
  await profile(friend);
  // いいねの先は、どこにも出ていない投稿（ほかの読み込み（反応の数など）に混ざって届かないように）
  const mine = { id: bytesToHex(sha256(new TextEncoder().encode(`not-shown-${Date.now()}`))) };
  const refusedBefore = (await statsAt(RELAY)).refused;
  // 通知の購読（自分宛ての反応を 300 件）だけを断る
  await configRelay({ closeNext: [{ match: { "#p": [me.pk], kinds: [7], limit: 300 }, reason: "rate-limited: slow down", count: 1 }] });
  try {
    const page = await open(me);
    await until(async () => (await statsAt(RELAY)).refused > refusedBefore, "通知の購読が断られない（テストの準備）", 10_000);
    await sleep(6000);
    await publish(friend, { kind: 7, content: "+", tags: [["e", mine.id], ["p", me.pk]] });
    await page.getByLabel(/^通知/).filter({ visible: true }).first().click();
    await until(() => visible(page, "e2e-closed-rate-friend"), "rate-limited で断られたあと、通知の購読が戻らない（いいねが届かない）", 15_000);
    if (process.env.E2E_TRACE)
      log(`      自分宛ての REQ：${JSON.stringify((await statsAt(RELAY)).recent.filter((r) => r.filters.some((f) => f["#p"]?.includes(me.pk) || f.kinds?.includes(7))).map((r) => [r.subId, r.at % 100000, r.filters]))}`);
    // 重さの記録に、リレーごとの断りのわけが出る
    await until(
      async () => /リレーの断り: [^\n]*rate-limited=1/.test(await page.evaluate(() => globalThis.__noroshiDiagnostics?.() ?? "")),
      "重さの記録に、リレーの断りのわけ（rate-limited）が出ない",
      15_000,
    );
    return page;
  } finally {
    await configRelay(null);
  }
});

test("Amethyst・リレー通信：送るときにつながらなかったリレーにも、つながったら送る（送り残し）", async () => {
  const url = EXTRA_RELAY(8);
  let extra = null;
  try {
    const me = user("e2e-owed-me");
    const peer = user("e2e-owed-peer");
    await profile(peer);
    await dmRelays(peer, [RELAY, url]);
    const page = await open(me);
    await goInApp(page, `/dm/${peer.pk}`);
    await page.getByLabel("メッセージ", { exact: true }).fill("送り残しの DM");
    await page.getByLabel("送信", { exact: true }).click();
    await until(
      async () => (await query({ kinds: [1059], "#p": [peer.pk] })).some((w) => nip17.unwrapEvent(w, peer.sk).content === "送り残しの DM"),
      "1 つ目のリレーに届かない",
      20_000,
    );
    // 2 つ目のリレーの返事を待ちきってから（20 秒）、リレーを立てる
    await sleep(22_000);
    extra = await startRelay(portOf(url));
    await until(
      async () => (await queryAt(url, { kinds: [1059], "#p": [peer.pk] })).some((w) => nip17.unwrapEvent(w, peer.sk).content === "送り残しの DM"),
      "あとからつながったリレーに、送り残した DM を送らない",
      45_000,
    );
    return page;
  } finally {
    extra?.kill();
  }
});
