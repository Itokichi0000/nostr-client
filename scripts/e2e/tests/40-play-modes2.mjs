// 表示モード（modes2）。mixi・Discord・回覧板・草・早送り・星空・水槽・デスクトップ・文通
import { contacts, note, now, open, pickViewMode, profile, publish, shotIf, sleep, test, until, user, visible } from "../harness.mjs";

/** 端末の日付（M/D）と、きょうの 0 時（秒） */
const localToday = () => {
  const d = new Date();
  return { label: `${d.getMonth() + 1}/${d.getDate()}`, start: Math.floor(new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 1000) };
};

test("表示モード・mixi（初期オフ）：マイミク（相互フォローの人だけ）と、日記のような一覧（タイトル＝1 行目・コメントの数）。日記を押すとスレッド、マイミクを押すとプロフィール", async () => {
  const me = user("e2e-mode-mixi-me");
  const friend = user("e2e-mode-mixi-friend");
  const oneway = user("e2e-mode-mixi-oneway");
  const fan = user("e2e-mode-mixi-fan");
  await Promise.all([profile(me), profile(friend), profile(oneway), profile(fan)]);
  await contacts(me, [friend, oneway]);
  await contacts(friend, [me]);
  await contacts(oneway, [fan]);
  const diary = await note(friend, "mixi の日記のタイトル\n日記の本文", 300);
  await publish(fan, { kind: 1, content: "日記へのコメント", tags: [["e", diary.id, "", "root"], ["p", friend.pk]] });
  await note(oneway, "mixi の片思いの人の日記", 200);
  const page = await open(me, { play: { modeMixi: true } });
  await until(() => visible(page, "mixi の片思いの人の日記"), "ホームに投稿が出ない", 20_000);
  await pickViewMode(page, "mixi モード");
  const friends = page.getByTestId("mode-mixi-friend").filter({ visible: true });
  await until(async () => (await friends.count()) === 1, "マイミク（相互フォローの人）が出ない", 20_000);
  await until(() => visible(page, "マイミク（1人）"), "マイミクの人数が出ない", 10_000);
  if ((await friends.first().getAttribute("aria-label")) !== "マイミク：e2e-mode-mixi-friend") throw new Error(`マイミクに相互フォローでない人が出ている（${await friends.first().getAttribute("aria-label")}）`);
  const rows = page.getByTestId("mode-mixi-diary").filter({ visible: true });
  await until(async () => (await rows.count()) >= 2, "日記の一覧が出ない", 15_000);
  await until(async () => (await page.getByLabel(/^mixi の日記のタイトル（e2e-mode-mixi-friend・コメント 1）/).count()) === 1, "日記のタイトル（1 行目）とコメントの数が出ない", 15_000);
  if (await visible(page, "日記の本文")) throw new Error("日記の一覧に、本文の 2 行目まで出ている");
  await shotIf(page, "mode-mixi");
  await page.getByLabel(/^mixi の日記のタイトル（/).click();
  await until(() => page.url().includes(`/thread/${diary.id}`), "日記を押しても、その投稿のスレッドが開かない");
  await page.getByLabel("戻る").filter({ visible: true }).first().click();
  await friends.first().click();
  await until(() => page.url().includes(`/user/${friend.pk}`), "マイミクを押しても、その人のプロフィールが開かない");
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("表示モード・Discord（初期オフ）：フォローしているタグがチャンネルに並び、選ぶとそのタグの投稿を会話の形で（続けて書いたものは名前を 1 つに）。スマホは引き出しから選び、押すとスレッド", async () => {
  const me = user("e2e-mode-dc-me");
  const friend = user("e2e-mode-dc-friend");
  const stranger = user("e2e-mode-dc-stranger");
  await Promise.all([profile(me), profile(friend), profile(stranger)]);
  await contacts(me, [friend]);
  await publish(me, { kind: 10015, created_at: now() - 600, content: "", tags: [["t", "e2edctag"]] });
  await note(friend, "Discord のこのフィードの投稿", 400);
  const first = await publish(stranger, { kind: 1, created_at: now() - 300, content: "Discord のタグの 1 つ目 #e2edctag", tags: [["t", "e2edctag"]] });
  await publish(stranger, { kind: 1, created_at: now() - 240, content: "Discord のタグの 2 つ目 #e2edctag", tags: [["t", "e2edctag"]] });
  const page = await open(me, { play: { modeDiscord: true } });
  await until(() => visible(page, "Discord のこのフィードの投稿"), "ホームに投稿が出ない", 20_000);
  await pickViewMode(page, "Discord モード");
  await until(async () => (await page.getByTestId("mode-discord-msg").filter({ visible: true }).count()) >= 1, "Discord モードに、このフィードの投稿が出ない", 15_000);
  // スマホは左の列を引き出しに
  await page.getByLabel("チャンネルの一覧", { exact: true }).click();
  const channel = page.getByRole("radio", { name: "チャンネル：e2edctag" });
  await channel.waitFor({ timeout: 10_000 });
  await shotIf(page, "mode-discord-drawer");
  await channel.click();
  await until(async () => (await page.getByTestId("mode-discord-title").innerText()).trim() === "e2edctag", "チャンネルを選んでも、見出しが替わらない", 10_000);
  await until(() => visible(page, "Discord のタグの 1 つ目 #e2edctag"), "タグのチャンネルに、そのタグの投稿が出ない", 20_000);
  await until(() => visible(page, "Discord のタグの 2 つ目 #e2edctag"), "タグのチャンネルに、2 つ目の投稿が出ない", 10_000);
  if (await visible(page, "Discord のこのフィードの投稿")) throw new Error("タグのチャンネルに、タグのない投稿が出ている");
  // 同じ人が続けて書いたものは、見出し（名前）が 1 つ
  await until(async () => (await page.getByTestId("mode-discord-msg").filter({ visible: true }).count()) === 1 && (await page.getByTestId("mode-discord-follow").filter({ visible: true }).count()) === 1, "続けて書いた投稿が、1 つの見出しにまとまらない", 10_000);
  await shotIf(page, "mode-discord");
  await page.getByText("Discord のタグの 1 つ目 #e2edctag").first().click();
  await until(() => page.url().includes(`/thread/${first.id}`), "投稿を押しても、そのスレッドが開かない");
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("表示モード・回覧板（初期オフ）：人のリストを選び、その人たちの投稿を回覧板の紙に。リアクションは押した人の名前のハンコで、押すとスレッド", async () => {
  const me = user("e2e-mode-kr-me");
  const friend = user("e2e-mode-kr-friend");
  const other = user("e2e-mode-kr-other");
  const fan = user("e2e-mode-kr-fan");
  await Promise.all([profile(me), profile(friend), profile(other), profile(fan)]);
  await contacts(me, [friend, other]);
  await publish(me, { kind: 30000, created_at: now() - 600, content: "", tags: [["d", "e2e-kairan"], ["title", "ご近所"], ["p", friend.pk]] });
  const sheet = await note(friend, "回覧板のお知らせ：ごみの日が変わります", 300);
  await note(other, "回覧板に回らない人の投稿", 200);
  await publish(fan, { kind: 7, content: "+", tags: [["e", sheet.id], ["p", friend.pk]] });
  const page = await open(me, { play: { modeKairan: true } });
  await until(() => visible(page, "回覧板に回らない人の投稿"), "ホームに投稿が出ない", 20_000);
  await pickViewMode(page, "回覧板モード");
  const radio = page.getByRole("radio", { name: "回すリスト：ご近所" });
  await until(async () => (await radio.count()) > 0 && (await radio.getAttribute("aria-checked")) === "true", "人のリストが選ばれない", 15_000);
  const sheets = page.getByTestId("mode-kairan-sheet").filter({ visible: true });
  await until(async () => (await sheets.count()) === 1, "回覧板に、リストの人の投稿が出ない", 20_000);
  if (await visible(page, "回覧板に回らない人の投稿")) throw new Error("回覧板に、リストにいない人の投稿が出ている");
  await until(async () => (await page.getByLabel("e2e-mode-kr-fan のハンコ").count()) === 1, "リアクションした人のハンコが出ない", 20_000);
  if ((await page.getByLabel("e2e-mode-kr-fan のハンコ").innerText()).trim() !== "E") throw new Error("ハンコに名前のはじめの文字が入らない");
  await shotIf(page, "mode-kairan");
  await sheets.first().click();
  await until(() => page.url().includes(`/thread/${sheet.id}`), "回覧を押しても、その投稿のスレッドが開かない");
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("表示モード・草（初期オフ）：日ごとの投稿の数をマス目に。日を押すとその日の投稿、「自分」に切り替えると自分の投稿の日を数える。押すとスレッド", async () => {
  const me = user("e2e-mode-kusa-me");
  const friend = user("e2e-mode-kusa-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  const { label, start } = localToday();
  const ago = (n) => Math.min(n, Math.max(1, now() - start - 2));
  await note(friend, "草の友だちの投稿", ago(300));
  await note(friend, "草の友だちの 2 つ目", ago(200));
  const mine = await note(me, "草の自分の投稿", ago(100));
  const page = await open(me, { play: { modeKusa: true } });
  await until(() => visible(page, "草の友だちの 2 つ目"), "ホームに投稿が出ない", 20_000);
  await pickViewMode(page, "草モード");
  const today = page.getByLabel(new RegExp(`^${label}：\\d+ 投稿$`));
  await until(async () => /：[2-9]\d* 投稿$/.test((await today.first().getAttribute("aria-label").catch(() => "")) ?? ""), "きょうのマス目に投稿の数が入らない", 15_000);
  await shotIf(page, "mode-kusa");
  await today.first().click();
  await until(() => visible(page, `${label} の投稿`), "日を押しても、その日の一覧の見出しが出ない", 10_000);
  await until(() => visible(page, "草の友だちの投稿"), "その日の投稿が出ない", 10_000);
  // 自分の草
  await page.getByRole("radio", { name: "数える投稿：自分" }).click();
  await until(() => visible(page, /^自分の草（1 投稿）$/), "「自分」に切り替えても、自分の投稿を数えない", 20_000);
  await page.getByLabel(`${label}：1 投稿`).first().click();
  await until(() => visible(page, "草の自分の投稿"), "自分のその日の投稿が出ない", 15_000);
  if (await visible(page, "草の友だちの投稿")) throw new Error("「自分」のその日の一覧に、ほかの人の投稿が出ている");
  await page.getByText("草の自分の投稿").first().click();
  await until(() => page.url().includes(`/thread/${mine.id}`), "投稿を押しても、そのスレッドが開かない");
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("表示モード・早送り（初期オフ）：きょうの投稿を時刻の順に 1 件ずつ流す。再生すると時計が進んで投稿が順に出て、最後まで流すと「流し終えました」。押すとスレッド", async () => {
  const me = user("e2e-mode-ff-me");
  const friend = user("e2e-mode-ff-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  const { start } = localToday();
  const ago = (n) => Math.min(n, Math.max(1, now() - start - 2));
  await note(friend, "早送りの朝の投稿", ago(3 * 3600));
  const late = await note(friend, "早送りの新しい投稿", ago(30));
  const page = await open(me, { play: { modeFastForward: true } });
  await until(() => visible(page, "早送りの新しい投稿"), "ホームに投稿が出ない", 20_000);
  await pickViewMode(page, "早送りモード");
  await until(() => visible(page, /いままでの 2 件を、60 秒で流します/), "きょうの投稿の数が出ない", 15_000);
  if ((await page.getByTestId("mode-ff-clock").innerText()).trim() !== "00:00") throw new Error("再生する前の時計が 0:00 でない");
  await page.getByRole("radio", { name: "速さ：2 倍" }).click();
  await until(() => visible(page, /いままでの 2 件を、30 秒で流します/), "速さを変えても、流す長さが変わらない", 5_000);
  await page.getByRole("button", { name: "再生" }).click();
  await until(async () => (await page.getByTestId("mode-ff-clock").innerText()).trim() !== "00:00", "再生しても時計が進まない", 5_000);
  await until(() => visible(page, "早送りの朝の投稿"), "時計が進んでも、投稿が流れてこない", 40_000);
  // 1 件ずつ
  if (await visible(page, "早送りの新しい投稿")) throw new Error("まだ書かれていない時刻なのに、新しい投稿が出ている");
  await until(() => visible(page, "早送りの新しい投稿"), "次の投稿に入れ替わらない", 40_000);
  if ((await page.getByTestId("mode-ff-card").filter({ visible: true }).count()) !== 1) throw new Error("流している投稿が 1 件でない");
  await until(async () => (await page.getByTestId("mode-ff-done").count()) === 1, "最後まで流しても「流し終えました」が出ない", 15_000);
  await shotIf(page, "mode-ff");
  await page.getByTestId("mode-ff-card").first().click();
  await until(() => page.url().includes(`/thread/${late.id}`), "流れている投稿を押しても、そのスレッドが開かない");
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("表示モード・星空（初期オフ）：投稿した人が星に（反応の多い人は名前つき）。開いたあとに投稿した人の星が瞬き、押すとその人の最新の投稿", async () => {
  const me = user("e2e-mode-star-me");
  const friend = user("e2e-mode-star-friend");
  const quiet = user("e2e-mode-star-quiet");
  const fan = user("e2e-mode-star-fan");
  await Promise.all([profile(me), profile(friend), profile(quiet)]);
  await contacts(me, [friend, quiet]);
  const old = await note(friend, "星空の友だちの投稿", 300);
  await note(quiet, "星空の静かな人の投稿", 200);
  await publish(fan, { kind: 7, content: "+", tags: [["e", old.id], ["p", friend.pk]] });
  const page = await open(me, { play: { modeStars: true } });
  await until(() => visible(page, "星空の静かな人の投稿"), "ホームに投稿が出ない", 20_000);
  await pickViewMode(page, "星空モード");
  const stars = page.getByTestId("mode-stars-star").filter({ visible: true });
  await until(async () => (await stars.count()) === 2, "投稿した人が星にならない", 15_000);
  await until(() => visible(page, "e2e-mode-star-friend"), "星に名前が出ない", 10_000);
  if ((await page.getByTestId("mode-stars-fresh").count()) !== 0) throw new Error("開く前の投稿なのに、星が瞬いている");
  await sleep(1100);
  const fresh = await note(friend, "星空の新しい投稿", 0);
  await until(async () => (await page.getByTestId("mode-stars-fresh").count()) === 1, "新しく投稿した人の星が瞬かない", 20_000);
  await shotIf(page, "mode-stars");
  await page.getByLabel("e2e-mode-star-friend の星。押すと最新の投稿へ").click();
  await until(() => page.url().includes(`/thread/${fresh.id}`), "星を押しても、その人の最新の投稿が開かない");
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("表示モード・水槽（初期オフ）：新しい投稿が魚になって泳ぎ（12 匹まで）、押すと泡が出てスレッドが開く", async () => {
  const me = user("e2e-mode-aq-me");
  const friend = user("e2e-mode-aq-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  let last = null;
  for (let i = 0; i < 14; i++) last = await note(friend, `水槽の投稿 ${i}`, 300 - i * 10);
  const page = await open(me, { play: { modeAquarium: true } });
  await until(() => visible(page, "水槽の投稿 13"), "ホームに投稿が出ない", 20_000);
  await pickViewMode(page, "水槽モード");
  const fish = page.getByTestId("mode-aquarium-fish");
  await until(async () => (await fish.count()) === 12, `魚が 12 匹にならない（${await fish.count()} 匹）`, 15_000);
  // 泳いでいる（左右に動く）
  const x0 = (await fish.first().boundingBox())?.x ?? 0;
  await sleep(1500);
  const x1 = (await fish.first().boundingBox())?.x ?? 0;
  if (Math.abs(x1 - x0) < 2) throw new Error("魚が泳いでいない");
  await shotIf(page, "mode-aquarium");
  await page.getByLabel(/^e2e-mode-aq-friend の魚：水槽の投稿 13。/).click({ force: true });
  await until(async () => (await page.getByTestId("mode-aquarium-bubbles").count()) >= 1, "魚を押しても泡が出ない", 3_000);
  await until(() => page.url().includes(`/thread/${last.id}`), "魚を押しても、その投稿のスレッドが開かない");
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});

test("表示モード・デスクトップ（初期オフ）：人ごとのウィンドウにその人の最新の投稿。スマホは 1 枚ずつ ‹ › で切り替え、パソコンの幅では重ねて並べてドラッグで動かせる", async () => {
  const me = user("e2e-mode-desk-me");
  const a = user("e2e-mode-desk-a");
  const b = user("e2e-mode-desk-b");
  await Promise.all([profile(me), profile(a), profile(b)]);
  await contacts(me, [a, b]);
  await note(a, "デスクトップの a の古い投稿", 400);
  await note(b, "デスクトップの b の投稿", 300);
  const latestA = await note(a, "デスクトップの a の新しい投稿", 100);
  const page = await open(me, { play: { modeDesktop: true } });
  await until(() => visible(page, "デスクトップの b の投稿"), "ホームに投稿が出ない", 20_000);
  await pickViewMode(page, "デスクトップモード");
  await until(async () => (await page.getByLabel("e2e-mode-desk-a のウィンドウ").count()) === 1, "新しく投稿した人のウィンドウが先に出ない", 15_000);
  await until(() => visible(page, "1 / 2"), "ウィンドウの数が出ない", 10_000);
  await until(async () => (await page.getByTestId("mode-desktop-post").filter({ visible: true }).count()) === 2, "ウィンドウに、その人の投稿が並ばない", 10_000);
  await page.getByLabel("次のウィンドウ").click();
  await until(async () => (await page.getByLabel("e2e-mode-desk-b のウィンドウ").count()) === 1, "‹ › で次のウィンドウに切り替わらない", 10_000);
  await page.getByLabel("前のウィンドウ").click();
  await page.getByText("デスクトップの a の新しい投稿").first().click();
  await until(() => page.url().includes(`/thread/${latestA.id}`), "ウィンドウの投稿を押しても、そのスレッドが開かない");
  await page.context().close();
  // パソコンの幅：重ねて並べ、タイトルバーをドラッグで動かせる
  const wide = await open(me, { width: 1280, height: 860, play: { modeDesktop: true } });
  await until(() => visible(wide, "デスクトップの b の投稿"), "ホームに投稿が出ない（パソコンの幅）", 20_000);
  await pickViewMode(wide, "デスクトップモード");
  const wins = wide.getByTestId("mode-desktop-window").filter({ visible: true });
  await until(async () => (await wins.count()) === 2, "パソコンの幅で、ウィンドウが重ねて並ばない", 15_000);
  const win = wide.getByLabel("e2e-mode-desk-b のウィンドウ");
  const before = await win.boundingBox();
  const t0 = await wide.getByText("e2e-mode-desk-b.txt").boundingBox();
  await wide.mouse.move(t0.x + 10, t0.y + 6);
  await wide.mouse.down();
  for (let i = 1; i <= 8; i++) await wide.mouse.move(t0.x + 10 + i * 20, t0.y + 6 + i * 10);
  await wide.mouse.up();
  await until(async () => {
    const after = await win.boundingBox();
    return !!after && !!before && after.x - before.x > 100 && after.y - before.y > 50;
  }, "タイトルバーをドラッグしても、ウィンドウが動かない", 5_000);
  await shotIf(wide, "mode-desktop");
  if (wide.errors.length > 0) throw new Error(`エラー：${wide.errors[0]}`);
  return wide;
});

test("表示モード・文通（初期オフ）：投稿は書かれてから 3 時間たって手紙として届き、まだのものは「運ばれています（あと N 時間）」。相手ごとに届くまでの時間を変えられ、押すとスレッド", async () => {
  const me = user("e2e-mode-letter-me");
  const friend = user("e2e-mode-letter-friend");
  await Promise.all([profile(me), profile(friend)]);
  await contacts(me, [friend]);
  const arrived = await note(friend, "文通の届いた手紙", 4 * 3600);
  await note(friend, "文通の運ばれている手紙", 90 * 60);
  const page = await open(me, { play: { modeLetters: true } });
  await until(() => visible(page, "文通の運ばれている手紙"), "ホームに投稿が出ない", 20_000);
  await pickViewMode(page, "文通モード");
  const letters = page.getByTestId("mode-letters-letter").filter({ visible: true });
  await until(async () => (await letters.count()) === 1, "書かれてから 3 時間たった投稿が、手紙として届かない", 20_000);
  if (await visible(page, "文通の運ばれている手紙")) throw new Error("まだ 3 時間たっていない投稿が、手紙として出ている");
  const coming = page.getByLabel(/^e2e-mode-letter-friendさんの手紙が運ばれています（あと 2 時間）/);
  await until(async () => (await coming.count()) === 1, "「運ばれています（あと 2 時間）」の札が出ない", 10_000);
  await shotIf(page, "mode-letters");
  // 相手ごとに届くまでの時間を 1 時間に
  await coming.click();
  await page.getByText("1 時間", { exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await letters.count()) === 2, "届くまでの時間を 1 時間にしても、手紙が届かない", 10_000);
  await until(async () => (await page.getByTestId("mode-letters-coming").count()) === 0, "全部届いたのに、運ばれている札が残っている", 10_000);
  await page.getByText("文通の届いた手紙").first().click();
  await until(() => page.url().includes(`/thread/${arrived.id}`), "手紙を押しても、その投稿のスレッドが開かない");
  if (page.errors.length > 0) throw new Error(`エラー：${page.errors[0]}`);
  return page;
});
