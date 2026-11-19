// Amethyst・通知と投稿（コメントの通知・書き直し・下書きをそろえる・知らない種類・橋渡し・アプリの名前・件名）
import path from "node:path";
import { nip19, nip44 } from "nostr-tools";
import { BASE, RELAY, contacts, forge, note, now, open, profile, publish, query, sendRaw, sleep, statsAt, test, until, user, visible } from "../harness.mjs";

test("Amethyst・通知と投稿：NIP-22 のコメント（kind 1111）が返信として通知に出て、バッジ・予定への出欠・投票の答えも通知に出る（作った人でない人のバッジは出さない）", async () => {
  const me = user("e2e-am-alert-me");
  const friend = user("e2e-am-alert-friend");
  const other = user("e2e-am-alert-other");
  const impostor = user("e2e-am-alert-impostor");
  for (const u of [me, friend, other, impostor]) await profile(u);
  await contacts(me, [friend, impostor]);
  // 自分の写真（kind 20）へのコメント（e・p が自分）と、自分のスレッドの中でほかの人へのコメント（P だけが自分）
  const pic = await publish(me, { kind: 20, content: "e2e 広場の写真", tags: [["imeta", "url https://example.com/a.jpg", "m image/jpeg"]] });
  const otherComment = await publish(other, { kind: 1111, content: "ほかの人のコメント", tags: [["E", pic.id, "", me.pk], ["K", "20"], ["P", me.pk], ["e", pic.id, "", me.pk], ["k", "20"], ["p", me.pk]] });
  await publish(friend, { kind: 1111, content: "写真へのコメントです", tags: [["E", pic.id, "", me.pk], ["K", "20"], ["P", me.pk], ["e", pic.id, "", me.pk], ["k", "20"], ["p", me.pk]] });
  await publish(friend, { kind: 1111, content: "スレッドのなかのコメント", tags: [["E", pic.id, "", me.pk], ["K", "20"], ["P", me.pk], ["e", otherComment.id, "", other.pk], ["k", "1111"], ["p", other.pk]] });
  // バッジ（作った人が贈ったもの）と、作った人でない人が贈った偽物
  await publish(friend, { kind: 30009, content: "", tags: [["d", "e2e-am-badge"], ["name", "コメント名人"]] });
  await publish(friend, { kind: 8, content: "", tags: [["a", `30009:${friend.pk}:e2e-am-badge`], ["p", me.pk]] });
  await publish(impostor, { kind: 8, content: "", tags: [["a", `30009:${friend.pk}:e2e-am-badge`], ["p", me.pk]] });
  // 自分のイベントの予定への出欠
  await publish(me, { kind: 31923, content: "", tags: [["d", "e2e-am-meet"], ["title", "のろし勉強会"], ["start", String(now() + 86400)]] });
  await publish(friend, { kind: 31925, content: "", tags: [["a", `31923:${me.pk}:e2e-am-meet`], ["d", "rsvp-e2e"], ["status", "accepted"], ["p", me.pk]] });
  // 自分の投票への答え（答えには p タグがない）
  const poll = await publish(me, { kind: 1068, content: "好きな季節は？", tags: [["option", "o1", "春"], ["option", "o2", "秋"]] });
  await publish(friend, { kind: 1018, content: "", tags: [["e", poll.id], ["response", "o1"]] });

  const page = await open(me);
  await page.goto(`${BASE}/alerts`);
  await until(() => visible(page, "写真へのコメントです"), "自分の写真へのコメント（kind 1111）が通知に出ない", 15_000);
  await until(() => visible(page, "スレッドのなかのコメント"), "自分のスレッドの中のコメント（P だけが自分）が通知に出ない", 15_000);
  await until(() => visible(page, "がバッジを贈りました"), "バッジ（kind 8）が通知に出ない", 15_000);
  await until(() => visible(page, "コメント名人"), "バッジの名前が出ない", 15_000);
  await until(() => visible(page, "が参加します"), "予定への出欠（kind 31925）が通知に出ない", 15_000);
  await until(() => visible(page, "のろし勉強会"), "予定の題名が出ない", 15_000);
  await until(() => visible(page, "が投票しました"), "投票の答え（kind 1018）が通知に出ない", 15_000);
  await until(() => visible(page, "好きな季節は？"), "答えた投票の文が出ない", 15_000);
  await sleep(1000);
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "am-alerts.png") });
  if ((await page.getByText("がバッジを贈りました").filter({ visible: true }).count()) !== 1) throw new Error("バッジを作った人でない人の贈りもの（偽物）まで通知に出た");
  // 「返信・メンション」の絞り込みにコメントも入る
  await page.getByText("返信・メンション", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "写真へのコメントです"), "「返信・メンション」にコメントが出ない");
  if (await visible(page, "がバッジを贈りました")) throw new Error("「返信・メンション」にバッジが出た");
  return page;
});

