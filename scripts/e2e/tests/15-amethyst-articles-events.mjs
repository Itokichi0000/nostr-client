// Amethyst・記事と予定（NIP-52 の予定を作る・NIP-23 の記事を書く・NIP-84 のハイライト・NIP-7D の話題）
import path from "node:path";
import { nip19 } from "nostr-tools";
import { BASE, RELAY, contacts, now, open, profile, publish, query, sleep, test, until, user, visible } from "../harness.mjs";

test("Amethyst・記事と予定：予定を作ると kind 31923（日本時間・D）が届いて一覧に出て、参加にすると 1 時間前に「通知」で知らせる", async () => {
  const me = user("e2e-cal-make-me");
  await profile(me);
  const page = await open(me, { clock: true });
  await page.goto(`${BASE}/events`);
  await page.getByRole("button", { name: "予定を作る" }).first().click();
  await page.getByLabel("予定の名前").fill("e2e 勉強会");
  await page.getByLabel("予定の場所").fill("駅前のカフェ");
  await page.getByLabel("予定の説明").fill("持ち物はノートです");
  await page.getByLabel("予定のハッシュタグ").fill("#勉強会");
  // はじめは明日の 19 時（日本時間）。1 時間後にして 20 時に（終わりも同じだけ動く）
  await page.getByLabel("始まりの時を後にする").click();
  await until(() => visible(page, "20 時"), "始まりの時が動かない");
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "event-new.png"), fullPage: true });
  await page.getByRole("button", { name: "予定を出す" }).click();
  let ev;
  await until(
    async () => {
      ev = (await query({ kinds: [31923], authors: [me.pk] })).find((e) => e.tags.some((t) => t[0] === "title" && t[1] === "e2e 勉強会"));
      return !!ev;
    },
    "予定（kind 31923）が届かない",
    15_000,
  );
  const tag = (n) => ev.tags.find((t) => t[0] === n)?.[1];
  const jst = new Date(Date.now() + 9 * 3600_000);
  const want = Date.UTC(jst.getUTCFullYear(), jst.getUTCMonth(), jst.getUTCDate() + 1, 20 - 9, 0) / 1000;
  if (Number(tag("start")) !== want) throw new Error(`始まりが明日の 20 時（日本時間）でない：${tag("start")} / ${want}`);
  if (Number(tag("end")) !== want + 2 * 3600) throw new Error(`終わりが 2 時間後でない：${tag("end")}`);
  if (tag("start_tzid") !== "Asia/Tokyo") throw new Error("start_tzid が Asia/Tokyo でない");
  if (tag("D") !== String(Math.floor(want / 86400))) throw new Error(`日の番号（D）が合わない：${tag("D")}`);
  if (tag("location") !== "駅前のカフェ" || tag("t") !== "勉強会" || ev.content !== "持ち物はノートです") throw new Error("場所・タグ・説明が入っていない");
  // タイムラインへのお知らせ（予定のカードが付く naddr）
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content.includes("予定を作りました") && e.content.includes("nostr:naddr1")), "タイムラインへのお知らせが届かない", 15_000);
  // くわしい画面が開き、参加にすると 1 時間前に知らせる
  await until(() => visible(page, "まだ参加の返事はありません"), "予定のくわしい画面が開かない", 15_000);
  await page.getByLabel("参加と返事する").filter({ visible: true }).first().click();
  await until(
    async () => (await query({ kinds: [31925], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "status" && t[1] === "accepted")),
    "参加の返事（kind 31925）が上がらない",
    15_000,
  );
  await until(() => visible(page, /に知らせます$/), "参加にしても、知らせる時刻を出さない");
  await until(() => visible(page, "参加（1 人）"), "参加する人の一覧に自分が出ない", 15_000);
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "event-detail.png") });
  // 一覧に出て、参加の人数も出る
  await page.goto(`${BASE}/events`);
  await until(() => visible(page, "e2e 勉強会"), "作った予定が「イベント」に出ない", 15_000);
  await until(() => visible(page, "1 人が参加"), "一覧に参加の人数が出ない", 15_000);
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "events.png") });
  // 1 時間前になると「通知」に出る
  await page.goto(`${BASE}/alerts`);
  await until(() => page.getByLabel(/^あとで知らせる投稿 1 件/).isVisible(), "始まる前の知らせが待っている一覧に入らない", 15_000);
  if (await visible(page, "もうすぐ始まります")) throw new Error("時刻の前に知らせた");
  await page.clock.setSystemTime((want - 3600 + 30) * 1000);
  await page.clock.runFor(61_000);
  await until(() => visible(page, /もうすぐ始まります：e2e 勉強会/), "1 時間前になっても「通知」に出ない", 15_000);
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "event-reminder.png") });
  return page;
});

