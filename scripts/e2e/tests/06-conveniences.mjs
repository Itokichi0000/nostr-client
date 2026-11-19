// 便利な機能：フォローしている人がフォロー・引用・最近の検索・ミュートの期間・自分だけのメモ・送信の取り消し・おやすみ時間・あとで知らせる・DM の一覧の操作
import { generateSecretKey, nip19, nip59 } from "nostr-tools";
import fs from "node:fs";
import path from "node:path";
import { BASE, RELAY, ROOT, composeBox, contacts, createAccount, goInApp, note, now, open, openComposeMore, openFresh, profile, publish, query, rumorsFor, sendRaw, sleep, statsAt, test, until, user, visible } from "../harness.mjs";

test("プロフィールに「フォローしている 〇〇 さんほか N 人がフォローしています」が出る（X・Instagram）", async () => {
  const me = user("e2e-known-me");
  const target = user("e2e-known-target");
  const a = user("e2e-known-a");
  const b = user("e2e-known-b");
  const stranger = user("e2e-known-stranger");
  for (const u of [target, a, b, stranger]) await profile(u);
  await contacts(me, [a, b]);
  await contacts(a, [target]);
  await contacts(b, [target]);
  // フォローしていない人がフォローしていても数えない
  await contacts(stranger, [target]);
  const page = await open(me);
  await page.goto(`${BASE}/user/${target.pk}`);
  await until(() => visible(page, "がフォローしています"), "フォローしている人がフォローしていることが出ない", 15_000);
  const labelNow = () => page.getByLabel(/^あなたがフォローしている /).first().getAttribute("aria-label");
  await until(async () => {
    const l = await labelNow();
    return l.includes(a.name) && l.includes(b.name);
  }, "フォローしている人の名前が出ない", 15_000);
  const label = await labelNow();
  if (label.includes(stranger.name) || label.includes("ほか")) throw new Error(`フォローしていない人まで数えている：${label}`);
  return page;
});

test("反応した人：X と同じく「引用」のタブに、その投稿を引用した投稿が出る", async () => {
  const me = user("e2e-quotes-me");
  const quoter = user("e2e-quotes-quoter");
  await profile(quoter);
  const post = await note(me, "引用される投稿", 120);
  await publish(quoter, { kind: 1, created_at: now() - 60, content: `いい話 nostr:${nip19.noteEncode(post.id)}`, tags: [["q", post.id, "", me.pk]] });
  const page = await open(me);
  await page.goto(`${BASE}/reactions/${post.id}`);
  await until(() => visible(page, "引用 1"), "引用のタブに数が出ない", 15_000);
  await page.getByRole("tab", { name: "引用 1" }).click();
  await until(() => visible(page, "いい話"), "引用した投稿が出ない");
  return page;
});

test("さがす：最近の検索が残り、押すともう一度さがせ、✕ で消せる", async () => {
  const me = user("e2e-history");
  const page = await open(me);
  await page.goto(`${BASE}/search`);
  await page.getByLabel("検索する言葉").fill("のろしの言葉");
  await page.getByLabel("検索する言葉").press("Enter");
  await until(() => visible(page, "「のろしの言葉」を含む投稿"), "さがせない");
  await page.goto(`${BASE}/search`);
  await until(() => visible(page, "最近の検索"), "最近の検索が出ない");
  await page.getByLabel("「のろしの言葉」をもう一度さがす").click();
  await until(() => visible(page, "「のろしの言葉」を含む投稿"), "最近の検索からさがし直せない");
  await page.goto(`${BASE}/search`);
  await page.getByLabel("「のろしの言葉」を最近の検索から消す").click();
  await until(async () => !(await visible(page, "最近の検索")), "最近の検索を消せない");
  return page;
});

test("やわらかい動き：入力欄は、打っているあいだの地と縁がふわっと替わり、打った文字はその下に隠れない", async () => {
  const me = user("e2e-soft-field");
  const page = await open(me);
  await page.goto(`${BASE}/search`);
  const field = page.getByLabel("検索する言葉");
  await field.fill("ふわっと");
  await field.focus();
  await sleep(500);
  const look = await field.evaluate((input) => {
    // 入力欄の外の箱（角丸）の中にある、打っているあいだの板（absolute）
    const box = input.parentElement;
    const layer = [...box.children].find((c) => c !== input && getComputedStyle(c).position === "absolute");
    if (!layer) return { layer: false };
    const cs = getComputedStyle(layer);
    // 板より前に描かれないか：入力は配置されていて（static でない）、板よりあとに並ぶ
    const after = [...box.children].indexOf(input) > [...box.children].indexOf(layer);
    return { layer: true, opacity: Number(cs.opacity), transition: cs.transitionProperty, inputOnTop: getComputedStyle(input).position !== "static" && after };
  });
  if (!look.layer) throw new Error("打っているあいだの地と縁の板がない");
  if (look.opacity < 0.99) throw new Error(`打っているのに、地と縁が出ていない（${look.opacity}）`);
  if (!/opacity/.test(look.transition)) throw new Error("地と縁が、ふわっとでなく、ぱっと替わる");
  if (!look.inputOnTop) throw new Error("打っているあいだの板が、打った文字の上に描かれる（文字が隠れる）");
  await field.blur();
  await sleep(500);
  const off = await field.evaluate((input) => Number(getComputedStyle([...input.parentElement.children].find((c) => c !== input && getComputedStyle(c).position === "absolute")).opacity));
  if (off > 0.01) throw new Error(`打ち終わっても、地と縁が残る（${off}）`);
  return page;
});

