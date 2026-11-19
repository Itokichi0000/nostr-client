// DM の機能：DM 用リレーがない相手・古い DM・グループ DM・返信とリアクション・はらって返信・投稿を DM で送る・ここから未読
import { nip17, nip19, nip59 } from "nostr-tools";
import path from "node:path";
import { BASE, RELAY, anims, configRelay, contacts, dmRelays, goInApp, note, now, open, profile, rumorsFor, sendRaw, sleep, test, until, user, visible, watchAnims, wrapAt } from "../harness.mjs";

test("DM：相手が DM 用リレー（kind 10050）を公開していないと、会話に注意が出る", async () => {
  const me = user("e2e-noinbox-me");
  const peer = user("e2e-noinbox-peer");
  const listed = user("e2e-inbox-peer");
  await profile(peer);
  await profile(listed);
  await dmRelays(listed, [RELAY]);
  const page = await open(me);
  await page.goto(`${BASE}/dm/${peer.pk}`);
  await until(() => visible(page, /DM を受け取るリレーを公開していません/), "一覧のない相手に注意が出ない", 15_000);
  // 公開している相手には出ない
  await page.goto(`${BASE}/dm/${listed.pk}`);
  await until(() => visible(page, "暗号化された会話"), "会話が開かない");
  await sleep(1500);
  if (await visible(page, /公開していません/)) throw new Error("一覧のある相手にも注意が出ている");
  return page;
});

test("DM：購読で読める数より前の DM は「もっと前の DM を読む」で読める", async () => {
  const me = user("e2e-older-me");
  const a = user("e2e-older-a");
  const b = user("e2e-older-b");
  await profile(a);
  await profile(b);
  // 新しい 519 件は a から、いちばん古い 1 件だけ b から（購読の limit 500 には入らない）
  const base = now() - 60;
  for (let i = 0; i < 519; i++) await sendRaw(wrapAt(a, me.pk, `msg ${i}`, base - i * 60, base - i * 60 - 5));
  await sendRaw(wrapAt(b, me.pk, "いちばん古い DM", base - 519 * 60, base - 519 * 60 - 5));
  const page = await open(me);
  await page.getByLabel(/^DM/).filter({ visible: true }).first().click();
  await until(() => visible(page, "e2e-older-a"), "DM の一覧に a が出ない", 30_000);
  await until(async () => (await page.getByLabel(/^e2e-older-a/).first().getAttribute("aria-label"))?.includes("msg 0"), "a の会話がいちばん新しい文になっていない", 30_000);
  if (await visible(page, "e2e-older-b")) throw new Error("購読だけで b の古い DM まで読めている（limit が効いていない）");
  await page.getByLabel("もっと前の DM を読む").click();
  await until(() => visible(page, "e2e-older-b"), "「もっと前の DM を読む」で古い DM が出ない", 30_000);
  return page;
});

test("グループ DM：作って送ると参加者全員に届き、届いたグループの DM も一覧に出る", async () => {
  const me = user("e2e-grp-me");
  const a = user("e2e-grp-a");
  const b = user("e2e-grp-b");
  await profile(a);
  await profile(b);
  await contacts(me, [a, b]);
  const page = await open(me);
  await page.goto(`${BASE}/dm/new-group`);
  await page.getByLabel("グループの名前").fill("のろし会");
  for (const u of [a, b]) {
    await page.getByLabel("参加者を探す").fill(u.name);
    await page.getByLabel(`${u.name} を足す`).click();
  }
  await page.getByText("3 人で始める").click();
  await page.getByLabel("メッセージ", { exact: true }).fill("グループのテスト");
  await page.getByLabel("送信", { exact: true }).click();
  for (const u of [a, b]) {
    await until(
      async () =>
        (await rumorsFor(u, (r) => r.content === "グループのテスト")).some((r) => {
          const ps = r.tags.filter((t) => t[0] === "p").map((t) => t[1]);
          return ps.includes(a.pk) && ps.includes(b.pk) && r.tags.some((t) => t[0] === "subject" && t[1] === "のろし会");
        }),
      `${u.name} にグループの DM が届かない（宛先・名前つき）`,
      20_000,
    );
  }
  // a が、自分（me）と b に送ったグループの DM：一覧に 1 つのグループとして出る
  const c = user("e2e-grp-c");
  await profile(c);
  // NIP-17：中身（rumor）の p タグに参加者全員を入れ、1 人ずつ封筒に入れる
  // （nostr-tools の wrapManyEvents は、それぞれの封筒に宛先 1 人の p タグしか入れないので使わない）
  const groupRumor = { kind: 14, content: "べつのグループから", created_at: now(), tags: [["p", me.pk], ["p", a.pk], ["subject", "焚き火の会"]] };
  for (const to of [me, a]) await sendRaw(nip59.wrapEvent(groupRumor, c.sk, to.pk));
  await page.goto(`${BASE}/dm`);
  await until(() => visible(page, "焚き火の会"), "受け取ったグループの DM が、グループとして一覧に出ない", 15_000);
  await page.getByText("焚き火の会").first().click();
  await until(() => visible(page, "べつのグループから"), "グループの会話にメッセージが出ない");
  await until(() => visible(page, "e2e-grp-c"), "グループで、送った人の名前が出ない");
  return page;
});