test("Amethyst・記事と予定：自分の予定を書き直すと同じ d の新しい版（招いた人は残る）、取り消すと kind 5 が届いて一覧から消える", async () => {
  const me = user("e2e-cal-edit-me");
  const friend = user("e2e-cal-edit-friend");
  await profile(me);
  await profile(friend);
  // 分の単位の時刻（書き直す画面は分まで選ぶ）
  const start = Math.floor((now() + 3 * 86400) / 60) * 60;
  await publish(me, {
    kind: 31923,
    created_at: now() - 60,
    content: "はじめの説明",
    tags: [["d", "e2e-edit"], ["title", "書き直す前の予定"], ["start", String(start)], ["start_tzid", "Asia/Tokyo"], ["p", friend.pk]],
  });
  const naddr = nip19.naddrEncode({ kind: 31923, pubkey: me.pk, identifier: "e2e-edit" });
  const page = await open(me);
  await page.goto(`${BASE}/event/${naddr}`);
  await until(() => visible(page, "書き直す前の予定"), "予定のくわしい画面が開かない", 15_000);
  await page.getByRole("button", { name: "書き直す" }).click();
  await until(async () => (await page.getByLabel("予定の名前").inputValue().catch(() => "")) === "書き直す前の予定", "書き直す画面に、前の中身が入らない", 15_000);
  await page.getByLabel("予定の名前").fill("書き直した予定");
  await page.getByRole("button", { name: "書き直して出す" }).click();
  let latest;
  await until(
    async () => {
      const list = (await query({ kinds: [31923], authors: [me.pk], "#d": ["e2e-edit"] })).sort((a, b) => b.created_at - a.created_at);
      latest = list[0];
      return list.length >= 2 && latest.tags.some((t) => t[0] === "title" && t[1] === "書き直した予定");
    },
    "書き直した版（同じ d）が届かない",
    15_000,
  );
  if (!latest.tags.some((t) => t[0] === "p" && t[1] === friend.pk)) throw new Error("書き直したら、招いた人（p）が消えた");
  if (Number(latest.tags.find((t) => t[0] === "start")?.[1]) !== start) throw new Error("書き直しで始まりの時刻が変わった");
  await until(() => visible(page, "書き直した予定"), "書き直したあと、新しい名前で出ない", 15_000);
  await page.getByRole("button", { name: "取り消す" }).click();
  await until(
    async () => (await query({ kinds: [5], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "a" && t[1] === `31923:${me.pk}:e2e-edit`)),
    "取り消し（kind 5 の a タグ）が届かない",
    15_000,
  );
  await page.goto(`${BASE}/events`);
  await sleep(2500);
  if (await visible(page, "書き直した予定")) throw new Error("取り消した予定が一覧に出ている");
  return page;
});

test("Amethyst・記事と予定：記事を下書き（30024）で置いて公開（30023）し、書き直しても同じ d。ホームのフィードに「記事」を足せる", async () => {
  const me = user("e2e-article-me");
  await profile(me);
  const page = await open(me);
  await page.goto(`${BASE}/articles`);
  await page.getByRole("button", { name: "記事を書く" }).first().click();
  await page.getByLabel("記事の題").fill("e2e の記事");
  await page.getByLabel("記事の本文").fill("## はじめに\n\nこれは **e2e** の記事です。~~古い~~ と *斜体* も使えます。\n\n- いち\n  - 入れ子\n- [x] 済んだこと\n\n| 名前 | 数 |\n| --- | ---: |\n| りんご | 3 |");
  await page.getByLabel("記事のハッシュタグ").fill("#Nostr #日記");
  // 本文の下に、記事の画面と同じ部品で見え方が出る（見出し・箇条書き・表）
  const preview = page.getByLabel("記事の見え方の見本");
  await until(async () => (await preview.getByText("はじめに").count()) > 0 && (await preview.getByText("りんご").count()) > 0 && (await preview.getByText("入れ子").count()) > 0, "見え方の見本が出ない");
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "article-new.png") });
  if (process.env.SHOT) {
    await preview.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(process.env.SHOT, "article-new-preview.png") });
  }
  await page.getByRole("button", { name: "下書きとして置く" }).click();
  let draft;
  await until(
    async () => {
      draft = (await query({ kinds: [30024], authors: [me.pk] })).find((e) => e.tags.some((t) => t[0] === "title" && t[1] === "e2e の記事"));
      return !!draft;
    },
    "下書き（kind 30024）が届かない",
    15_000,
  );
  const d = draft.tags.find((t) => t[0] === "d")[1];
  await page.getByRole("button", { name: "公開する" }).click();
  let pub;
  await until(
    async () => {
      pub = (await query({ kinds: [30023], authors: [me.pk], "#d": [d] }))[0];
      return !!pub;
    },
    "公開した記事（kind 30023・下書きと同じ d）が届かない",
    15_000,
  );
  const ptag = (e, n) => e.tags.filter((t) => t[0] === n).map((t) => t[1]);
  if (!ptag(pub, "published_at")[0]) throw new Error("published_at がない");
  if (ptag(pub, "t").join(",") !== "nostr,日記") throw new Error(`ハッシュタグが小文字の t タグで入らない：${ptag(pub, "t")}`);
  await until(async () => (await query({ kinds: [5], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "a" && t[1] === `30024:${me.pk}:${d}`)), "公開したあと、下書きを取り消さない", 15_000);
  await until(() => visible(page, "の記事です"), "公開したあと、記事の画面が開かない", 15_000);
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "article-read.png"), fullPage: true });
  // 書き直す（同じ d・はじめて公開した時刻はそのまま）
  await page.getByLabel("この記事を書き直す").click();
  await until(async () => (await page.getByLabel("記事の題").inputValue().catch(() => "")) === "e2e の記事", "書き直す画面に、前の中身が入らない", 15_000);
  await page.getByLabel("記事の題").fill("e2e の記事（改）");
  await page.getByRole("button", { name: "書き直して公開" }).click();
  await until(
    async () => {
      const list = (await query({ kinds: [30023], authors: [me.pk], "#d": [d] })).sort((a, b) => b.created_at - a.created_at);
      return list.length >= 2 && ptag(list[0], "title")[0] === "e2e の記事（改）" && ptag(list[0], "published_at")[0] === ptag(pub, "published_at")[0];
    },
    "書き直した記事（同じ d・同じ published_at）が届かない",
    15_000,
  );
  // 自分の記事：公開したものだけで、下書きは残らない
  await page.goto(`${BASE}/articles`);
  await page.getByRole("tab", { name: "自分の記事" }).click();
  await until(() => visible(page, "e2e の記事（改）"), "自分の記事に出ない", 15_000);
  if (await visible(page, /^下書き · /)) throw new Error("公開したあとも下書きが残っている");
  // ホームのフィードに「記事」を足す
  await page.goto(`${BASE}/home-feeds`);
  await page.getByLabel("記事 をホームに足す").click();
  await page.goto(BASE);
  await page.getByRole("tab", { name: "記事", exact: true }).click();
  await until(() => visible(page, "e2e の記事（改）"), "ホームの「記事」に記事が出ない", 15_000);
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "home-articles.png") });
  if (await visible(page, /^e2e の記事$/)) throw new Error("書き直す前の版も並んでいる");
  return page;
});