test("さがす：秘密鍵（nsec1…）を貼っても検索リレーに聞かず、最近の検索にも残さず、欄を空にする", async () => {
  const me = user("e2e-search-nsec");
  const nsec = nip19.nsecEncode(generateSecretKey());
  const page = await open(me);
  await page.goto(`${BASE}/search`);
  const t0 = Date.now();
  await page.getByLabel("検索する言葉").fill(nsec);
  await until(() => visible(page, /秘密鍵（nsec1…・ncryptsec1…）が入っています/), "秘密鍵を貼っても、検索に使わないことを知らせない");
  if (await visible(page, /の投稿$/)) throw new Error("秘密鍵をハッシュタグの候補にした");
  await page.getByLabel("検索する言葉").press("Enter");
  await until(() => page.dialogs.some((d) => d.includes("秘密鍵が入っています")), "Enter を押しても止めない");
  if (await page.getByLabel("検索する言葉").inputValue()) throw new Error("止めたあと、欄に秘密鍵が残っている");
  await sleep(1500);
  const sent = ((await statsAt(RELAY)).recent ?? []).filter((r) => r.at >= t0 && JSON.stringify(r.filters).includes(nsec.slice(0, 24)));
  if (sent.length > 0) throw new Error(`秘密鍵をリレーに送った：${JSON.stringify(sent[0].filters).slice(0, 120)}`);
  const saved = await page.evaluate(() => localStorage.getItem("noroshi.search.history") ?? "");
  if (saved.includes("nsec1")) throw new Error("秘密鍵を最近の検索に保存した");
  // ふつうの言葉は、いままでどおりさがせる
  await page.getByLabel("検索する言葉").fill("のろしの言葉");
  await page.getByLabel("検索する言葉").press("Enter");
  await until(() => visible(page, "「のろしの言葉」を含む投稿"), "ふつうの言葉でさがせない");
  return page;
});

test("プロフィール：「投稿したら知らせる」にすると、その人の新しい投稿が通知に出る（返信は出さない）", async () => {
  const me = user("e2e-bell-me");
  const author = user("e2e-bell-author");
  await profile(author);
  const page = await open(me);
  await page.goto(`${BASE}/user/${author.pk}`);
  await until(() => visible(page, author.name), "プロフィールが開かない");
  await page.getByLabel(/^そのほかの操作（/).filter({ visible: true }).first().click();
  await page.getByText("投稿したら知らせる", { exact: true }).filter({ visible: true }).first().click();
  const other = await note(user("e2e-bell-other"), "よその投稿", 30);
  await publish(author, { kind: 1, created_at: now(), content: "返信なので知らせない", tags: [["e", other.id, RELAY, "root"]] });
  await publish(author, { kind: 1, created_at: now(), content: "新しい投稿です", tags: [] });
  await page.goto(`${BASE}/alerts`);
  await until(() => visible(page, "新しい投稿です"), "知らせると決めた人の投稿が、通知に出ない", 15_000);
  await until(() => visible(page, "が投稿しました"), "「が投稿しました」が出ない");
  if (await visible(page, "返信なので知らせない")) throw new Error("返信まで投稿の通知に出た");
  await page.getByRole("button", { name: "投稿", exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "新しい投稿です"), "「投稿」で絞ると出ない");
  return page;
});

test("ミュートは期間を選べ、24 時間たつと自動で解ける", async () => {
  const me = user("e2e-mute24-me");
  const other = user("e2e-mute24-other");
  await profile(other);
  await note(other, "しばらく静かに", 60);
  const page = await open(me, { clock: true });
  await page.goto(`${BASE}/user/${other.pk}`);
  await until(() => visible(page, "しばらく静かに"), "投稿が出ない");
  await page.getByLabel(/^そのほかの操作（/).filter({ visible: true }).first().click();
  await page.getByText("ミュート", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("24 時間", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "ミュート中なので投稿を隠しています"), "ミュートしても投稿が見えたまま");
  // 25 時間進めて、見張り（1 分ごと）を動かす
  await page.clock.setSystemTime(Date.now() + 25 * 3600_000);
  await page.clock.runFor(61_000);
  await until(async () => !(await visible(page, "ミュート中なので投稿を隠しています")), "期限を過ぎてもミュートが解けない", 15_000);
  await until(() => visible(page, "しばらく静かに"), "ミュートが解けても投稿が出ない");
  return page;
});

test("DM：会話の通知は期間を選んで切れ、期限が来たら戻る", async () => {
  const me = user("e2e-convmute-me");
  const friend = user("e2e-convmute-friend");
  await profile(friend);
  await sendRaw(nip59.wrapEvent({ kind: 14, created_at: now() - 60, content: "通知のテスト", tags: [["p", me.pk]] }, friend.sk, me.pk));
  const page = await open(me, { clock: true });
  await page.goto(`${BASE}/dm`);
  await until(() => visible(page, "通知のテスト"), "届いた DM が一覧に出ない", 15_000);
  const row = () => page.getByLabel(new RegExp(`^${friend.name}(、未読|。)`)).filter({ visible: true }).first();
  await row().click({ delay: 800 });
  await page.getByText("通知を切る", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("1 時間", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "1 時間 通知を切りました"), "期間を選んで通知を切れない");
  await row().click({ delay: 800 });
  await until(() => visible(page, "通知を入れる"), "通知を切ったのに、メニューが「通知を入れる」にならない");
  await page.keyboard.press("Escape");
  await until(async () => !(await visible(page, "通知を入れる")), "メニューが閉じない");
  await page.clock.setSystemTime(Date.now() + 2 * 3600_000);
  await page.clock.runFor(61_000);
  await sleep(500);
  await row().click({ delay: 800 });
  await until(() => visible(page, "通知を切る"), "期限を過ぎても会話の通知が切れたまま");
  return page;
});