test("Amethyst・通知と投稿：書き直し（kind 1010）は書いた本人のものだけ効いて「編集済み」と前の版が出る。自分の投稿は「編集として出す」で、消さずに直せる", async () => {
  const me = user("e2e-am-edit-me");
  const friend = user("e2e-am-edit-friend");
  const stranger = user("e2e-am-edit-stranger");
  for (const u of [me, friend, stranger]) await profile(u);
  await contacts(me, [friend]);
  const orig = await note(friend, "まちがえた元の文", 120);
  await publish(friend, { kind: 1010, created_at: now() - 60, content: "なおした新しい文", tags: [["e", orig.id]] });
  // ほかの人の 1010（正しい署名）と、本人になりすました偽の署名の 1010（どちらもあとの時刻）は効かない
  await publish(stranger, { kind: 1010, created_at: now() - 30, content: "他人がのっとった文", tags: [["e", orig.id]] });
  await sendRaw(forge(friend, { kind: 1010, created_at: now() - 10, content: "偽の署名の文", tags: [["e", orig.id]] }));
  const page = await open(me);
  await until(() => visible(page, "なおした新しい文"), "書いた本人の書き直し（kind 1010）がタイムラインに効かない", 15_000);
  await until(() => visible(page, "編集済み"), "「編集済み」の札が出ない");
  await sleep(1500);
  if (await visible(page, "他人がのっとった文")) throw new Error("書いた本人でない人の 1010 が効いた");
  if (await visible(page, "偽の署名の文")) throw new Error("署名の正しくない 1010 が効いた");
  if (await visible(page, "まちがえた元の文")) throw new Error("書き直したのに、元の文のまま出ている");
  // 一覧の行の書き直しは、反応の数の問い合わせに相乗りして届く（行ごとに 1010 だけの REQ を別に送らない）
  const editOnly = ((await statsAt(RELAY)).recent ?? []).filter((r) =>
    r.filters.some((f) => Array.isArray(f.kinds) && f.kinds.length === 1 && f.kinds[0] === 1010 && (f["#e"] ?? []).includes(orig.id)),
  );
  if (editOnly.length > 0) throw new Error(`タイムラインの行が、書き直し（1010）だけを別に聞いた：${editOnly.length} 回`);
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "am-edited-timeline.png") });
  await page.getByLabel("編集済み。押すと前の版を見る").filter({ visible: true }).first().click();
  await until(() => visible(page, "まちがえた元の文"), "編集の履歴に元の文が出ない");
  await until(() => visible(page, "いまの版"), "編集の履歴に「いまの版」が出ない");
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "am-edit-history.png") });

  // 自分の投稿を、編集として出す（いいねが付いたまま、消さない）
  const mine = await note(me, "自分のまちがい", 10);
  await publish(friend, { kind: 7, content: "+", tags: [["e", mine.id], ["p", me.pk]] });
  await page.goto(`${BASE}/thread/${mine.id}`);
  await until(() => visible(page, "自分のまちがい"), "自分の投稿が開けない", 15_000);
  await page.getByLabel("その他の操作").first().click();
  await page.getByText("書き直す", { exact: true }).click();
  await until(async () => (await page.locator("textarea").first().inputValue()) === "自分のまちがい", "書き直すときに元の文が入らない");
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "am-rewrite-compose.png") });
  if ((await page.getByRole("radio", { name: "書き直しの出し方：編集として出す" }).getAttribute("aria-checked")) !== "true") throw new Error("初めの出し方が「編集として出す」になっていない");
  await page.locator("textarea").first().fill("自分のなおした文");
  await page.getByText("書き直す", { exact: true }).filter({ visible: true }).last().click();
  await until(
    async () => (await query({ kinds: [1010], authors: [me.pk] })).some((e) => e.content === "自分のなおした文" && e.tags.some((t) => t[0] === "e" && t[1] === mine.id)),
    "編集（kind 1010）がリレーに届かない",
    15_000,
  );
  await until(() => visible(page, "自分のなおした文"), "編集したあと、スレッドが新しい文にならない", 15_000);
  await sleep(1500);
  if ((await query({ kinds: [5], authors: [me.pk] })).length > 0) throw new Error("編集として出したのに、元の投稿を消した（kind 5）");
  if ((await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "自分のなおした文")) throw new Error("編集として出したのに、新しい投稿（kind 1）を上げた");
  const edit = (await query({ kinds: [1010], authors: [me.pk] }))[0];
  if (edit.tags.some((t) => t[0] === "p")) throw new Error("自分の投稿の編集に p タグ（だれかへの知らせ）が付いた");
  return page;
});