/** グループ（me・a・b）の中身（rumor）を、送った人から me に届ける。届けた rumor（id つき）を返す */
let groupClock = 0;
async function groupSay(from, others, content, extra = []) {
  const tags = [...others.filter((u) => u.pk !== from.pk).map((u) => ["p", u.pk]), ["subject", "週末の会"], ...extra];
  // 届いた順に並ぶよう、1 秒ずつ進める（はじめて開いたときより後の時刻にして、未読にする）
  groupClock = Math.max(groupClock + 1, now() + 2);
  const rumor = { kind: 14, content, created_at: groupClock, tags };
  const me = others.find((u) => u.name.endsWith("-me"));
  const wrap = nip59.wrapEvent(rumor, from.sk, me.pk);
  await sendRaw(wrap);
  return nip59.unwrapEvent(wrap, me.sk);
}

test("グループ DM（LINE・Discord のような機能）：投票・メンション・編集・送信取消・アナウンス・アイコン・呼び名。他人のメッセージは取り消せない", async () => {
  const me = user("e2e-gx-me");
  const a = user("e2e-gx-a");
  const b = user("e2e-gx-b");
  for (const u of [me, a, b]) await profile(u);
  const all = [me, a, b];
  // はじめて読み込むときは、それまでの DM を既読として始めるので、開いてから届ける
  const page = await open(me);
  await page.goto(`${BASE}/dm`);
  await sleep(1500);
  const first = await groupSay(a, all, "みんなで決めよう");
  const poll = await groupSay(a, all, "📊 いつにする？\n1. 土曜\n2. 日曜", [["noroshi-poll", "いつにする？", "single"], ["noroshi-option", "土曜"], ["noroshi-option", "日曜"]]);
  await groupSay(b, all, "📊 「日曜」に投票しました", [["noroshi-vote", poll.id, "1"]]);
  await groupSay(a, all, `nostr:${nip19.npubEncode(me.pk)} 見てね`);
  // b が a のメッセージを取り消そう・書き換えようとしても効かない
  await groupSay(b, all, "メッセージの送信を取り消しました", [["noroshi-unsend", first.id]]);
  await groupSay(b, all, "のっとり", [["noroshi-edit", first.id]]);
  await groupSay(a, all, "このグループでの呼び名を「あーちゃん」にしました", [["noroshi-nick", "あーちゃん"]]);
  await until(() => visible(page, "週末の会"), "グループが一覧に出ない", 15_000);
  // 一覧に、メンションの印
  await until(async () => (await page.getByLabel(/^週末の会.*あなたへのメンションあり/).count()) > 0, "一覧にメンションの印が出ない");
  await page.getByText("週末の会").first().click();
  await until(() => visible(page, "あなたへのメンションがあります"), "メンションへ移る帯が出ない", 15_000);
  // 他人の送信取消・編集は効かない
  await until(() => visible(page, "みんなで決めよう"), "他人の送信取消で、ほかの人のメッセージが消えた");
  if (await visible(page, "のっとり")) throw new Error("他人の編集が、ほかの人のメッセージを書き換えた（または裏の知らせが吹き出しに出た）");
  if (await visible(page, "e2e-gx-b がメッセージの送信を取り消しました")) throw new Error("ほかの人のメッセージを指した送信取消の知らせが出ている");
  // 呼び名
  await until(() => visible(page, /呼び名を「あーちゃん」にしました/), "呼び名の知らせが出ない");
  // 投票：b の答えが数に入り、押すと自分の答えを送る
  await until(async () => (await page.getByLabel(/^日曜、1 票/).count()) > 0, "投票のカードに、ほかの人の答えが数えられていない");
  await page.getByLabel(/^土曜、0 票/).first().click();
  await until(
    async () => (await rumorsFor(a, (r) => r.tags.some((t) => t[0] === "noroshi-vote" && t[1] === poll.id && t[2] === "0"))).length > 0,
    "投票の答えが参加者に届かない",
    20_000,
  );
  await until(async () => (await page.getByLabel(/^土曜、1 票、選んでいます/).count()) > 0, "自分の答えが数に入らない");
  // メンション：「@」で参加者の候補、選ぶと nostr:npub… で送る
  const box = page.getByLabel("メッセージ", { exact: true });
  await box.fill("@e2e-gx");
  await page.getByLabel("@e2e-gx-b を入れる").click();
  await page.getByLabel("送信", { exact: true }).click();
  await until(
    async () => (await rumorsFor(a, (r) => r.content.includes(`nostr:${nip19.npubEncode(b.pk)}`))).length > 0,
    "メンションが nostr:npub… で送られない",
    20_000,
  );
  // 編集：自分のメッセージを書き直す
  await box.fill("まちがい");
  await page.getByLabel("送信", { exact: true }).click();
  await until(() => visible(page, "まちがい"), "送ったメッセージが出ない");
  await page.getByLabel(/：まちがい$/).first().click({ delay: 700 });
  await page.getByText("編集", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "メッセージを編集中"), "編集の帯が出ない");
  await box.fill("なおした");
  await page.getByLabel("送信", { exact: true }).click();
  await until(async () => (await visible(page, "なおした")) && (await visible(page, "編集済み")), "書き直した文と「編集済み」が出ない");
  if (await visible(page, "まちがい")) throw new Error("書き直したあとも、前の文が出ている");
  await until(async () => (await rumorsFor(a, (r) => r.content === "なおした" && r.tags.some((t) => t[0] === "noroshi-edit"))).length > 0, "編集が参加者に届かない", 20_000);
  // 送信取消
  await page.getByLabel(/：なおした$/).first().click({ delay: 700 });
  await page.getByText("送信を取り消す", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, /がメッセージの送信を取り消しました/), "送信取消の知らせが出ない");
  await until(async () => !(await visible(page, "なおした")), "取り消したメッセージが消えない");
  // アナウンス
  await page.getByLabel(/：みんなで決めよう$/).first().click({ delay: 700 });
  await page.getByText("そのほか…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("アナウンスする（みんなの上に出す）", { exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await page.getByLabel(/^アナウンス：みんなで決めよう/).count()) > 0, "アナウンスの帯が出ない");
  await until(async () => (await rumorsFor(a, (r) => r.tags.some((t) => t[0] === "noroshi-announce" && t[1] === first.id))).length > 0, "アナウンスが参加者に届かない", 20_000);
  if (process.env.E2E_SHOTS) await page.screenshot({ path: path.join(process.env.E2E_SHOTS, "group-chat.png") });
  // グループの設定：アイコン
  await page.getByLabel("グループの設定").first().click();
  await page.getByLabel("アイコン 🔥").click();
  await until(async () => (await rumorsFor(a, (r) => r.tags.some((t) => t[0] === "noroshi-icon" && t[1] === "🔥"))).length > 0, "アイコンが参加者に届かない", 20_000);
  await until(async () => (await page.getByLabel("グループのアイコン 🔥").count()) > 0, "グループのアイコンが変わらない");
  if (process.env.E2E_SHOTS) await page.screenshot({ path: path.join(process.env.E2E_SHOTS, "group-settings.png") });
  return page;
});