test("プロフィール：自分だけのメモを残せ、開き直しても残る", async () => {
  const me = user("e2e-pnote-me");
  const other = user("e2e-pnote-other");
  await profile(other);
  const page = await open(me);
  await page.goto(`${BASE}/user/${other.pk}`);
  await until(() => visible(page, other.name), "プロフィールが開かない");
  await page.getByLabel(/^そのほかの操作（/).filter({ visible: true }).first().click();
  await page.getByText("そのほか…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("メモを書く（自分だけ）", { exact: true }).filter({ visible: true }).first().click();
  await page.getByLabel("自分だけのメモ", { exact: true }).fill("勉強会で会った人");
  await page.getByText("メモを残す", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "勉強会で会った人"), "残したメモが出ない");
  await page.reload();
  await until(() => visible(page, "勉強会で会った人"), "開き直すとメモが消える", 15_000);
  // 空にして残すと消える
  await page.getByLabel(/^自分だけのメモ：/).first().click();
  await page.getByLabel("自分だけのメモ", { exact: true }).fill("");
  await page.getByText("メモを残す", { exact: true }).filter({ visible: true }).first().click();
  await until(async () => !(await visible(page, "勉強会で会った人")), "空にしてもメモが残る");
  return page;
});

test("プロフィール：「この人の投稿をさがす」で、その人の投稿の中だけをさがせる", async () => {
  const me = user("e2e-authsearch-me");
  const author = user("e2e-authsearch-author");
  const other = user("e2e-authsearch-other");
  await Promise.all([profile(author), profile(other)]);
  await note(author, "あの人のりんごの話", 120);
  await note(other, "ほかの人のりんごの話", 100);
  const page = await open(me);
  await page.goto(`${BASE}/user/${author.pk}`);
  await until(() => visible(page, "あの人のりんごの話"), "プロフィールに投稿が出ない");
  await page.getByLabel(/^そのほかの操作（/).filter({ visible: true }).first().click();
  await page.getByText("そのほか…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("この人の投稿をさがす", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "の投稿の中"), "さがす画面に、人を限った印が出ない");
  await page.getByLabel("検索する言葉").fill("りんご");
  await page.getByLabel("検索する言葉").press("Enter");
  await until(() => visible(page, "あの人のりんごの話"), "その人の投稿が見つからない", 15_000);
  await sleep(1500);
  if (await visible(page, "ほかの人のりんごの話")) throw new Error("ほかの人の投稿まで出た");
  // ✕ で人を限らずにさがす
  await page.getByLabel("人を限らずにさがす").click();
  await page.getByLabel("検索する言葉").press("Enter");
  await until(() => visible(page, "ほかの人のりんごの話"), "人の限りを外しても、ほかの人の投稿が出ない", 15_000);
  return page;
});

test("プロフィール：「リポストを非表示」にすると、その人のリポストだけがタイムラインから消える（投稿は出る）", async () => {
  const me = user("e2e-hiderp-me");
  const b = user("e2e-hiderp-b");
  const c = user("e2e-hiderp-c");
  await Promise.all([profile(b), profile(c)]);
  await contacts(me, [b]);
  const old = await note(c, "回ってきた投稿", 600);
  await publish(b, { kind: 6, created_at: now() - 60, content: JSON.stringify(old), tags: [["e", old.id, RELAY], ["p", c.pk]] });
  await note(b, "本人の投稿", 30);
  const page = await open(me);
  await until(async () => (await visible(page, "回ってきた投稿")) && (await visible(page, "本人の投稿")), "リポストと投稿がホームに出ない", 15_000);
  await page.goto(`${BASE}/user/${b.pk}`);
  await page.getByLabel(/^そのほかの操作（/).filter({ visible: true }).first().click();
  await page.getByText("そのほか…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("リポストを非表示", { exact: true }).filter({ visible: true }).first().click();
  // メニューの項目の操作は、メニューを閉じたあと（次の一瞬）に動く。知らせが出る前に読み込み直すと、設定を保存する前にページが消える
  await until(() => visible(page, "のリポストを出さないようにしました"), "リポストを非表示にした知らせが出ない");
  await page.goto(BASE);
  await until(() => visible(page, "本人の投稿"), "その人の投稿まで消えた", 15_000);
  await sleep(1500);
  if (await visible(page, "回ってきた投稿")) throw new Error("リポストを非表示にしても、ホームにリポストが出る");
  return page;
});

test("通知：長押しで「この会話の通知を切る」と、その会話への返信が出なくなる（ほかの会話は出る）", async () => {
  const me = user("e2e-threadmute-me");
  const r1 = user("e2e-threadmute-r1");
  const r2 = user("e2e-threadmute-r2");
  await Promise.all([profile(r1), profile(r2)]);
  const busy = await note(me, "にぎやかな投稿", 600);
  const quiet = await note(me, "しずかな投稿", 500);
  await publish(r1, { kind: 1, created_at: now() - 120, content: "にぎやかへの返信 1", tags: [["e", busy.id, RELAY, "root"], ["p", me.pk]] });
  const page = await open(me);
  await page.goto(`${BASE}/alerts`);
  await until(() => visible(page, "にぎやかへの返信 1"), "返信の通知が出ない", 15_000);
  await page.getByLabel(/にぎやかへの返信 1/).filter({ visible: true }).first().click({ delay: 800 });
  await page.getByText("この会話の通知を切る", { exact: true }).filter({ visible: true }).first().click();
  await until(async () => !(await visible(page, "にぎやかへの返信 1")), "会話の通知を切っても、返信が残っている");
  await publish(r2, { kind: 1, created_at: now(), content: "にぎやかへの返信 2", tags: [["e", busy.id, RELAY, "root"], ["p", me.pk]] });
  await publish(r2, { kind: 1, created_at: now(), content: "しずかへの返信", tags: [["e", quiet.id, RELAY, "root"], ["p", me.pk]] });
  await until(() => visible(page, "しずかへの返信"), "ほかの会話の返信まで出なくなった", 15_000);
  if (await visible(page, "にぎやかへの返信 2")) throw new Error("通知を切った会話に新しく来た返信が出る");
  // 設定から戻せる
  await page.goto(`${BASE}/settings?section=alerts`);
  await until(() => visible(page, "通知を切った会話：1 件"), "設定に切った会話の数が出ない");
  await page.getByText("すべて戻す", { exact: true }).click();
  await page.goto(`${BASE}/alerts`);
  await until(() => visible(page, "にぎやかへの返信 2"), "会話の通知を戻しても出ない", 15_000);
  return page;
});

test("通知：「フォロー中だけ」にすると、フォローしていない人の返信を出さない", async () => {
  const me = user("e2e-fonly-me");
  const friend = user("e2e-fonly-friend");
  const stranger = user("e2e-fonly-stranger");
  await Promise.all([profile(friend), profile(stranger)]);
  await contacts(me, [friend]);
  const mine = await note(me, "みんなへの投稿", 600);
  await publish(friend, { kind: 1, created_at: now() - 120, content: "友だちの返信", tags: [["e", mine.id, RELAY, "root"], ["p", me.pk]] });
  await publish(stranger, { kind: 1, created_at: now() - 60, content: "知らない人の返信", tags: [["e", mine.id, RELAY, "root"], ["p", me.pk]] });
  const page = await open(me);
  await page.goto(`${BASE}/alerts`);
  await until(async () => (await visible(page, "友だちの返信")) && (await visible(page, "知らない人の返信")), "返信の通知が出ない", 15_000);
  await page.getByLabel("フォローしている人からの通知だけにする").click();
  await until(async () => !(await visible(page, "知らない人の返信")), "フォロー中だけにしても、知らない人の返信が残る");
  if (!(await visible(page, "友だちの返信"))) throw new Error("フォローしている人の返信まで消えた");
  await page.getByLabel(/^フォローしている人からの通知だけを出しています/).click();
  await until(() => visible(page, "知らない人の返信"), "戻しても、知らない人の返信が出ない");
  return page;
});

test("送信の取り消し：上げる前に「取り消す」が出て、押すと上がらず下書きに残る。押さなければ上がる", async () => {
  const me = user("e2e-undo-me");
  const page = await open(me, { prefs: { undoSend: true } });
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("やっぱりやめる投稿");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
  await until(() => page.getByRole("button", { name: "取り消す" }).isVisible(), "「取り消す」が出ない");
  await page.getByRole("button", { name: "取り消す" }).click();
  await until(() => visible(page, "取り消しました。下書きに残しています"), "取り消した知らせが出ない");
  await sleep(6500);
  if ((await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "やっぱりやめる投稿")) throw new Error("取り消したのに上がった");
  await page.goto(`${BASE}/drafts`);
  await until(() => visible(page, "やっぱりやめる投稿"), "取り消した投稿が下書きに残っていない");
  // 取り消さなければ、少し待って上がり、下書きから消える
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("ちゃんと上げる投稿");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
  await until(() => page.getByRole("button", { name: "取り消す" }).isVisible(), "「取り消す」が出ない（2 回目）");
  if ((await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "ちゃんと上げる投稿")) throw new Error("待たずに上がった");
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content === "ちゃんと上げる投稿"), "待っても上がらない", 15_000);
  await page.goto(`${BASE}/drafts`);
  await until(() => visible(page, "やっぱりやめる投稿"), "下書きの一覧が開かない");
  if (await visible(page, "ちゃんと上げる投稿")) throw new Error("上げた投稿が下書きに残っている");
  return page;
});

