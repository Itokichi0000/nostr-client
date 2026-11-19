// 遊び機能「タイムラインの景色・投稿」の 2（scene2）：去年の今日・風の便り・ラジオモード・壁紙・起動音・季節フレーム・消える投稿の煙・狼煙ボタン
import { BASE, contacts, goInApp, note, now, open, profile, publish, query, shotIf, test, until, user, visible } from "../harness.mjs";

/** 1 年前・2 年前…の今日の時刻（秒。ブラウザと同じ、この機械の時刻で） */
const scene2YearsAgo = (k, hour = 12) => {
  const d = new Date();
  d.setFullYear(d.getFullYear() - k, d.getMonth(), d.getDate() === 29 && d.getMonth() === 1 ? 28 : d.getDate());
  d.setHours(hour, 0, 0, 0);
  return Math.floor(d.getTime() / 1000);
};

test("景色・去年の今日（初期オン）：1 年前の今日の自分の投稿がホームの上のカードに出て、押すと年ごとの一覧。閉じるとその日はもう出ない", async () => {
  const me = user("e2e-s2-otd-me");
  await profile(me);
  await publish(me, { kind: 1, created_at: scene2YearsAgo(1), content: "去年のきょう書いたひとこと" });
  await publish(me, { kind: 1, created_at: scene2YearsAgo(3, 9), content: "三年前のきょうの投稿" });
  // 別の日の投稿は出さない
  await publish(me, { kind: 1, created_at: scene2YearsAgo(1) - 3 * 86400, content: "去年のちがう日の投稿" });
  await note(me, "いまの投稿");
  const page = await open(me);
  const card = page.getByRole("button", { name: /^去年の今日の投稿を見る（2 件）/ }).filter({ visible: true }).first();
  await until(async () => (await card.count()) > 0, "去年の今日のカードが出ない", 20_000);
  if (!/去年のきょう書いたひとこと/.test(await card.innerText())) throw new Error("カードに 1 年前の投稿の冒頭が出ない");
  await shotIf(page, "scene2-on-this-day-card");
  await card.click();
  await until(async () => (await page.getByTestId("on-this-day-1").filter({ visible: true }).count()) > 0, "去年の今日の画面が開かない", 10_000);
  for (const text of ["去年のきょう書いたひとこと", "三年前のきょうの投稿", "3 年前の今日"]) if (!(await visible(page, text))) throw new Error(`去年の今日の画面に「${text}」が出ない`);
  if (await visible(page, "去年のちがう日の投稿")) throw new Error("別の日の投稿まで出ている");
  await shotIf(page, "scene2-on-this-day");
  await page.goBack();
  await page.getByRole("button", { name: "去年の今日を閉じる" }).filter({ visible: true }).first().click();
  await until(async () => (await card.count()) === 0, "閉じても、カードが消えない", 8000);
  // 開き直しても、その日は出さない
  await page.reload();
  await page.getByText("フォロー", { exact: true }).first().waitFor({ timeout: 20_000 });
  await until(() => visible(page, "いまの投稿"), "開き直したら、タイムラインが出ない", 15_000);
  await page.waitForTimeout(1500);
  if ((await card.count()) > 0) throw new Error("閉じたのに、開き直したらまたカードが出た");
  // オフにすると出ない
  const off = await open(me, { play: { onThisDay: false } });
  await until(() => visible(off, "いまの投稿"), "オフの画面で、タイムラインが出ない", 15_000);
  await off.waitForTimeout(2000);
  if ((await off.getByRole("button", { name: /^去年の今日の投稿を見る/ }).count()) > 0) throw new Error("オフなのに、去年の今日のカードが出た");
  return page;
});

