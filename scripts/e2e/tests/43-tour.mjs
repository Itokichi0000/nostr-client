// 見回り（TOUR=フォルダ のときだけ。主な画面を撮って残す。ほかの確かめは流さない）
import path from "node:path";
import fs from "node:fs";
import { nip17, nip19, nip59 } from "nostr-tools";
import { BASE, composeTool, contacts, createAccount, note, now, open, openFresh, profile, publish, sendRaw, sleep, test, tests, user } from "../harness.mjs";

if (process.env.TOUR) {
  tests.length = 0;
  test("見回り", async () => {
    const dir = path.resolve(process.env.TOUR);
    fs.mkdirSync(dir, { recursive: true });
    const me = user("見回りの人");
    const friend = user("のろし友だち");
    await publish(me, { kind: 0, content: JSON.stringify({ name: "のろし", about: "Nostr と Bitcoin が好き。Noroshi を作っています 🔥", website: "https://example.com", lud16: "me@example.com", nip05: "_@example.com", picture: `${BASE}/e2e/icon-192.png`, banner: `${BASE}/e2e/noroshi-art.png` }) });
    await publish(friend, { kind: 0, created_at: now() - 3600, content: JSON.stringify({ name: friend.name, picture: `${BASE}/e2e/icon-192.png`, banner: `${BASE}/e2e/noroshi-art.png` }) });
    await contacts(me, [friend]);
    // バッジ（NIP-58）が写るように：見回りの人が作ったバッジを友だちに贈り、友だちは飾っている。友だちからも 1 つもらっている
    const tourBadges = ["のろし会 参加", "丘の上の見張り番", "はじめての Zap", "朝の焚き火", "星座づくり", "連投の達人"];
    const shownPairs = [];
    for (const [i, name] of tourBadges.entries()) {
      const d = `tour-${i}`;
      await publish(me, { kind: 30009, content: "", tags: [["d", d], ["name", name], ["description", `${name}のバッジです`], ["image", `${BASE}/e2e/icon-192.png`, "192x192"]] });
      const a = await publish(me, { kind: 8, content: "", tags: [["a", `30009:${me.pk}:${d}`], ["p", friend.pk]] });
      shownPairs.push(["a", `30009:${me.pk}:${d}`], ["e", a.id]);
    }
    await publish(friend, { kind: 10008, content: "", tags: shownPairs });
    await publish(friend, { kind: 30009, content: "", tags: [["d", "tour-thanks"], ["name", "いつもありがとう"], ["image", `${BASE}/e2e/noroshi-art.png`]] });
    await publish(friend, { kind: 8, content: "", tags: [["a", `30009:${friend.pk}:tour-thanks`], ["p", me.pk]] });
    for (let i = 0; i < 6; i++) await note(friend, `のろしの投稿 ${i + 1}：今日は丘の上から合図を送ります #noroshi`, 60 * (i + 1));
    const first = await note(me, "はじめての投稿です。よろしくお願いします", 30);
    await publish(friend, { kind: 1, created_at: now() - 20, content: "ようこそ！これからよろしく🔥", tags: [["e", first.id, "", "root"], ["p", me.pk]] });
    // DM の会話が見えるように（相手から 3 通・自分から 2 通）
    const talk = [
      [friend, "こんばんは！今日の勉強会、何時からでしたっけ？", 900],
      [me, "19時からです！ハードウェアウォレットがあれば持ってきてください", 840],
      [friend, "了解です", 600],
      [friend, "じゃあ19時に駅前で 🔥", 590],
      [me, "楽しみにしています", 300],
    ];
    for (const [from, text, ago] of talk) {
      const to = from === me ? friend : me;
      const rumor = { kind: 14, created_at: now() - ago, content: text, tags: [["p", to.pk]] };
      await sendRaw(nip59.wrapEvent(rumor, from.sk, me.pk));
      if (from === me) await sendRaw(nip59.wrapEvent(rumor, from.sk, friend.pk));
    }
    // ホームの上の Kemuri ・合図と、右の列の話題が見えるように
    const story = (text) => ({ kind: 20, content: text, created_at: now() - 300, tags: [["t", "noroshi-story"], ["expiration", String(now() + 86400)]] });
    await publish(friend, story("朝の焚き火"));
    await publish(friend, { kind: 30315, content: "☕ 休憩中", tags: [["d", "general"], ["expiration", String(now() + 3600)]] });
    const others = ["みか", "とむ", "サトコ"].map((n) => user(n));
    for (const o of others) {
      await profile(o);
      await publish(o, story(`${o.name} の Kemuri`));
    }
    // 広場の話の輪が写るように（TOUR_PLAZA=1 のとき）：同じタグ・同じことば・あいさつ・同じ投稿への返信と、話題のない人
    const plazaPeople = [];
    if (process.env.TOUR_PLAZA) {
      const say = async (name, content, ago, tags = []) => {
        const u = plazaPeople.find((x) => x.name === name) ?? user(name);
        if (!plazaPeople.includes(u)) {
          plazaPeople.push(u);
          await profile(u);
        }
        return publish(u, { kind: 1, created_at: now() - ago, content, tags });
      };
      await say("hodler_mika", "今日のブロック、手数料が高い #bitcoin", 500, [["t", "bitcoin"]]);
      await say("ノード太郎", "ノードを立て直しました #bitcoin", 420, [["t", "bitcoin"]]);
      await say("lnとむ", "チャネルを開けた #bitcoin", 360, [["t", "bitcoin"]]);
      await say("ラーメン部", "今夜は家系ラーメンにする", 300);
      await say("麺好き", "ラーメンなら味噌派です", 280);
      await say("あさひ", "おはようございます☀️", 240);
      await say("こむぎ", "おはよう〜 今日も寒い", 200);
      const root = await say("サトシ", "週末の勉強会、場所どこにしよう", 600);
      await say("ナカモ", "駅前のカフェはどうですか", 150, [["e", root.id, "", "root"], ["p", plazaPeople.find((x) => x.name === "サトシ").pk]]);
      await say("さんぽ", "ひとりで川べりを散歩", 100);
      // ラジオ体操のカードが写るように：友だちが日本時間の朝（6 時半）に、この 10 日のうち何日か投稿する
      const t = now();
      const jstMidnight = t - ((t + 9 * 3600) % 86400);
      for (const d of [0, 1, 2, 4, 5, 8, 9]) {
        const at = jstMidnight - d * 86400 + 6.5 * 3600;
        if (at < t) await publish(friend, { kind: 1, created_at: at, content: "ラジオ体操、行ってきました" });
      }
    }
    // 前のフォロー一覧と同じ秒にならないよう、1 秒あとの時刻で
    await publish(me, { kind: 3, created_at: now() + 1, tags: [friend, ...others, ...plazaPeople].map((p) => ["p", p.pk]) });
    const liked = await note(others[0], "今夜は勉強会でした #bitcoin #noroshi", 400);
    for (const o of [friend, others[1], others[2]]) await publish(o, { kind: 7, content: "+", tags: [["e", liked.id], ["p", others[0].pk]] });
    // 文字スタンプ・のろしスタンプのリアクション（Misskey 風のリアクションの並びが写るように）
    const stampUrl = (code) => `${BASE}/e2e/icon-192.png#${code}`;
    for (const [o, code] of [[friend, "noroshi_moji_erai"], [others[1], "noroshi_moji_erai"], [others[2], "noroshi_moji_wakaru"], [friend, "noroshi_iine"]])
      await publish(o, { kind: 7, content: `:${code}:`, tags: [["e", first.id], ["p", me.pk], ["emoji", code, stampUrl(code)]] });
    await publish(others[0], { kind: 7, content: "🔥", tags: [["e", first.id], ["p", me.pk]] });
    // DM（会話の見た目が写るように）
    await sendRaw(nip17.wrapEvent(friend.sk, { publicKey: me.pk }, "今夜の勉強会、何時からでしたっけ？"));
    await sendRaw(nip17.wrapEvent(friend.sk, { publicKey: me.pk }, "了解です！じゃあ 19 時に"));
    // TOUR_ACCENT=misskey などで、アクセントの色を変えて撮る。TOUR_PREFS='{"actionStyle":"candy"}' でほかの設定も
    const page = await open(me, { width: Number(process.env.TOUR_W ?? 390), height: Number(process.env.TOUR_H ?? 844), prefs: { ...(process.env.TOUR_ACCENT ? { accent: process.env.TOUR_ACCENT } : {}), ...JSON.parse(process.env.TOUR_PREFS || "{}") } });
    const routes = (process.env.TOUR_ROUTES ?? "/,/me,/alerts,/dm,/settings,/search,/discover,/communities,/groups,/constellation,/events,/live,/live-new,/scheduled,/drafts,/stamps,/saved,/footprints,/profile-edit,/compose,/highlights,/account-add,/home-feeds,/close-friends,/story-new,/user/ME,/user/FRIEND,/thread/NOTE,/dm/FRIEND").split(",").map((r) => r.replace("ME", me.pk).replace("FRIEND", friend.pk).replace("NOTE", first.id));
    for (const r of routes) {
      await page.goto(`${BASE}${r}`);
      await sleep(2500);
      const name = r === "/" ? "home" : r.replace(/^\//, "").replace(/[/[\]]/g, "_").slice(0, 40);
      await page.screenshot({ path: path.join(dir, `${name}.png`) });
      // 下のほうも見る（長い画面）
      await page.mouse.move(195, 500);
      await page.mouse.wheel(0, 700);
      await sleep(700);
      await page.screenshot({ path: path.join(dir, `${name}-2.png`) });
    }
    // 投稿画面の下の段（TOUR_COMPOSE=1 のとき）：文字を打ったところと、「そのほか」を開いたところ
    if (process.env.TOUR_COMPOSE) {
      await page.goto(`${BASE}/compose`);
      await sleep(1500);
      await page.getByPlaceholder("いまどうしてる？").filter({ visible: true }).first().fill("今日は丘の上から合図を送ります");
      await sleep(400);
      await page.screenshot({ path: path.join(dir, "compose-typed.png") });
      await page.getByLabel("そのほかの道具").filter({ visible: true }).first().click();
      await sleep(500);
      await page.screenshot({ path: path.join(dir, "compose-more.png") });
    }
    // はじめての人が見る画面（TOUR_FRESH=1 のとき）：ログイン、作ったばかりのアカウントのホーム・通知・DM・メニュー
    if (process.env.TOUR_FRESH) {
      const gate = await openFresh({ width: Number(process.env.TOUR_W ?? 390), height: Number(process.env.TOUR_H ?? 844), terms: false });
      await sleep(2500);
      await gate.screenshot({ path: path.join(dir, "fresh-guide.png") });
      await gate.getByRole("button", { name: "使い方をとばす" }).click();
      await sleep(600);
      await gate.screenshot({ path: path.join(dir, "fresh-terms.png") });
      await gate.context().close();
      const fresh = await openFresh({ width: Number(process.env.TOUR_W ?? 390), height: Number(process.env.TOUR_H ?? 844) });
      await sleep(2500);
      await fresh.screenshot({ path: path.join(dir, "fresh-login.png") });
      await fresh.mouse.move(195, 500);
      await fresh.mouse.wheel(0, 700);
      await sleep(700);
      await fresh.screenshot({ path: path.join(dir, "fresh-login-2.png") });
      await fresh.goto(BASE);
      await sleep(1500);
      await createAccount(fresh, "はじめての人", "tour-password-1");
      await sleep(3000);
      await fresh.screenshot({ path: path.join(dir, "fresh-after-create.png") });
      for (const r of ["/", "/alerts", "/dm", "/me", "/search", "/compose"]) {
        await fresh.goto(`${BASE}${r}`);
        await sleep(2500);
        await fresh.screenshot({ path: path.join(dir, `fresh-${r === "/" ? "home" : r.slice(1)}.png`) });
      }
    }
    // 広場（TOUR_PLAZA=1 のとき）：開いたところと、上の「いまの話題」を順に押したところ
    if (process.env.TOUR_PLAZA) {
      await page.goto(BASE);
      await page.getByRole("tab", { name: "広場", exact: true }).click();
      await sleep(4500);
      await page.screenshot({ path: path.join(dir, "plaza.png") });
      // 人を押したときの札（リアクションと「話す」）
      const someone = page.getByLabel(/（押すとリアクション・話しかける）$/).first();
      if (await someone.count()) {
        await someone.click();
        await sleep(700);
        await page.screenshot({ path: path.join(dir, "plaza-peek.png") });
        await page.keyboard.press("Escape");
      }
      const unfold = page.getByRole("button", { name: "話題のカードを出す" });
      if (await unfold.count()) await unfold.click();
      await sleep(600);
      await page.screenshot({ path: path.join(dir, "plaza-cards.png") });
      const chips = page.getByLabel("いまの話題").getByRole("button");
      const n = await chips.count();
      for (let i = 0; i < n; i++) {
        await chips.nth(i).click();
        await sleep(1500);
        await page.screenshot({ path: path.join(dir, `plaza-topic-${i + 1}.png`) });
      }
      // 広場のようす（話題ごとに、だれが何を書いたか）
      if ((await page.getByLabel("広場のようす", { exact: true }).count()) === 0) {
        await page.getByRole("button", { name: "広場のメニュー" }).click();
        await page.getByRole("button", { name: /^広場のようす/ }).click();
      }
      await sleep(1200);
      await page.screenshot({ path: path.join(dir, "plaza-overview.png") });
    }
    // Amethyst・動画と写真（TOUR_MEDIA=1 のとき）：ライブ配信の画面とチャット、動画・写真の投稿、お絵かき
    if (process.env.TOUR_MEDIA) {
      await publish(friend, { kind: 30311, content: "", tags: [["d", "tour"], ["title", "丘の上から雑談配信"], ["summary", "ノードを立てながら、ゆるく話します"], ["status", "live"], ["streaming", "https://example.com/live.m3u8"], ["image", "https://example.com/x.png"], ["current_participants", "12"], ["p", friend.pk, "", "host"]] });
      const coord = `30311:${friend.pk}:tour`;
      for (const [u, text, ago] of [[others[0], "こんばんは！", 50], [others[1], "音きこえてます 🔥", 40], [friend, "ありがとう〜 今日はノードの話をします", 30], [others[2], "楽しみ", 20]])
        await publish(u, { kind: 1311, created_at: now() - ago, content: text, tags: [["a", coord, "", "root"]] });
      const clip = `${BASE}/e2e-media/clip.webm`;
      const v = await publish(friend, { kind: 21, created_at: now() - 10, content: "夕方の丘で撮りました", tags: [["title", "夕焼けの丘"], ["imeta", `url ${clip}`, "m video/webm", "dim 160x90", `image ${BASE}/e2e/noroshi-art.png`, "duration 75"]] });
      await publish(friend, { kind: 34236, created_at: now() - 8, content: "縦の動画", tags: [["d", "s"], ["title", "けむりの縦の動画"], ["imeta", `url ${clip}`, "m video/webm", "dim 90x160", `image ${BASE}/e2e/icon-512.png`, "duration 12"]] });
      await publish(friend, { kind: 20, created_at: now() - 5, content: "丘の上の写真です #のろし", tags: [["imeta", `url ${BASE}/e2e/noroshi-art.png`, "m image/png", "dim 1024x1024"], ["t", "のろし"]] });
      await page.goto(`${BASE}/stream/${nip19.naddrEncode({ kind: 30311, pubkey: friend.pk, identifier: "tour" })}`);
      await sleep(3000);
      await page.screenshot({ path: path.join(dir, "media-stream.png") });
      await page.goto(`${BASE}/thread/${v.id}`);
      await sleep(2500);
      await page.screenshot({ path: path.join(dir, "media-video-thread.png") });
      await page.goto(BASE);
      await sleep(3000);
      await page.screenshot({ path: path.join(dir, "media-home.png") });
      await page.mouse.move(195, 500);
      await page.mouse.wheel(0, 600);
      await sleep(800);
      await page.screenshot({ path: path.join(dir, "media-home-2.png") });
      await page.goto(`${BASE}/compose`);
      await sleep(1500);
      await composeTool(page, "落書き");
      await sleep(800);
      await sleep(700);
      const paperBox = await page.getByLabel(/^落書きの紙/).filter({ visible: true }).first().boundingBox();
      await page.mouse.move(paperBox.x + 40, paperBox.y + 60);
      await page.mouse.down();
      for (let i = 1; i <= 30; i++) await page.mouse.move(paperBox.x + 40 + i * (paperBox.width - 80) / 30, paperBox.y + 60 + Math.sin(i / 4) * 40);
      await page.mouse.up();
      await sleep(500);
      await page.screenshot({ path: path.join(dir, "media-draw.png") });
    }
    // リアクションのピッカー（TOUR_PICKER=1 のとき）
    if (process.env.TOUR_PICKER) {
      await page.goto(`${BASE}/thread/${first.id}`);
      await sleep(2500);
      await page.screenshot({ path: path.join(dir, "thread-reactions.png") });
      await page.getByLabel(/^リアクション \d+件。押すと絵文字/).first().click();
      await sleep(1200);
      await page.screenshot({ path: path.join(dir, "picker.png") });
    }
    return page;
  });
}