test("おやすみ時間：設定で時刻を選べ、開き直しても残る", async () => {
  const me = user("e2e-quiet-me");
  const page = await open(me);
  await page.goto(`${BASE}/settings?section=alerts`);
  await page.getByRole("switch", { name: "おやすみ時間" }).click();
  await page.getByLabel("おやすみ時間の始まり：23 時").click();
  await page.getByText("22 時", { exact: true }).filter({ visible: true }).first().click();
  await until(() => page.getByLabel("おやすみ時間の始まり：22 時").isVisible(), "始まりの時刻が変わらない");
  await page.reload();
  await until(() => page.getByLabel("おやすみ時間の始まり：22 時").isVisible(), "開き直すとおやすみ時間が消える", 15_000);
  return page;
});

test("さがす：最近見た人が並び、押すとプロフィールが開く", async () => {
  const me = user("e2e-recentppl-me");
  const other = user("e2e-recentppl-other");
  await profile(other);
  const page = await open(me);
  await page.goto(`${BASE}/user/${other.pk}`);
  await until(() => visible(page, other.name), "プロフィールが開かない");
  await page.goto(`${BASE}/search`);
  await until(() => page.getByLabel(`最近見た人：${other.name}`).isVisible(), "最近見た人が出ない", 15_000);
  await page.getByLabel(`最近見た人：${other.name}`).click();
  await until(() => page.url().includes(`/user/${other.pk}`), "最近見た人を押してもプロフィールが開かない");
  return page;
});