test("DM：吹き出しの長押しで返信でき、相手のリアクションが吹き出しの下に出る", async () => {
  const me = user("e2e-dmrr-me");
  const friend = user("e2e-dmrr-friend");
  await profile(friend);
  const wrap = nip17.wrapEvent(friend.sk, { publicKey: me.pk }, "返信してね");
  await sendRaw(wrap);
  const target = nip59.unwrapEvent(wrap, me.sk);
  const page = await open(me);
  await page.goto(`${BASE}/dm/${friend.pk}`);
  await until(() => visible(page, "返信してね"), "届いた DM が出ない", 15_000);
  await page.getByLabel(/：返信してね$/).first().click({ delay: 700 });
  await page.getByText("返信", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, /に返信$/), "返信先が入力欄の上に出ない");
  await page.getByLabel("メッセージ", { exact: true }).fill("これが返信");
  await page.getByLabel("送信", { exact: true }).click();
  await until(
    async () => (await rumorsFor(friend, (r) => r.content === "これが返信")).some((r) => r.tags.some((t) => t[0] === "e" && t[1] === target.id)),
    "返信に、返信先（e タグ）が入っていない",
    15_000,
  );
  // 相手が付けたリアクション（kind 7 を封筒に入れて送る）
  await sendRaw(nip59.wrapEvent({ kind: 7, content: "🔥", created_at: now(), tags: [["p", me.pk], ["e", target.id]] }, friend.sk, me.pk));
  await until(() => visible(page, "🔥"), "相手のリアクションが吹き出しの下に出ない", 15_000);
  return page;
});