test("Amethyst・通知と投稿：下書きをほかの端末とそろえる（NIP-37）。オンにすると自分あてに暗号化した kind 31234 に置き、別のブラウザの下書きの一覧に出て、消すと空の 31234 で消える", async () => {
  const me = user("e2e-am-draft-me");
  const page = await open(me);
  await page.goto(`${BASE}/settings?section=posting`);
  await page.getByRole("switch", { name: "下書きをほかの端末とそろえる" }).click();
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("ほかの端末で続きを書く下書き");
  await sleep(700);
  await page.getByLabel("戻る").first().click();
  await until(async () => (await query({ kinds: [31234], authors: [me.pk] })).some((e) => e.content), "下書き（kind 31234）がリレーに置かれない", 25_000);
  const wrap = (await query({ kinds: [31234], authors: [me.pk] })).find((e) => e.content);
  const inner = JSON.parse(nip44.decrypt(wrap.content, nip44.getConversationKey(me.sk, me.pk)));
  if (inner.kind !== 1 || inner.content !== "ほかの端末で続きを書く下書き") throw new Error(`下書きの中身が違う：${JSON.stringify(inner)}`);
  if (!wrap.tags.some((t) => t[0] === "k" && t[1] === "1")) throw new Error("下書きに k タグがない");
  if (!(Number(wrap.tags.find((t) => t[0] === "expiration")?.[1]) > now() + 80 * 86400)) throw new Error("下書きに 90 日の expiration が付いていない");
  const d = wrap.tags.find((t) => t[0] === "d")[1];

  // 別のブラウザ（設定も下書きも空）：オンにするまでは読まない
  const page2 = await open(me);
  await page2.goto(`${BASE}/drafts`);
  await sleep(2000);
  if (await visible(page2, "ほかの端末で続きを書く下書き")) throw new Error("設定がオフなのに、ほかの端末の下書きを読んだ");
  await page2.goto(`${BASE}/settings?section=posting`);
  await page2.getByRole("switch", { name: "下書きをほかの端末とそろえる" }).click();
  await page2.goto(`${BASE}/drafts`);
  await until(() => visible(page2, "ほかの端末で続きを書く下書き"), "別のブラウザの下書きの一覧に出ない", 15_000);
  if (process.env.SHOT) await page2.screenshot({ path: path.join(process.env.SHOT, "am-drafts-synced.png") });
  await page2.getByText("ほかの端末で続きを書く下書き").click();
  await until(async () => (await page2.locator("textarea").first().inputValue()) === "ほかの端末で続きを書く下書き", "ほかの端末の下書きを開いても文が戻らない");
  await page2.goto(`${BASE}/drafts`);
  await until(() => visible(page2, "ほかの端末で続きを書く下書き"), "下書きの一覧に戻れない");
  await page2.getByLabel("この下書きを消す").first().click();
  await until(
    async () => {
      const list = (await query({ kinds: [31234], authors: [me.pk], "#d": [d] })).sort((a, b) => b.created_at - a.created_at);
      return list[0]?.content === "";
    },
    "消した下書きが、空の 31234 で上げ直されない",
    25_000,
  );
  return page2;
});