test("投稿画面：「#」を打つと、前に使ったタグが候補に出て、押すと入る", async () => {
  const me = user("e2e-tagsuggest-me");
  const page = await open(me);
  await page.goto(`${BASE}/compose`);
  await page.locator("textarea").first().fill("はじめて #のろしテスト を使う");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).last().click();
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content.includes("#のろしテスト")), "投稿が上がらない", 15_000);
  await page.goto(`${BASE}/compose`);
  const box = page.locator("textarea").first();
  await box.click();
  await page.keyboard.type("つづき #のろ");
  await until(() => page.getByLabel("#のろしテスト を入れる").isVisible(), "使ったタグが候補に出ない");
  await page.getByLabel("#のろしテスト を入れる").click();
  await until(async () => (await box.inputValue()) === "つづき #のろしテスト ", "候補を押してもタグが入らない");
  return page;
});

test("DM：スターを付けたメッセージが一覧に並び、押すとその会話を開く", async () => {
  const me = user("e2e-star-me");
  const friend = user("e2e-star-friend");
  await profile(friend);
  await sendRaw(nip59.wrapEvent({ kind: 14, created_at: now() - 120, content: "集合は改札の前", tags: [["p", me.pk]] }, friend.sk, me.pk));
  await sendRaw(nip59.wrapEvent({ kind: 14, created_at: now() - 60, content: "ふつうの話", tags: [["p", me.pk]] }, friend.sk, me.pk));
  const page = await open(me);
  await page.goto(`${BASE}/dm/${friend.pk}`);
  await until(() => visible(page, "集合は改札の前"), "DM が出ない", 15_000);
  await page.getByLabel(/：集合は改札の前$/).first().click({ delay: 700 });
  await page.getByText("そのほか…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("スターを付ける", { exact: true }).filter({ visible: true }).first().click();
  // メニューの項目の操作は、閉じたあとに動く。知らせを待ってから読み込み直す（リポストを非表示の確認と同じ）
  await until(() => visible(page, "スターを付けました"), "スターを付けた知らせが出ない");
  await page.goto(`${BASE}/dm`);
  await page.getByLabel("スター付きのメッセージ").click();
  await until(() => visible(page, "集合は改札の前"), "スターを付けたメッセージが一覧に出ない", 15_000);
  if (await visible(page, "ふつうの話")) throw new Error("スターを付けていないメッセージまで並んだ");
  await page.getByText("集合は改札の前").first().click();
  await until(() => page.url().includes(`/dm/${friend.pk}`), "押しても会話が開かない");
  return page;
});

test("あとで知らせる：選んだ時刻になると、その投稿が通知に出る", async () => {
  const me = user("e2e-remind-me");
  const author = user("e2e-remind-author");
  await profile(author);
  const post = await note(author, "あとで読みたい長い話", 300);
  const page = await open(me, { clock: true });
  await page.goto(`${BASE}/thread/${post.id}`);
  await until(() => visible(page, "あとで読みたい長い話"), "投稿が開けない", 15_000);
  await page.getByLabel("その他の操作").first().click();
  await page.getByText("そのほか…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("あとで知らせる", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("1 時間後", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, /に知らせます$/), "リマインダーを付けた知らせが出ない");
  await page.goto(`${BASE}/alerts`);
  await until(() => page.getByLabel(/^あとで知らせる投稿 1 件/).isVisible(), "待っているリマインダーが通知の画面に出ない", 15_000);
  if (await visible(page, "の投稿：あとで見る時間です")) throw new Error("時刻の前に知らせた");
  await page.clock.setSystemTime(Date.now() + 61 * 60_000);
  await page.clock.runFor(61_000);
  await until(() => visible(page, "の投稿：あとで見る時間です"), "時刻になっても通知に出ない", 15_000);
  await until(async () => !(await page.getByLabel(/^あとで知らせる投稿/).isVisible()), "知らせたあとも待っている一覧に残る");
  return page;
});

test("DM：会話の中を探して移れ、写真を貼り付けると送る前の欄に置き、送信で暗号化して送る", async () => {
  const me = user("e2e-dmfind-me");
  const friend = user("e2e-dmfind-friend");
  await profile(friend);
  for (let i = 0; i < 30; i++) {
    const content = i === 2 ? "りんごを買った" : i === 20 ? "りんごが好き" : `ふつうのメッセージ ${i}`;
    await sendRaw(nip59.wrapEvent({ kind: 14, created_at: now() - 3000 + i * 60, content, tags: [["p", me.pk]] }, friend.sk, me.pk));
  }
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  await page.goto(`${BASE}/dm/${friend.pk}`);
  await until(() => visible(page, "ふつうのメッセージ 29"), "届いた DM が出ない", 15_000);
  await page.getByLabel(/^会話のメニュー/).click();
  await page.getByText("会話の中を探す", { exact: true }).filter({ visible: true }).first().click();
  await page.getByLabel("会話の中を探す", { exact: true }).fill("りんご");
  await until(() => visible(page, "1 / 2"), "見つかった数が出ない");
  await page.getByLabel("ひとつ前（古い方）").click();
  await until(() => visible(page, "2 / 2"), "次の見つかったものへ進まない");
  // 古い方は、いちばん下からさかのぼった場所にある。移ったら見える
  await until(() => visible(page, "りんごを買った"), "見つかったメッセージの場所へ移らない", 5000);
  await page.getByLabel("探すのをやめる").click();
  // さかのぼっていると「いちばん下へ」が出る
  await until(async () => (await page.getByLabel(/いちばん下へ$/).count()) > 0, "さかのぼっているのに「いちばん下へ」が出ない");
  await page.getByLabel(/いちばん下へ$/).click();
  // 写真を貼り付ける
  const png = fs.readFileSync(path.join(ROOT, "assets/icon/icon-192.png")).toString("base64");
  await page.getByLabel("メッセージ", { exact: true }).click();
  await page.evaluate((b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], "paste.png", { type: "image/png" }));
    document.activeElement.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  }, png);
  await until(async () => (await page.getByLabel("送る前の写真・動画 1 個").filter({ visible: true }).count()) > 0, "貼り付けた写真が送る前の欄に置かれない");
  await page.getByLabel("送信", { exact: true }).click();
  await until(async () => (await rumorsFor(friend, (r) => r.kind === 15)).length > 0, "貼り付けた写真が、暗号化した画像（kind 15）として届かない", 20_000);
  // 会話の写真・動画の一覧に出る
  await page.getByLabel(/^会話のメニュー/).click();
  await page.getByText("写真・動画", { exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await page.getByLabel("写真。押すとその場所へ").or(page.getByLabel(/暗号化された写真/)).filter({ visible: true }).count()) > 1, "写真・動画の一覧に、送った写真が出ない");
  return page;
});