test("景色・風の便り（初期オフ）：フォローしていない人の投稿を、ホームの「フォロー」に札つきで 1 件まぜる（いちばん上には出さない・ミュートした人は出さない）", async () => {
  const me = user("e2e-s2-wind-me");
  const friend = user("e2e-s2-wind-friend");
  const stranger = user("e2e-s2-wind-stranger");
  const muted = user("e2e-s2-wind-muted");
  await Promise.all([profile(me), profile(friend), profile(stranger), profile(muted)]);
  await contacts(me, [friend]);
  for (let i = 0; i < 9; i++) await note(friend, `フォローの人の投稿その${i + 1}`, 60 * (i + 1));
  await note(muted, "ミュートした人の風の便り", 5);
  // まぜるのは新しいものから（ほかの確認の投稿より新しくしておく）
  await note(stranger, "風に乗って届いた知らない人のひとこと", 0);
  // 初期オフ：まぜない
  const off = await open(me);
  await until(() => visible(off, "フォローの人の投稿その1"), "フォローの人の投稿が出ない", 20_000);
  await off.waitForTimeout(2500);
  if ((await off.getByTestId("wind-mail").count()) > 0) throw new Error("オフなのに、風の便りが出た");
  await off.context().close();

  const page = await open(me, { play: { windMail: true }, prefs: { mutedPubkeys: [muted.pk] } });
  await until(() => visible(page, "フォローの人の投稿その1"), "フォローの人の投稿が出ない", 20_000);
  const wind = page.getByTestId("wind-mail").first();
  await until(async () => (await wind.count()) > 0, "風の便りがまざらない", 20_000);
  await wind.scrollIntoViewIfNeeded();
  const text = await wind.innerText();
  if (!/風の便り/.test(text) || !/風に乗って届いた知らない人のひとこと/.test(text)) throw new Error(`風の便りの中身が違う（${text.slice(0, 80)}）`);
  if (await page.getByText("ミュートした人の風の便り").count()) throw new Error("ミュートした人の投稿が風の便りに出た");
  if ((await page.getByTestId("wind-mail").count()) !== 1) throw new Error("風の便りが 2 件以上まざった（行が少ないのに）");
  // いちばん上には出さない（フォローの人の投稿のうしろ）
  const top = await page.getByText("フォローの人の投稿その1").first().boundingBox();
  const box = await wind.boundingBox();
  if (!top || !box || box.y <= top.y) throw new Error("風の便りが、タイムラインのいちばん上に出ている");
  await shotIf(page, "scene2-wind-mail");
  // 押すと、ふつうの投稿の画面が開く
  await wind.getByText("風に乗って届いた知らない人のひとこと").click();
  await until(() => page.url().includes("/thread/"), "風の便りを押しても、投稿が開かない", 10_000);
  return page;
});