test("Amethyst・通知と投稿：知らない種類は alt の文と「ほかのアプリで開く」（NIP-89・なければ njump.me）、コード・ファイル・Wiki はカードで出る", async () => {
  const me = user("e2e-am-kind-me");
  const friend = user("e2e-am-kind-friend");
  for (const u of [me, friend]) await profile(u);
  await contacts(me, [friend]);
  const nev = (e) => nip19.neventEncode({ id: e.id, kind: e.kind, author: e.pubkey, relays: [RELAY] });
  const odd = await publish(friend, { kind: 4242, content: '{"secret":"生の中身"}', tags: [["alt", "テスト用のふしぎな記録"]] });
  const bare = await publish(friend, { kind: 4243, content: '{"y":2}' });
  const code = await publish(friend, { kind: 1337, content: 'console.log("のろし");\nconst a = 1;', tags: [["l", "javascript"], ["name", "hello.js"]] });
  const file = await publish(friend, { kind: 1063, content: "設計図です", tags: [["url", "https://files.example/plan.pdf"], ["m", "application/pdf"], ["size", "20480"], ["x", "00"]] });
  await publish(friend, { kind: 30818, content: "= のろし\n\nのろしは、煙で遠くへ知らせる方法です。", tags: [["d", "noroshi"], ["title", "のろし"]] });
  await publish(friend, { kind: 31990, content: JSON.stringify({ name: "ふしぎアプリ" }), tags: [["d", "fushigi"], ["k", "4242"], ["web", "https://fushigi.example/e/<bech32>", "nevent"]] });
  await note(friend, `ふしぎな引用 nostr:${nev(odd)}`, 50);
  await note(friend, `alt のない引用 nostr:${nev(bare)}`, 40);
  await note(friend, `コードの引用 nostr:${nev(code)}`, 30);
  await note(friend, `ファイルの引用 nostr:${nev(file)}`, 20);
  await note(friend, `Wiki の引用 nostr:${nip19.naddrEncode({ kind: 30818, pubkey: friend.pk, identifier: "noroshi", relays: [RELAY] })}`, 10);
  const page = await open(me);
  await until(() => visible(page, "テスト用のふしぎな記録"), "知らない種類の引用に alt の文が出ない", 15_000);
  await until(async () => (await page.getByLabel("ふしぎアプリ で開く").count()) > 0, "その種類を扱えるアプリ（kind 31990）で開く入り口が出ない", 15_000);
  // アプリの名前はだれでも書けるので、開く先のホスト名も出す
  if ((await page.getByLabel("ふしぎアプリ で開く（fushigi.example）").count()) === 0) throw new Error("ほかのアプリで開く入り口に、開く先のホスト名が出ない");
  if (await visible(page, "生の中身")) throw new Error("知らない種類の生の中身（JSON）をそのまま出した");
  await until(() => visible(page, "このアプリでは表示できない種類の投稿（kind 4243）"), "alt のない知らない種類に説明が出ない", 15_000);
  await until(async () => (await page.getByLabel("njump.me で開く").count()) > 0, "扱えるアプリがないとき njump.me の入り口が出ない", 15_000);
  await until(() => visible(page, "hello.js"), "コードの断片（kind 1337）のカードに名前が出ない", 15_000);
  await until(() => visible(page, "javascript"), "コードの断片の言語が出ない");
  await until(async () => (await page.getByLabel("コードをコピー").count()) > 0, "コードのコピーのボタンがない");
  await until(() => visible(page, "plan.pdf"), "ファイルの説明（kind 1063）のカードに名前が出ない", 15_000);
  await until(() => visible(page, "application/pdf · 20 KB"), "ファイルの種類と大きさが出ない");
  await until(() => visible(page, "のろしは、煙で遠くへ知らせる方法です。"), "Wiki（kind 30818）の頭の数行が出ない", 15_000);
  if (process.env.SHOT) {
    await page.screenshot({ path: path.join(process.env.SHOT, "am-kinds-1.png") });
    await page.getByText("hello.js").first().scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(process.env.SHOT, "am-kinds-2.png") });
  }
  // 知らない種類のスレッド
  await page.goto(`${BASE}/thread/${odd.id}`);
  await until(() => visible(page, "テスト用のふしぎな記録"), "知らない種類のスレッドに alt の文が出ない", 15_000);
  if (await visible(page, "生の中身")) throw new Error("知らない種類のスレッドで生の中身を出した");
  return page;
});