test("DM：開いているあいだに届いた吹き出しだけが下からふわっと浮かび（前からあるものは動かない）、送れなかったときは「送れませんでした」がふわっと出て小さく首を振る", async () => {
  const me = user("e2e-dmmotion-me");
  const friend = user("e2e-dmmotion-friend");
  await profile(friend);
  // 1 時間前に届いていた DM（開いたときに並んでいるもの。動かさない）
  await sendRaw(nip59.wrapEvent({ kind: 14, content: "前からあるメッセージ", created_at: now() - 3600, tags: [["p", me.pk]] }, friend.sk, me.pk));
  const page = await open(me);
  await watchAnims(page);
  await goInApp(page, `/dm/${friend.pk}`);
  await until(() => visible(page, "前からあるメッセージ"), "前に届いた DM が出ない", 15_000);
  await sleep(1200);
  const rose = async (text) => (await anims(page)).some((a) => a.frames.includes("translateY(12px)") && a.text.includes(text));
  if (await rose("前からあるメッセージ")) throw new Error("開いたときに並んでいた吹き出しまで浮かび上がった");
  // 開いているあいだに届いた DM は、下からふわっと浮かぶ
  await sendRaw(nip17.wrapEvent(friend.sk, { publicKey: me.pk }, "いま届いたよ"));
  await until(() => visible(page, "いま届いたよ"), "開いているあいだに届いた DM が出ない", 15_000);
  await until(() => rose("いま届いたよ"), "届いた吹き出しが浮かび上がらない", 3000);
  // 送れなかったとき：「送信中」から「送れませんでした」へ、ぱっと替わらずふわっと出て、小さく首を振る
  await configRelay({ rejectKinds: [1059] });
  try {
    await page.getByLabel("メッセージ", { exact: true }).fill("とどかないメッセージ");
    await page.getByLabel("送信", { exact: true }).click();
    await until(() => visible(page, "送れませんでした · 押して送り直す"), "断られても「送れませんでした」が出ない", 30_000);
    await sleep(600);
    const list = await anims(page);
    if (!list.some((a) => a.frames.includes("translateX(-5px)") && a.text.includes("送れませんでした"))) throw new Error("送れなかったのに、小さく首を振らない");
    if (!list.some((a) => /0% \{ opacity: 0(\.01)?; \}/.test(a.frames) && a.text.includes("送れませんでした"))) throw new Error("「送れませんでした」がぱっと出た（ふわっと出ない）");
  } finally {
    await configRelay(null);
  }
  return page;
});