test("景色・ラジオモード（初期オフ・Web だけ）：オンにすると遊び場に出て、タイムラインの投稿を名前つきで読み上げる（URL は読まない）。次・止める", async () => {
  const me = user("e2e-s2-radio-me");
  const friend = user("e2e-s2-radio-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  await note(friend, "ラジオで読むひとつめ https://example.com/radio?x=1 です", 60);
  await note(friend, "ラジオで読むふたつめ nostr:npub1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq", 30);
  const page = await open(me, { play: { radioMode: true } });
  await until(() => visible(page, /ラジオで読むふたつめ/), "フォローの人の投稿が出ない", 20_000);
  await page.evaluate(() => {
    window.__spoken = [];
    window.__cancels = 0;
    window.SpeechSynthesisUtterance = function (text) {
      this.text = text;
      this.lang = "";
      this.onend = null;
      this.onerror = null;
    };
    Object.defineProperty(window, "speechSynthesis", {
      configurable: true,
      value: {
        speak(u) {
          window.__spoken.push({ text: u.text, lang: u.lang });
          window.__last = u;
        },
        cancel() {
          window.__cancels += 1;
        },
      },
    });
  });
  await goInApp(page, "/me");
  const item = page.getByRole("button", { name: /^ラジオモード/ }).filter({ visible: true }).first();
  await until(async () => (await item.count()) > 0, "オンなのに、メニューの遊び場にラジオモードがない", 15_000);
  await item.click();
  const play = page.getByRole("button", { name: "再生" }).filter({ visible: true }).first();
  await until(() => visible(page, /^2 件の投稿を読めます$/), "読める投稿の数が出ない", 15_000);
  await play.click();
  await until(async () => (await page.evaluate(() => window.__spoken.length)) === 1, "再生を押しても読み上げない", 8000);
  const first = await page.evaluate(() => window.__spoken[0]);
  if (!/^.{1,40}さん。ラジオで読むふたつめ$/.test(first.text)) throw new Error(`読み上げる文が違う（${first.text}）`);
  if (first.lang !== "ja-JP") throw new Error(`読み上げの言葉が違う（${first.lang}）`);
  if (!(await visible(page, "1 / 2 を読んでいます"))) throw new Error("いま何番目を読んでいるかが出ない");
  // 読み終わったら次へ
  await page.evaluate(() => window.__last.onend());
  await until(async () => (await page.evaluate(() => window.__spoken.length)) === 2, "読み終わっても、次を読まない", 8000);
  const second = await page.evaluate(() => window.__spoken[1].text);
  if (/https?:|example\.com/.test(second) || !/ラジオで読むひとつめ です/.test(second)) throw new Error(`URL を読んでいる・文が違う（${second}）`);
  // 最後まで読んだら止まる
  await page.evaluate(() => window.__last.onend());
  await until(() => visible(page, /^2 件の投稿を読めます$/), "最後まで読んでも、止まらない", 8000);
  // 次・止める
  await play.click();
  await page.getByRole("button", { name: "次" }).filter({ visible: true }).first().click();
  await until(() => visible(page, "2 / 2 を読んでいます"), "次を押しても、次へ進まない", 8000);
  const cancels = await page.evaluate(() => window.__cancels);
  await page.getByRole("button", { name: "止める" }).filter({ visible: true }).first().click();
  await until(async () => (await page.evaluate(() => window.__cancels)) > cancels, "止めるを押しても、読み上げを止めない", 5000);
  await until(() => visible(page, /^2 件の投稿を読めます$/), "止めても、再生のボタンに戻らない", 5000);
  return page;
});

test("景色・壁紙（初期オフ）：オンにするとホームの一覧の地に模様をうすく敷く（押せない）。設定で模様を選べる", async () => {
  const me = user("e2e-s2-wall-me");
  await profile(me);
  await note(me, "壁紙の上の投稿");
  const off = await open(me);
  await until(() => visible(off, "壁紙の上の投稿"), "投稿が出ない", 20_000);
  if ((await off.locator('[data-testid^="wallpaper-"]').count()) > 0) throw new Error("オフなのに壁紙が出た");
  await off.context().close();
  const page = await open(me, { play: { wallpaper: true }, playOpts: { wallpaper: { pattern: "grid" } } });
  await until(() => visible(page, "壁紙の上の投稿"), "投稿が出ない", 20_000);
  const wall = page.getByTestId("wallpaper-grid").first();
  await until(async () => (await wall.count()) > 0, "選んだ模様（方眼）の壁紙が出ない", 10_000);
  const look = await wall.evaluate((el) => ({ pointer: getComputedStyle(el).pointerEvents, w: el.getBoundingClientRect().width, pattern: !!el.querySelector("pattern") }));
  if (look.pointer !== "none" || look.w < 300 || !look.pattern) throw new Error(`壁紙の層がおかしい（${JSON.stringify(look)}）`);
  await shotIf(page, "scene2-wallpaper-grid");
  // 投稿は今までどおり押せる
  await page.getByText("壁紙の上の投稿").first().click();
  await until(() => page.url().includes("/thread/"), "壁紙を敷いたら、投稿が押せない", 10_000);
  // 設定で選ぶ
  await goInApp(page, "/settings?section=play");
  const dots = page.getByRole("radio", { name: "壁紙：ドット" }).filter({ visible: true }).first();
  await until(async () => (await dots.count()) > 0, "設定に壁紙の模様の選び方がない", 15_000);
  await dots.click();
  await goInApp(page, "/");
  await until(async () => (await page.getByTestId("wallpaper-dots").count()) > 0, "設定で選んだ模様に替わらない", 10_000);
  return page;
});

test("景色・起動音（初期オフ）：オンにすると、開いて最初に触ったときに選んだ音を 1 回だけ鳴らす（ブラウザは触る前は鳴らさない）", async () => {
  const me = user("e2e-s2-boot-me");
  await profile(me);
  const page = await open(me, { play: { bootSound: true }, playOpts: { bootSound: { sound: "bootBell" } } });
  await page.context().addInitScript(() => (window.__noroshiSound = []));
  await page.reload();
  await page.getByText("フォロー", { exact: true }).first().waitFor({ timeout: 20_000 });
  await page.waitForTimeout(800);
  if ((await page.evaluate(() => window.__noroshiSound.length)) > 0) throw new Error("触る前に音を鳴らそうとした");
  await page.mouse.click(5, 400);
  await until(async () => (await page.evaluate(() => window.__noroshiSound.join(","))) === "bootBell", "触っても、選んだ起動音が鳴らない", 5000);
  await page.mouse.click(5, 420);
  await page.waitForTimeout(500);
  if ((await page.evaluate(() => window.__noroshiSound.length)) !== 1) throw new Error("起動音が 2 回以上鳴った");
  // 効果音をオフにしていると鳴らさない
  const quiet = await open(me, { play: { bootSound: true }, prefs: { sound: false } });
  await quiet.context().addInitScript(() => (window.__noroshiSound = []));
  await quiet.reload();
  await quiet.getByText("フォロー", { exact: true }).first().waitFor({ timeout: 20_000 });
  await quiet.mouse.click(5, 400);
  await quiet.waitForTimeout(800);
  if ((await quiet.evaluate(() => window.__noroshiSound.length)) > 0) throw new Error("効果音がオフなのに、起動音を鳴らした");
  return page;
});

test("景色・季節フレーム（初期オフ）：オンにすると自分のアイコンに今の季節の飾り。「みんな」にするとほかの人にも付く", async () => {
  const me = user("e2e-s2-season-me");
  const friend = user("e2e-s2-season-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  await note(friend, "季節の飾りを見る投稿", 30);
  const m = new Date().getMonth();
  const season = m >= 2 && m <= 4 ? "spring" : m >= 5 && m <= 7 ? "summer" : m >= 8 && m <= 10 ? "autumn" : "winter";
  const off = await open(me);
  await until(() => visible(off, "季節の飾りを見る投稿"), "投稿が出ない", 20_000);
  if ((await off.locator('[data-testid^="season-frame-"]').count()) > 0) throw new Error("オフなのに季節の飾りが出た");
  await off.context().close();
  const page = await open(me, { play: { seasonFrame: true } });
  await until(() => visible(page, "季節の飾りを見る投稿"), "投稿が出ない", 20_000);
  await goInApp(page, "/profile");
  await until(async () => (await page.getByTestId(`season-frame-${season}`).filter({ visible: true }).count()) > 0, `マイページのアイコンに、今の季節（${season}）の飾りが出ない`, 15_000);
  await shotIf(page, "scene2-season-me");
  // 自分だけ：ほかの人のプロフィールのアイコンには付かない
  await goInApp(page, `/user/${friend.pk}`);
  await until(() => visible(page, "季節の飾りを見る投稿"), "友だちのプロフィールが開かない", 15_000);
  await page.waitForTimeout(800);
  if ((await page.getByTestId(`season-frame-${season}`).filter({ visible: true }).count()) > 0) throw new Error("自分だけなのに、ほかの人のアイコンに飾りが付いた");
  const all = await open(me, { play: { seasonFrame: true }, playOpts: { seasonFrame: { who: "all" } } });
  await goInApp(all, `/user/${friend.pk}`);
  await until(async () => (await all.getByTestId(`season-frame-${season}`).filter({ visible: true }).count()) > 0, "「みんな」にしても、ほかの人のアイコンに飾りが付かない", 15_000);
  return page;
});

test("投稿・消える投稿の煙（初期オン）：期限つきの投稿が見ているあいだに消えるとき、煙を 1 回上げて一覧から消える", async () => {
  const me = user("e2e-s2-vanish-me");
  const friend = user("e2e-s2-vanish-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  await note(friend, "ずっと残る投稿", 120);
  const expires = now() + 75;
  await publish(friend, { kind: 1, content: "もうすぐ煙になる投稿", tags: [["expiration", String(expires)]] });
  const page = await open(me, { clock: true });
  await until(() => visible(page, "もうすぐ煙になる投稿"), "期限つきの投稿が出ない", 20_000);
  if (!(await visible(page, /^あと \d+ 分 ?で消える$/))) throw new Error("消える前の「あと N 分で消える」が出ない");
  await page.evaluate(() => (window.__noroshiFx = []));
  // 一覧から消えるのは期限のあとの分の境目。その 1 秒前まで時計を飛ばし、そこからはふつうに進める
  // （一度に飛ばすと、1 分ごとの時計が先に動いて行が消え、煙の見張りが動く前に外れる。実際の時間の流れではそうならない）
  const browserNow = await page.evaluate(() => Date.now());
  await page.clock.fastForward(Math.ceil(expires / 60) * 60_000 - 1000 - browserNow);
  await page.clock.runFor(3000);
  await until(async () => (await page.evaluate(() => window.__noroshiFx.filter((k) => k === "smoke").length)) === 1, "消えるときに煙が上がらない", 15_000);
  await page.clock.runFor(16_000);
  await until(async () => !(await visible(page, "もうすぐ煙になる投稿")), "期限が過ぎても、一覧から消えない", 15_000);
  if (!(await visible(page, "ずっと残る投稿"))) throw new Error("期限のない投稿まで消えた");
  await page.clock.runFor(30_000);
  if ((await page.evaluate(() => window.__noroshiFx.length)) !== 1) throw new Error("煙が 2 回以上上がった");
  return page;
});

test("投稿・狼煙ボタン（初期オン）：ホームの見出しのボタンから「今ひま」を 1 回押すと、1 時間で消える空の合図（NIP-38）を上げて煙が上がる", async () => {
  const me = user("e2e-s2-beacon-me");
  await profile(me);
  const page = await open(me);
  const button = page.getByTestId("beacon-button").filter({ visible: true }).first();
  await until(async () => (await button.count()) > 0, "見出しに狼煙ボタンがない", 15_000);
  await page.evaluate(() => (window.__noroshiFx = []));
  await button.click();
  await page.getByText("🔥 今ひま", { exact: true }).filter({ visible: true }).first().click();
  let ev;
  await until(async () => {
    [ev] = await query({ kinds: [30315], authors: [me.pk] });
    return !!ev;
  }, "合図がリレーに届かない", 15_000);
  if (ev.content !== "🔥 今ひま" || ev.tags.find((t) => t[0] === "d")?.[1] !== "general") throw new Error(`合図の中身が違う（${JSON.stringify(ev)}）`);
  const exp = Number(ev.tags.find((t) => t[0] === "expiration")?.[1]);
  if (!(Math.abs(exp - (ev.created_at + 3600)) <= 5)) throw new Error(`合図の期限が 1 時間でない（${exp - ev.created_at} 秒）`);
  await until(async () => await page.evaluate(() => window.__noroshiFx.includes("smoke")), "合図を上げても、煙が上がらない", 8000);
  await until(async () => (await page.getByRole("button", { name: "狼煙ボタン（いまの合図：🔥 今ひま）" }).count()) > 0, "ボタンが、いまの合図を出していない", 8000);
  // オフにするとボタンを出さない
  const off = await open(me, { play: { beacon: false } });
  await off.waitForTimeout(1500);
  if ((await off.getByTestId("beacon-button").count()) > 0) throw new Error("オフなのに、狼煙ボタンが出た");
  return page;
});

test("投稿・Kemuri のハイライト（初期オフ）：記録の写真の Kemuri を、期限のない写真の投稿として上げ直してプロフィールに並べる（NIP-51 kind 30006）。タイムラインには出さない", async () => {
  const me = user("e2e-s2-hl-me");
  await profile(me);
  const url = "https://example.com/e2e-highlight.jpg";
  const story = await publish(me, {
    kind: 20,
    content: "夕焼けの丘のハイライト",
    tags: [["t", "noroshi-story"], ["expiration", String(now() + 3600)], ["imeta", `url ${url}`, "m image/jpeg", "dim 1080x1920"]],
  });
  // 記録（端末の中）に、この Kemuri があることにする（ほかの端末で上げたものも、届けば記録に入る）
  const seedArchive = (p) =>
    p.evaluate(
      ([pk, s]) => localStorage.setItem(`noroshi.stories.archive.${pk}`, JSON.stringify([s])),
      [me.pk, { id: story.id, pubkey: me.pk, createdAt: story.created_at, expires: story.created_at + 3600, text: story.content, image: { url, mime: "image/jpeg", dim: "1080x1920" } }],
    );
  // 初期オフ：記録にボタンを出さない
  const off = await open(me);
  await seedArchive(off);
  await off.goto(`${BASE}/story-archive`);
  const tile = (p) => p.getByLabel(/の Kemuri：夕焼けの丘のハイライト/).first();
  await until(async () => (await tile(off).count()) > 0, "記録に写真の Kemuri がない", 20_000);
  await tile(off).click();
  await off.waitForTimeout(800);
  if ((await off.getByTestId("story-highlight-add").count()) > 0) throw new Error("オフなのに「ハイライトに入れる」が出た");
  await off.context().close();

  const page = await open(me, { play: { storyHighlights: true } });
  await seedArchive(page);
  await page.goto(`${BASE}/story-archive`);
  await until(async () => (await tile(page).count()) > 0, "記録に写真の Kemuri がない", 20_000);
  await tile(page).click();
  const add = page.getByTestId("story-highlight-add").filter({ visible: true }).first();
  await until(async () => (await add.count()) > 0, "記録に「ハイライトに入れる」が出ない", 10_000);
  await add.click();
  let picture;
  await until(async () => {
    picture = (await query({ kinds: [20], authors: [me.pk] })).find((e) => e.tags.some((t) => t[0] === "noroshi-highlight"));
    return !!picture;
  }, "写真の投稿として上げ直さない", 15_000);
  if (picture.tags.find((t) => t[0] === "noroshi-highlight")[1] !== story.id) throw new Error("上げ直した投稿に、元の Kemuri の id がない");
  if (picture.tags.some((t) => t[0] === "expiration" || (t[0] === "t" && t[1] === "noroshi-story"))) throw new Error("上げ直した投稿に、期限か Kemuri の印が付いている");
  if (!picture.tags.some((t) => t[0] === "imeta" && t.includes(`url ${url}`))) throw new Error("上げ直した投稿に、写真（imeta）がない");
  if (picture.content !== "夕焼けの丘のハイライト") throw new Error("上げ直した投稿のひとことが違う");
  let set;
  await until(async () => {
    [set] = await query({ kinds: [30006], authors: [me.pk], "#d": ["noroshi-highlights"] });
    return !!set;
  }, "ハイライトの並び（kind 30006）が上がらない", 15_000);
  if (!set.tags.some((t) => t[0] === "e" && t[1] === picture.id)) throw new Error("並びに、上げ直した写真の投稿が入っていない");
  await until(() => visible(page, "ハイライトに入れました"), "入れたことがボタンに出ない", 8000);
  // プロフィールに並ぶ
  await page.goto(`${BASE}/profile`);
  await until(async () => (await page.getByTestId("story-highlight").filter({ visible: true }).count()) > 0, "プロフィールにハイライトが並ばない", 20_000);
  await shotIf(page, "scene2-story-highlights");
  // 上げ直した写真は、タイムラインに出さない（Kemuri と同じ扱い）
  await page.goto(BASE);
  await page.getByText("フォロー", { exact: true }).first().waitFor({ timeout: 20_000 });
  await page.waitForTimeout(2500);
  if (await visible(page, "夕焼けの丘のハイライト")) throw new Error("上げ直した写真の投稿が、タイムラインに出ている");
  // 自分のハイライトは、押すと「ハイライトから外す」を選べる
  await page.goto(`${BASE}/profile`);
  const shown = page.getByTestId("story-highlight").filter({ visible: true }).first();
  await until(async () => (await shown.count()) > 0, "プロフィールにハイライトが並ばない", 20_000);
  await shown.click();
  await page.getByText("ハイライトから外す", { exact: true }).filter({ visible: true }).first().click();
  await until(() => page.dialogs.some((d) => /ハイライトから外しますか/.test(d)), "外す前に確かめていない", 8000);
  try {
    await until(async () => {
      const [s] = await query({ kinds: [30006], authors: [me.pk], "#d": ["noroshi-highlights"] });
      return !!s && !s.tags.some((t) => t[0] === "e" && t[1] === picture.id);
    }, "外しても、並びから消えない", 30_000);
  } catch (e) {
    throw new Error(`${e.message}：${(await page.evaluate(() => document.body.innerText.slice(-160)).catch(() => "")).replace(/\s+/g, " ")}`);
  }
  return page;
});