test("Amethyst・通知と投稿：橋渡しされた投稿（NIP-48）に「ActivityPub から」、件名（NIP-14）は太字で、スレッドの主役に「via ○○」。アプリの名前（client タグ）は設定でオンにしたときだけ付ける", async () => {
  const me = user("e2e-am-meta-me");
  const friend = user("e2e-am-meta-friend");
  for (const u of [me, friend]) await profile(u);
  await contacts(me, [friend]);
  await publish(friend, { kind: 1, created_at: now() - 30, content: "Misskey から来た投稿", tags: [["proxy", "https://misskey.example/notes/abc", "activitypub"]] });
  const subj = await publish(friend, { kind: 1, created_at: now() - 20, content: "件名つきの本文", tags: [["subject", "今日のお知らせ"], ["client", "Amethyst"]] });
  const page = await open(me);
  await until(async () => (await page.getByLabel("ActivityPub から橋渡しされた投稿。元の投稿を開く").count()) > 0, "橋渡しされた投稿に「ActivityPub から」の札が出ない", 15_000);
  await until(() => visible(page, "今日のお知らせ"), "件名（subject）が出ない", 15_000);
  if (await visible(page, "via Amethyst")) throw new Error("一覧の行にまで「via ○○」を出した（スレッドの主役だけ）");
  await page.goto(`${BASE}/thread/${subj.id}`);
  await until(() => visible(page, "via Amethyst"), "スレッドの主役に「via Amethyst」が出ない", 15_000);
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, "am-meta-thread.png") });

  // 自分の投稿：初めはアプリの名前を付けない。設定でオンにすると ["client","Noroshi"]
  const post = async (text) => {
    await page.goto(`${BASE}/compose`);
    await page.locator("textarea").first().fill(text);
    await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
    await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === text), `「${text}」が上がらない`, 15_000);
    return (await query({ kinds: [1], authors: [me.pk] })).find((e) => e.content === text);
  };
  const plain = await post("アプリの名前なしの投稿");
  if (plain.tags.some((t) => t[0] === "client")) throw new Error("設定がオフなのに client タグを付けた");
  await page.goto(`${BASE}/settings?section=posting`);
  await page.getByRole("switch", { name: "投稿にアプリの名前（Noroshi）を付ける" }).click();
  const named = await post("アプリの名前つきの投稿");
  if (!named.tags.some((t) => t[0] === "client" && t[1] === "Noroshi")) throw new Error("設定をオンにしても client タグが付かない");
  return page;
});