test("DM の一覧：行を右へはらうと既読・未読、左へはらうとピン留め（少しだけでは何もしない）", async () => {
  const me = user("e2e-dmrow-me");
  const people = ["e2e-dmrow-a", "e2e-dmrow-b"].map(user);
  for (const [i, p] of people.entries()) {
    await profile(p);
    await sendRaw(nip59.wrapEvent({ kind: 14, created_at: now() - 600 + i * 60, content: `${p.name} より`, tags: [["p", me.pk]] }, p.sk, me.pk));
  }
  const page = await open(me);
  await page.goto(`${BASE}/dm`);
  for (const p of people) await until(() => visible(page, `${p.name} より`), "届いた DM が一覧に出ない", 15_000);
  await page.evaluate(() => (window.__noroshiFeel = []));
  const row = (p) => page.getByLabel(new RegExp(`^${p.name}(、未読|。)`)).filter({ visible: true }).first();
  const unread = async (p) => {
    if ((await row(p).count()) === 0) throw new Error(`${p.name} の行が見えない（${page.url()}）`);
    return /^[^。]*、未読/.test((await row(p).getAttribute("aria-label")) ?? "");
  };
  const swipe = async (p, dx) => {
    const b = await row(p).boundingBox();
    const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 1; i <= 12; i++) {
      await page.mouse.move(x + (dx * i) / 12, y);
      await sleep(16);
    }
    await page.mouse.up();
    await sleep(500);
    if (page.url().includes("/dm/")) throw new Error(`${dx}px はらったら会話が開いた`);
  };
  const order = async () => {
    const ys = await Promise.all(people.map(async (p) => (await row(p).boundingBox())?.y ?? Infinity));
    return people.map((p, i) => [p.name, ys[i]]).sort((a, b) => a[1] - b[1]).map((x) => x[0]);
  };
  // 名前（プロフィール）が届いて、行の読み上げが名前で始まるまで待つ
  for (const p of people) await until(async () => (await row(p).count()) > 0, "行の名前が出ない", 15_000);
  const before = await unread(people[0]);
  await swipe(people[0], 30);
  if ((await unread(people[0])) !== before) throw new Error("少しはらっただけで既読・未読が変わった");
  await swipe(people[0], 140);
  await until(async () => (await unread(people[0])) !== before, "右へはらっても既読・未読が変わらない", 3000);
  if (!(await page.evaluate(() => window.__noroshiFeel.includes("snap")))) throw new Error("境目を越えたときに手ごたえがない");
  await swipe(people[0], 140);
  await until(async () => (await unread(people[0])) === before, "もう一度右へはらっても元に戻らない", 3000);
  // 古いほう（a）を左へはらってピン留めすると、いちばん上に来る
  if ((await order())[0] === people[0].name) throw new Error("ピン留めの前から a が上にある（確かめにならない）");
  await swipe(people[0], -140);
  await until(async () => (await order())[0] === people[0].name, "左へはらってピン留めしても、いちばん上に来ない", 3000);
  // 押せば、いままでどおり会話が開く
  await row(people[1]).click();
  await until(() => page.url().includes(`/dm/${people[1].pk}`), "はらう動きを足したら、押しても会話が開かなくなった");
  return page;
});

test("写真の全画面：下へはらうと閉じる・少しだけなら元に戻る・上へはらっても閉じる", async () => {
  const me = user("e2e-viewer-swipe");
  const author = user("e2e-viewer-photo");
  await profile(author);
  const target = await note(author, `写真です ${BASE}/e2e/icon-192.png ${BASE}/e2e/icon-512.png`, 60);
  const page = await open(me);
  await page.goto(`${BASE}/thread/${target.id}`);
  const openViewer = async () => {
    await page.getByLabel(/^画像 1\/2/).filter({ visible: true }).first().click();
    await until(() => visible(page, "1/2"), "全画面にならない");
  };
  const drag = async (dy) => {
    const vp = page.viewportSize();
    const [x, y] = [vp.width / 2, vp.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 1; i <= 12; i++) {
      await page.mouse.move(x, y + (dy * i) / 12);
      await sleep(16);
    }
    await page.mouse.up();
    await sleep(700);
  };
  await openViewer();
  await drag(50);
  if (!(await visible(page, "1/2"))) throw new Error("少し下へはらっただけで閉じた");
  await drag(220);
  await until(async () => !(await visible(page, "1/2")), "下へはらっても全画面が閉じない", 3000);
  if (!page.url().includes(`/thread/${target.id}`)) throw new Error("はらって閉じたら、下の画面まで戻った");
  await openViewer();
  await drag(-220);
  await until(async () => !(await visible(page, "1/2")), "上へはらっても全画面が閉じない", 3000);
  return page;
});