test("DM：吹き出しを左へはらうと返信（少しだけでは返信にならない・境目を越えると「コトッ」・右へは動かない）", async () => {
  const me = user("e2e-dmswipe-me");
  const friend = user("e2e-dmswipe-friend");
  await profile(friend);
  const wrap = nip17.wrapEvent(friend.sk, { publicKey: me.pk }, "はらって返信してね");
  await sendRaw(wrap);
  const target = nip59.unwrapEvent(wrap, me.sk);
  const page = await open(me);
  await goInApp(page, `/dm/${friend.pk}`);
  await until(() => visible(page, "はらって返信してね"), "届いた DM が出ない", 15_000);
  // 手ごたえの名前を記録させる（lib/feedback.ts の record）
  await page.evaluate(() => (window.__noroshiFeel = []));
  const bubble = page.getByLabel(/：はらって返信してね$/).first();
  const swipe = async (dx) => {
    const b = await bubble.boundingBox();
    const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 1; i <= 12; i++) {
      await page.mouse.move(x + (dx * i) / 12, y);
      await sleep(16);
    }
    await page.mouse.up();
    await sleep(500);
  };
  const replying = () => visible(page, /に返信$/);
  await swipe(-30);
  if (await replying()) throw new Error("少しはらっただけで返信になった");
  await swipe(120);
  if (await replying()) throw new Error("右へはらって返信になった（iPhone の「戻る」と重なる）");
  await swipe(-120);
  await until(replying, "左へはらっても、返信先が入力欄の上に出ない", 3000);
  if (!(await page.evaluate(() => window.__noroshiFeel.includes("snap")))) throw new Error("境目を越えたときに手ごたえがない");
  // はらったあと、吹き出しは元の位置に戻る
  const back = await bubble.evaluate((el) => {
    let e = el;
    while (e && !getComputedStyle(e).transform.startsWith("matrix")) e = e.parentElement;
    return e ? new DOMMatrix(getComputedStyle(e).transform).e : 0;
  });
  if (Math.abs(back) > 1) throw new Error(`はらったあと、吹き出しが元の位置に戻らない（${back}）`);
  await page.getByLabel("メッセージ", { exact: true }).fill("はらって返信した");
  await page.getByLabel("送信", { exact: true }).click();
  await until(
    async () => (await rumorsFor(friend, (r) => r.content === "はらって返信した")).some((r) => r.tags.some((t) => t[0] === "e" && t[1] === target.id)),
    "はらって返信したのに、返信先（e タグ）が入っていない",
    15_000,
  );
  return page;
});