test("Amethyst・記事と予定：記事の文を選ぶとハイライト（kind 9802）が出て、記事の画面に印、タイムラインでは引用のカードになる", async () => {
  const me = user("e2e-hl-me");
  const author = user("e2e-hl-author");
  const other = user("e2e-hl-other");
  for (const u of [me, author, other]) await profile(u);
  await contacts(me, [author, other]);
  const article = await publish(author, {
    kind: 30023,
    created_at: now() - 600,
    content: "## 見出し\n\n最初の段落です。とても大事なことが書いてあります。\n\n二つ目の段落です。",
    tags: [["d", "e2e-hl"], ["title", "e2e ハイライトの記事"], ["published_at", String(now() - 600)]],
  });
  const coord = `30023:${author.pk}:e2e-hl`;
  await publish(other, { kind: 9802, created_at: now() - 300, content: "二つ目の段落", tags: [["a", coord], ["p", author.pk, "", "author"]] });
  const naddr = nip19.naddrEncode({ kind: 30023, pubkey: author.pk, identifier: "e2e-hl" });
  const page = await open(me);
  await page.goto(`${BASE}/article/${naddr}`);
  await until(() => visible(page, "とても大事なこと"), "記事が開かない", 15_000);
  await until(() => visible(page, "ハイライト 1 件"), "ほかの人のハイライトの数が出ない", 15_000);
  // マウスで文を選ぶ（Web 版）
  await page.evaluate((needle) => {
    const body = document.getElementById("article-body");
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const i = n.nodeValue.indexOf(needle);
      if (i < 0) continue;
      const r = document.createRange();
      r.setStart(n, i);
      r.setEnd(n, i + needle.length);
      const sel = document.getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
      return;
    }
    throw new Error("文が見つからない");
  }, "とても大事なこと");
  await page.getByRole("button", { name: "選んだ文をハイライト" }).click();
  await page.getByLabel("ハイライトに添えるひとこと").fill("ここが好き");
  await page.getByRole("button", { name: "ハイライトを出す" }).click();
  let hl;
  await until(
    async () => {
      hl = (await query({ kinds: [9802], authors: [me.pk] }))[0];
      return !!hl;
    },
    "ハイライト（kind 9802）が届かない",
    15_000,
  );
  const htag = (n) => hl.tags.find((t) => t[0] === n);
  if (hl.content !== "とても大事なこと") throw new Error(`ハイライトの文が違う：${hl.content}`);
  if (htag("a")?.[1] !== coord) throw new Error("a タグで記事を指していない");
  if (htag("e")?.[1] !== article.id) throw new Error("e タグで記事の版を指していない");
  if (htag("p")?.[1] !== author.pk || htag("p")?.[3] !== "author") throw new Error("p タグに書いた人（author）が入っていない");
  if (!htag("context")?.[1]?.includes("最初の段落です")) throw new Error("context にまわりの段落が入っていない");
  if (htag("comment")?.[1] !== "ここが好き") throw new Error("comment にひとことが入っていない");
  // 記事の画面：数が増え、段落に印
  await until(() => visible(page, "ハイライト 2 件"), "自分のハイライトで数が増えない", 15_000);
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "article-highlights.png") });
  await until(async () => (await page.getByLabel("この段落のハイライト 1 件を見る").count()) >= 2, "ハイライトされた段落に印が付かない", 15_000);
  // タイムライン：引用のカード（ひとこと・文・記事の題）
  await page.goto(BASE);
  await until(async () => (await page.getByLabel("ハイライト：とても大事なこと").count()) > 0, "タイムラインにハイライトのカードが出ない", 15_000);
  await until(() => visible(page, "ここが好き"), "ハイライトのひとことが出ない");
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "home-highlight.png") });
  if (await visible(page, "への返信")) throw new Error("ハイライトを、もとの記事への返信として出している");
  // ハイライトへの返信（kind 1111）は、ハイライトのスレッドに出る（もとの記事のスレッドにしない）
  await publish(other, { kind: 1111, content: "わかる", tags: [["E", hl.id, "", me.pk], ["K", "9802"], ["P", me.pk], ["e", hl.id, "", me.pk], ["k", "9802"], ["p", me.pk]] });
  await page.goto(`${BASE}/thread/${hl.id}`);
  await until(() => visible(page, "わかる"), "ハイライトへの返信が、ハイライトのスレッドに出ない", 15_000);
  await until(async () => (await page.getByLabel("ハイライトのもとの記事「e2e ハイライトの記事」を開く").count()) > 0, "ハイライトのもとの記事の題が出ない", 15_000);
  await page.getByLabel("ハイライトのもとの記事「e2e ハイライトの記事」を開く").first().click();
  await until(() => visible(page, "二つ目の段落です"), "ハイライトから記事が開かない", 15_000);
  await until(() => visible(page, "ハイライト 2 件"), "開き直した記事に、ハイライトの数が出ない", 15_000);
  return page;
});