test("DM の一覧：ピン留めで上に固定・通知を切る・一覧から外す（新しいメッセージでまた出る）", async () => {
  const me = user("e2e-dmlist-me");
  const people = ["e2e-dmlist-a", "e2e-dmlist-b", "e2e-dmlist-c", "e2e-dmlist-d"].map(user);
  for (const [i, p] of people.entries()) {
    await profile(p);
    await sendRaw(nip59.wrapEvent({ kind: 14, created_at: now() - 600 + i * 60, content: `${p.name} から`, tags: [["p", me.pk]] }, p.sk, me.pk));
  }
  const page = await open(me);
  await page.goto(`${BASE}/dm`);
  for (const p of people) await until(() => visible(page, `${p.name} から`), "届いた DM が一覧に出ない", 15_000);
  const order = async () =>
    page.evaluate((names) => {
      const ys = names.map((n) => {
        const el = [...document.querySelectorAll("div")].find((d) => d.textContent === `${n} から` && d.offsetParent);
        return el ? el.getBoundingClientRect().top : Infinity;
      });
      return names.map((n, i) => [n, ys[i]]).sort((a, b) => a[1] - b[1]).map((x) => x[0]);
    }, people.map((p) => p.name));
  // いちばん古い a をピン留めすると、いちばん上に来る
  const row = (p) => page.getByLabel(new RegExp(`^${p.name}(、未読|。)`)).filter({ visible: true }).first();
  await row(people[0]).click({ delay: 800 });
  await page.getByText("上にピン留め", { exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await order())[0] === people[0].name, "ピン留めした会話が、いちばん上に来ない");
  // 会話を探す
  await page.getByLabel("会話を探す", { exact: true }).fill("dmlist-c");
  await until(async () => !(await visible(page, `${people[1].name} から`)) && (await visible(page, `${people[2].name} から`)), "会話を探すと、ほかの会話が残る / 探した会話が出ない");
  await page.getByLabel("会話を探す", { exact: true }).fill("");
  // b を一覧から外す → 新しいメッセージが来たら、また出る
  await row(people[1]).click({ delay: 800 });
  await page.getByText("一覧から外す", { exact: true }).filter({ visible: true }).first().click();
  await until(async () => !(await visible(page, `${people[1].name} から`)), "一覧から外した会話が残っている");
  await sendRaw(nip59.wrapEvent({ kind: 14, created_at: now(), content: "また来たよ", tags: [["p", me.pk]] }, people[1].sk, me.pk));
  await until(() => visible(page, "また来たよ"), "外した会話に新しいメッセージが来ても、一覧に戻らない", 15_000);
  return page;
});

test("はじめての人：作ったばかりのアカウントのホームに、待たずに人を探す・日本語のタイムラインへの案内が出る", async () => {
  const page = await openFresh();
  await createAccount(page, "はじめての人");
  await until(() => visible(page, "まだ誰もフォローしていません。人を探してフォローすると、ここに投稿が流れます"), "フォロー 0 人のホームに案内が出ない（読み込み中のまま）", 3000);
  await page.getByRole("button", { name: "日本語のタイムラインを見る" }).click();
  await until(async () => !(await visible(page, /まだ誰もフォローしていません/)), "「日本語のタイムラインを見る」で日本語のフィードに切り替わらない");
  return page;
});

test("画面ごとの見た目：はじめはシンプル（区切り線のリスト・枠のないボタン）。ハートを押すと ❤️、もう一度で取り消し、長押しで絵文字を選ぶ。設定で投稿の並べ方をカードに変えられる", async () => {
  const me = user("e2e-ui-me");
  const a = user("e2e-ui-a");
  await profile(a);
  await contacts(me, [a]);
  const n = await note(a, "シンプルな見た目の投稿", 120);
  const simple = { homeTop: "simple", tabBar: "simple", post: "simple", actions: "simple", dm: "simple", alerts: "simple" };
  const page = await open(me, { prefs: { uiStyle: simple, themeMode: "light" } });
  await until(() => visible(page, "シンプルな見た目の投稿"), "投稿が出ない", 15_000);
  await until(async () => (await page.getByTestId("post-frame-flat").count()) > 0, "投稿が区切り線のリストになっていない");
  if ((await page.getByTestId("post-frame-pop").count()) > 0) throw new Error("シンプルなのに、ポップのカードがある");
  // ボタンは枠なし（線の太さ 0）
  const border = await page.evaluate(() => {
    const btn = document.querySelector('[aria-label^="返信 "]');
    const f = btn?.firstElementChild?.firstElementChild?.firstElementChild;
    return f ? parseFloat(getComputedStyle(f).borderTopWidth) : -1;
  });
  if (border !== 0) throw new Error(`シンプルのボタンに枠がある（${border}px）`);
  // ハートを押すと ❤️（設定のリアクション）を付ける。絵文字の画面は出さない
  await page.getByLabel(/^いいね \d+件。押すと/).filter({ visible: true }).first().click();
  await until(async () => (await query({ kinds: [7], authors: [me.pk], "#e": [n.id] })).some((e) => e.content === "+"), "ハートを押しても、いいねが送られない");
  if (await visible(page, "よく使う")) throw new Error("ハートを押したら絵文字の画面が開いた");
  // もう一度押すと取り消し
  await page.getByLabel(/^いいね \d+件、.*でリアクション済み/).filter({ visible: true }).first().click();
  await until(async () => (await query({ kinds: [5], authors: [me.pk] })).length > 0, "もう一度押しても取り消されない");
  // 長押しで絵文字・スタンプを選ぶ
  await page.getByLabel(/^いいね \d+件/).filter({ visible: true }).first().click({ delay: 800 });
  await until(() => visible(page, "よく使う"), "長押しで絵文字の画面が開かない");
  await page.keyboard.press("Escape");
  await sleep(400);
  // 設定 → 色と投稿の見た目 → 画面ごとの見た目：投稿の並べ方をカードにすると、ポップのカードになる
  await goInApp(page, "/look");
  await page.getByRole("radio", { name: "投稿の並べ方：カード" }).filter({ visible: true }).first().click();
  await goInApp(page, "/");
  await until(async () => (await page.getByTestId("post-frame-pop").count()) > 0, "カードにしても、ポップのカードにならない");
  // まとめてシンプルに戻せる
  await goInApp(page, "/look");
  await page.getByRole("button", { name: "まとめてシンプルにする" }).filter({ visible: true }).first().click();
  await goInApp(page, "/");
  await until(async () => (await page.getByTestId("post-frame-flat").count()) > 0, "まとめてシンプルにしても、リストに戻らない");
  return page;
});