test("DM：ふつうのメッセージアプリと同じく、ダブルタップで ❤️・転送・自分の画面から消す・下書きが残る", async () => {
  const me = user("e2e-dmapp-me");
  const friend = user("e2e-dmapp-friend");
  const other = user("e2e-dmapp-other");
  await profile(friend);
  await profile(other);
  await sendRaw(nip59.wrapEvent({ kind: 14, created_at: now() - 60, content: "ほかの会話", tags: [["p", me.pk]] }, other.sk, me.pk));
  const first = nip59.wrapEvent({ kind: 14, created_at: now() - 30, content: "ダブルタップしてね", tags: [["p", me.pk]] }, friend.sk, me.pk);
  await sendRaw(first);
  const target = nip59.unwrapEvent(first, me.sk);
  await sendRaw(nip59.wrapEvent({ kind: 14, created_at: now() - 20, content: "これは消すもの", tags: [["p", me.pk]] }, friend.sk, me.pk));
  const page = await open(me);
  await page.goto(`${BASE}/dm/${friend.pk}`);
  await until(() => visible(page, "これは消すもの"), "届いた DM が出ない", 15_000);
  // ダブルタップで ❤️（相手に kind 7 が届く）
  await page.getByLabel(/：ダブルタップしてね$/).first().dblclick();
  await until(
    async () => (await rumorsFor(friend, (r) => r.kind === 7 && r.content === "❤️")).some((r) => r.tags.some((t) => t[0] === "e" && t[1] === target.id)),
    "ダブルタップで ❤️ が付かない",
    15_000,
  );
  // 長押し → 転送 → ほかの会話へ
  await page.getByLabel(/：ダブルタップしてね$/).first().click({ delay: 700 });
  await page.getByText("転送", { exact: true }).filter({ visible: true }).first().click();
  await page.getByLabel(`${other.name} に転送`).click();
  await until(async () => (await rumorsFor(other, (r) => r.kind === 14 && r.content === "ダブルタップしてね")).length > 0, "転送したメッセージが、ほかの会話の相手に届かない", 15_000);
  // 長押し → 自分の画面から消す（確かめてから）。開き直しても出ない
  await page.getByLabel(/：これは消すもの$/).first().click({ delay: 700 });
  await page.getByText("そのほか…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("自分の画面から消す", { exact: true }).filter({ visible: true }).first().click();
  await until(async () => page.dialogs.some((d) => d.includes("自分の画面から消しますか")), "消す前に確かめていない");
  await until(async () => !(await visible(page, "これは消すもの")), "消したメッセージが残っている");
  // 書きかけは、ほかの画面へ行って戻っても残る
  await page.getByLabel("メッセージ", { exact: true }).fill("書きかけの文");
  await sleep(300);
  await page.goto(`${BASE}/dm`);
  await until(async () => (await page.getByLabel(new RegExp(`^${other.name}(、未読|。)`)).count()) > 0, "一覧が出ない", 10_000);
  await page.goto(`${BASE}/dm/${friend.pk}`);
  await until(() => visible(page, "ダブルタップしてね"), "会話が出ない", 15_000);
  if (await visible(page, "これは消すもの")) throw new Error("開き直すと、消したメッセージがまた出る");
  await until(async () => (await page.getByLabel("メッセージ", { exact: true }).inputValue()) === "書きかけの文", "書きかけ（下書き）が残っていない");
  return page;
});

test("DM：入力欄に打っているあいだ、吹き出しを描き直さない（前は 1 文字ごとに会話の吹き出しを全部描き直していた）", async () => {
  const me = user("e2e-dmtype-me");
  const friend = user("e2e-dmtype-friend");
  await profile(friend);
  for (let i = 0; i < 12; i++) {
    await sendRaw(nip59.wrapEvent({ kind: 14, created_at: now() - 120 + i, content: `打つあいだのメッセージ ${i}`, tags: [["p", me.pk]] }, friend.sk, me.pk));
  }
  const page = await open(me);
  await page.goto(`${BASE}/dm/${friend.pk}`);
  await until(() => visible(page, "打つあいだのメッセージ 11"), "届いた DM が出ない", 15_000);
  // 読み込み・既読の印が落ち着いてから数える
  await sleep(1500);
  await page.evaluate(() => (window.__noroshiRenderTally = {}));
  const typed = "こんにちは、元気ですか";
  await page.getByLabel("メッセージ", { exact: true }).pressSequentially(typed, { delay: 40 });
  const n = await page.evaluate(() => window.__noroshiRenderTally?.DmBubble ?? 0);
  // 1 文字ごとに 12 個の吹き出しを描き直すと 100 回を超える。届いたものなどで 1 回描き直すくらいは許す
  if (n > 12) throw new Error(`打っているあいだに吹き出しを ${n} 回描き直した（${typed.length} 文字）`);
  if ((await page.getByLabel("メッセージ", { exact: true }).inputValue()) !== typed) throw new Error("打った文が入力欄に残っていない");
  // 打った文は、そのまま送れる（入力欄も空になる）
  await page.getByLabel("送信", { exact: true }).click();
  await until(async () => (await rumorsFor(friend, (r) => r.kind === 14 && r.content === typed)).length > 0, "打った文が相手に届かない", 15_000);
  await until(async () => (await page.getByLabel("メッセージ", { exact: true }).inputValue()) === "", "送ったあと入力欄が空にならない");
  return page;
});

test("DM：投稿を「DM で送る」で会話に送れ、届いた投稿・プロフィールは中身ごとカードで出る（X の DM 共有）", async () => {
  const me = user("e2e-dmshare-me");
  const friend = user("e2e-dmshare-friend");
  const author = user("e2e-dmshare-author");
  await profile(friend);
  await profile(author);
  const post = await note(author, "DM で共有する投稿の本文", 120);
  // 最近の会話に friend がいる
  await sendRaw(nip59.wrapEvent({ kind: 14, created_at: now() - 60, content: "やあ", tags: [["p", me.pk]] }, friend.sk, me.pk));
  const page = await open(me);
  await page.goto(`${BASE}/dm`);
  await until(async () => (await page.getByLabel(new RegExp(`^${friend.name}(、未読|。)`)).count()) > 0, "一覧が出ない", 15_000);
  // 投稿の「⋯」→「DM で送る」→ 相手を選び、ひとこと添えて送る
  await page.goto(`${BASE}/thread/${post.id}`);
  await until(() => visible(page, "DM で共有する投稿の本文"), "投稿が出ない", 15_000);
  await page.getByLabel("その他の操作").first().click();
  await page.getByText("共有・コピー", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("DM で送る", { exact: true }).filter({ visible: true }).first().click();
  await until(() => page.getByLabel("添えるひとこと").isVisible(), "DM で送る画面が開かない");
  await page.getByLabel("添えるひとこと").fill("これ見て！");
  await page.getByRole("checkbox", { name: friend.name, exact: true }).first().click();
  await page.getByRole("button", { name: "送る", exact: true }).click();
  let sent;
  await until(
    async () => {
      sent = (await rumorsFor(friend, (r) => r.kind === 14 && r.pubkey === me.pk && r.content.startsWith("これ見て！")))[0];
      return !!sent;
    },
    "DM で送った投稿が相手に届かない",
    15_000,
  );
  const ref = sent.content.match(/nostr:(nevent1[0-9a-z]+|note1[0-9a-z]+)/)?.[1];
  if (!ref || nip19.decode(ref).data.id !== post.id && nip19.decode(ref).data !== post.id) throw new Error(`送った DM に投稿の参照がない：${sent.content}`);
  if (!sent.tags.some((t) => t[0] === "q" && t[1] === post.id)) throw new Error("送った DM に q タグ（引用）がない");
  if (sent.tags.some((t) => t[0] === "p" && t[1] === author.pk)) throw new Error("投稿の作者が DM の宛先（p タグ）に入っている");
  // 自分の会話では、投稿が中身ごとカードで出る（「[投稿]」の文字ではなく）
  await page.goto(`${BASE}/dm/${friend.pk}`);
  await until(() => visible(page, "DM で共有する投稿の本文"), "送った投稿がカードで出ない", 15_000);
  if (await visible(page, "[投稿]")) throw new Error("投稿の参照が「[投稿]」のまま出ている");
  await until(() => visible(page, "これ見て！"), "添えたひとことが出ない");
  // 相手から届いたプロフィールだけのメッセージは、プロフィールのカード
  await sendRaw(nip59.wrapEvent({ kind: 14, created_at: now(), content: `nostr:${nip19.npubEncode(author.pk)}`, tags: [["p", me.pk]] }, friend.sk, me.pk));
  await until(() => visible(page, "プロフィールを見る ›"), "プロフィールのカードが出ない", 15_000);
  // 一覧の最後の 1 行は、長い nostr: の文字列ではなく「［プロフィール］」
  await page.goto(`${BASE}/dm`);
  await until(() => visible(page, "［プロフィール］"), "一覧の最後のひとことに参照の文字列が出ている", 15_000);
  return page;
});

test("DM：開くと「ここから未読」の線が出て、メッセージを会話の上に固定できる（開き直しても残る）", async () => {
  const me = user("e2e-dmpin-me");
  const friend = user("e2e-dmpin-friend");
  await profile(friend);
  await sendRaw(nip59.wrapEvent({ kind: 14, created_at: now() - 600, content: "前に読んだメッセージ", tags: [["p", me.pk]] }, friend.sk, me.pk));
  const page = await open(me);
  await page.goto(`${BASE}/dm/${friend.pk}`);
  await until(() => visible(page, "前に読んだメッセージ"), "届いた DM が出ない", 15_000);
  if (await visible(page, "ここから未読")) throw new Error("読んだメッセージしかないのに「ここから未読」が出る");
  await page.goto(`${BASE}/dm`);
  await sleep(500);
  // 一覧にいるあいだに新しく届く
  await sendRaw(nip59.wrapEvent({ kind: 14, created_at: now() + 1, content: "待ち合わせは駅の北口で", tags: [["p", me.pk]] }, friend.sk, me.pk));
  await sendRaw(nip59.wrapEvent({ kind: 14, created_at: now() + 2, content: "よろしく", tags: [["p", me.pk]] }, friend.sk, me.pk));
  await until(async () => (await page.getByLabel(new RegExp(`^${friend.name}、未読`)).count()) > 0, "新しい DM が未読にならない", 15_000);
  await page.goto(`${BASE}/dm/${friend.pk}`);
  await until(() => visible(page, "待ち合わせは駅の北口で"), "新しい DM が出ない", 15_000);
  await until(() => visible(page, "ここから未読"), "「ここから未読」の線が出ない");
  // 長押し →「会話の上に固定」
  await page.getByLabel(/：待ち合わせは駅の北口で$/).first().click({ delay: 700 });
  await page.getByText("そのほか…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("会話の上に固定（自分だけ）", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "固定したメッセージ"), "固定したメッセージが上に出ない");
  await page.reload();
  await until(() => visible(page, "固定したメッセージ"), "開き直すと固定が消えている", 15_000);
  // 開き直したら読んだので、もう線は出ない
  if (await visible(page, "ここから未読")) throw new Error("読んだあと開き直しても「ここから未読」が出る");
  await page.getByLabel("固定を外す", { exact: true }).click();
  await until(async () => !(await visible(page, "固定したメッセージ")), "固定を外せない");
  return page;
});