test("Amethyst・記事と予定：部屋（NIP-29）で話題（kind 11）を立てて返信（kind 1111）でき、フォローの人の話題はタイムラインで題つきのカードになる", async () => {
  const me = user("e2e-topic-me");
  const host = user("e2e-topic-relay");
  const friend = user("e2e-topic-friend");
  await profile(friend);
  await contacts(me, [friend]);
  await publish(host, { kind: 39000, content: "", tags: [["d", "topicroom"], ["name", "話題の部屋"], ["public"], ["open"]] });
  await publish(host, { kind: 39002, content: "", tags: [["d", "topicroom"], ["p", friend.pk], ["p", me.pk]] });
  const topic = await publish(friend, { kind: 11, created_at: now() - 120, content: "薪の組み方について話しましょう", tags: [["h", "topicroom"], ["title", "焚き火の作り方"]] });
  // 部屋の外のふつうの話題（ほかのクライアントで書いたもの）
  await publish(friend, { kind: 11, created_at: now() - 60, content: "なんでも話そう", tags: [["title", "雑談スレ"]] });
  const page = await open(me);
  await page.goto(`${BASE}/group/topicroom?relay=${encodeURIComponent(RELAY)}`);
  await page.getByLabel("この部屋の話題（スレッド）を見る").click({ timeout: 15_000 });
  await until(() => visible(page, "焚き火の作り方"), "部屋の話題が一覧に出ない", 15_000);
  await page.getByRole("button", { name: "話題を立てる" }).click();
  await page.getByLabel("話題の題").fill("e2e の話題");
  await page.getByLabel("話題の本文").fill("みんなでどう？");
  await page.getByRole("button", { name: "話題を立てる" }).click();
  await until(
    async () => (await query({ kinds: [11], authors: [me.pk], "#h": ["topicroom"] })).some((e) => e.content === "みんなでどう？" && e.tags.some((t) => t[0] === "title" && t[1] === "e2e の話題")),
    "話題（kind 11、h と title）が届かない",
    15_000,
  );
  await until(() => visible(page, "e2e の話題"), "立てた話題が一覧に出ない", 15_000);
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "group-topics.png") });
  await page.getByLabel(/^話題：焚き火の作り方/).click();
  await until(() => visible(page, "薪の組み方について話しましょう"), "話題を開いても本文が出ない", 15_000);
  await page.getByLabel("話題に返信する").fill("いいですね");
  await page.getByLabel("返信を送る").click();
  let reply;
  await until(
    async () => {
      reply = (await query({ kinds: [1111], authors: [me.pk] }))[0];
      return !!reply;
    },
    "話題への返信（kind 1111）が届かない",
    15_000,
  );
  const rt = (n) => reply.tags.find((t) => t[0] === n)?.[1];
  if (rt("h") !== "topicroom" || rt("E") !== topic.id || rt("e") !== topic.id || rt("K") !== "11" || rt("k") !== "11") throw new Error(`返信のタグが NIP-22・NIP-29 の形でない：${JSON.stringify(reply.tags)}`);
  await until(() => visible(page, "いいですね"), "返信が話題に出ない");
  await until(() => visible(page, "返信 1 件"), "返信の数が出ない");
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "group-topic.png") });
  // タイムライン：フォローの人の話題は、題と本文のカード
  await page.goto(BASE);
  await until(() => visible(page, "雑談スレ"), "タイムラインに話題の題が出ない", 15_000);
  await until(() => visible(page, "なんでも話そう"), "タイムラインに話題の本文が出ない");
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "home-topics.png") });
  return page;
});