test("ワンタップのリアクション：ハートの長押しの一覧から「ワンタップで付けるもの」を 🔥 に変えると、ボタンに 🔥 が淡く出て、押すと 🔥 が付く", async () => {
  const me = user("e2e-quick-me");
  const a = user("e2e-quick-a");
  await profile(a);
  await contacts(me, [a]);
  const n = await note(a, "どのスタンプを押すか選ぶ投稿", 120);
  const simple = { homeTop: "simple", tabBar: "simple", post: "simple", actions: "simple", dm: "simple", alerts: "simple" };
  const page = await open(me, { prefs: { uiStyle: simple } });
  await until(() => visible(page, "どのスタンプを押すか選ぶ投稿"), "投稿が出ない", 15_000);
  if ((await page.getByTestId("quick-reaction-glyph").count()) > 0) throw new Error("はじめ（❤️）なのに、ハートの代わりの絵が出ている");
  await page.getByLabel(/^いいね \d+件/).filter({ visible: true }).first().click({ delay: 800 });
  await until(() => visible(page, "よく使う"), "長押しで絵文字の画面が開かない");
  await page.getByRole("button", { name: /^ワンタップで付けるものを変える（いま ❤️）/ }).filter({ visible: true }).first().click();
  await until(() => visible(page, "ワンタップで付けるリアクション"), "ワンタップで付けるものを選ぶ画面が開かない");
  await page.getByRole("button", { name: "🔥", exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "これからは 🔥 をワンタップで付けます"), "変えた知らせが出ない");
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("sats-os-nostr.prefs")).state.quickReaction);
  if (saved?.label !== "🔥") throw new Error(`ワンタップのリアクションが 🔥 にならない（${JSON.stringify(saved)}）`);
  await until(async () => (await page.getByTestId("quick-reaction-glyph").count()) > 0, "ボタンに 🔥 が出ない");
  if ((await query({ kinds: [7], authors: [me.pk], "#e": [n.id] })).length > 0) throw new Error("選んだだけでリアクションが送られた");
  await page.getByLabel(/^いいね \d+件。押すと 🔥 を付ける/).filter({ visible: true }).first().click();
  await until(async () => (await query({ kinds: [7], authors: [me.pk], "#e": [n.id] })).some((e) => e.content === "🔥"), "押しても 🔥 が付かない");
  return page;
});

test("投稿画面：道具は名前つき（写真・メンション・落書き・そのほか）で、予約などは「そのほか」の一覧。選んだものは札で出る。小さな iPhone でもはみ出さない", async () => {
  const me = user("e2e-compose-b");
  await profile(me);
  const page = await open(me, { width: 375, height: 667 });
  await goInApp(page, "/compose");
  await composeBox(page).fill("案B の投稿画面");
  for (const name of ["写真", "メンション", "落書き", "そのほか"]) if (!(await visible(page, name))) throw new Error(`道具の名前「${name}」が出ていない`);
  const send = await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().boundingBox();
  if (!send || send.x + send.width > 375) throw new Error(`375 の幅で、送るボタンがはみ出した（${JSON.stringify(send)}）`);
  // 予約は、はじめは出ていない（「そのほか」の中）
  if ((await page.getByRole("button", { name: "予約して送る", exact: true }).filter({ visible: true }).count()) > 0) throw new Error("「そのほか」を開く前から予約の札が並んでいる");
  await openComposeMore(page);
  for (const name of ["予約して送る", "消える投稿にする", "閲覧注意を付ける", "投票を作る"])
    if ((await page.getByRole("button", { name, exact: true }).filter({ visible: true }).count()) !== 1) throw new Error(`「そのほか」に「${name}」がない`);
  // 閲覧注意を選ぶと、一覧が閉じて札が出る。「そのほか」に数が付く
  await page.getByRole("button", { name: "閲覧注意を付ける", exact: true }).filter({ visible: true }).first().click();
  await until(async () => !(await visible(page, "投稿のそのほか")), "選んでも「そのほか」が閉じない");
  await until(async () => (await page.getByRole("button", { name: "閲覧注意を付ける", exact: true }).filter({ visible: true }).count()) === 1, "選んだ閲覧注意が札で出ない");
  return page;
});
