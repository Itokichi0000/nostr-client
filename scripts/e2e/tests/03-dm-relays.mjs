// DM のリレー：相手・自分の DM 用リレーの認証（NIP-42）・返事をしないリレー・前の DM の読み直し・送れなかったメッセージ
import { nip17, nip19 } from "nostr-tools";
import { AUTH_RELAY, BASE, DEAD_RELAY, EXTRA_RELAY, MEMBERS_RELAY, RELAY, SILENT_RELAY, SLOW_AUTH_RELAY, createAccount, dmRelays, goInApp, log, open, openFresh, portOf, profile, query, refusedReqsAt, resubscribedSince, sendRaw, sleep, startRelay, test, until, user, visible, withAuth } from "../harness.mjs";

test("DM：相手の DM 用リレーが認証（NIP-42）を求めても送れる", async () => {
  const me = user("e2e-dmauth-me");
  const peer = user("e2e-dmauth-peer");
  await profile(peer);
  await dmRelays(peer, [AUTH_RELAY]);
  const page = await open(me);
  await page.goto(`${BASE}/dm/${peer.pk}`);
  await page.getByLabel("メッセージ", { exact: true }).fill("認証の要るリレーへ");
  await page.getByLabel("送信", { exact: true }).click();
  await until(
    () =>
      withAuth(peer, async (r) =>
        (await r.query({ kinds: [1059], "#p": [peer.pk] })).some((w) => nip17.unwrapEvent(w, peer.sk).content === "認証の要るリレーへ"),
      ),
    "相手の DM 用リレー（認証が要る）に DM が届かない",
    20_000,
  );
  await until(() => visible(page, "送信済み"), "送れたのに「送信済み」にならない");
  return page;
});

test("DM：先にほかの用途でつないで認証を断ったリレーでも、相手の DM 用リレーなら認証し直して送れる", async () => {
  // 公開リレーでは、相手の DM 用リレーに、フィード・アウトボックスなどで先につないでいることがよくある。
  // そのときに届いた認証の求めは（DM 用だとまだわからないので）断る。NDK は断ったリレーを「認証中」のまま止め、
  // 二度と認証しないので、そこへ送った DM は「auth-required」で受け取られず、20 秒待って「届きませんでした」になっていた
  const me = user("e2e-dmdeclined-me");
  const peer = user("e2e-dmdeclined-peer");
  await profile(peer);
  await dmRelays(peer, [AUTH_RELAY]);
  const page = await open(me, { prefs: { globalRelay: AUTH_RELAY, homeFeeds: ["relay"] } });
  // 「リレー」フィードで、相手の DM 用リレーを先につなぐ（ここで認証の求めを断る）
  await page.getByText("リレー", { exact: true }).filter({ visible: true }).first().click();
  await sleep(2500);
  // ホームを開いたまま（リレーをつないだまま）、DM の画面へ
  await page.getByLabel(/^DM/).filter({ visible: true }).first().click();
  await page.getByLabel("新しいメッセージ").filter({ visible: true }).first().click();
  await page.getByLabel("送り先（名前・npub・NIP-05）").fill(nip19.npubEncode(peer.pk));
  await page.keyboard.press("Enter");
  await page.getByLabel("メッセージ", { exact: true }).fill("断ったあとの認証");
  await page.getByLabel("送信", { exact: true }).click();
  await until(
    () =>
      withAuth(peer, async (r) =>
        (await r.query({ kinds: [1059], "#p": [peer.pk] })).some((w) => nip17.unwrapEvent(w, peer.sk).content === "断ったあとの認証"),
      ),
    "先に認証を断ったリレーへ DM が届かない",
    15_000,
  );
  await until(() => visible(page, "送信済み"), "送れたのに「送信済み」にならない");
  return page;
});

test("DM：会話を開いておけば、遠くて認証の要る相手の DM 用リレーにも、押してすぐ届く", async () => {
  // 押してからつなぎ・認証していると、遠いリレーでは「送信中」が長く続いた（往復のたびに待つ）。
  // 会話を開いたときにつなぎ、鍵がアプリの中にあれば認証も済ませておく
  const me = user("e2e-dmquick-me");
  const peer = user("e2e-dmquick-peer");
  await profile(me);
  await profile(peer);
  await dmRelays(peer, [SLOW_AUTH_RELAY]);
  const page = await openFresh();
  await page.getByText("秘密鍵を入れる").first().click();
  await page.getByLabel("nsec", { exact: true }).fill(nip19.nsecEncode(me.sk));
  await page.getByText("保存せずにログイン").first().click();
  await page.getByText("フォロー", { exact: true }).first().waitFor({ timeout: 15_000 });
  // ページを開き直すと鍵が消えるので、画面の中で会話を開く
  await page.getByLabel(/^DM/).filter({ visible: true }).first().click();
  await page.getByLabel("新しいメッセージ").filter({ visible: true }).first().click();
  await page.getByLabel("送り先（名前・npub・NIP-05）").fill(nip19.npubEncode(peer.pk));
  await page.keyboard.press("Enter");
  // 会話を読んでいるあいだ
  await sleep(3000);
  await page.getByLabel("メッセージ", { exact: true }).fill("すぐ届く DM");
  const t0 = Date.now();
  await page.getByLabel("送信", { exact: true }).click();
  await until(() => visible(page, "送信済み"), "「送信済み」にならない", 8000);
  const took = Date.now() - t0;
  if (process.env.E2E_TRACE) log(`      押してから送信済みまで：${took}ms`);
  // 返事に 0.4 秒かかるリレーなので、1 往復（受け取り）だけなら 1 秒かからない。つなぐ・認証するのを待つと 1.2 秒以上
  if (took > 1000) throw new Error(`押してから「送信済み」まで ${took}ms かかった`);
  return page;
});

test("DM：自分の DM 用リレーが認証を求めても、届いた DM を読める", async () => {
  const me = user("e2e-dminbox-me");
  const friend = user("e2e-dminbox-friend");
  await profile(friend);
  await dmRelays(me, [AUTH_RELAY]);
  await withAuth(friend, (r) => r.send(nip17.wrapEvent(friend.sk, { publicKey: me.pk }, "認証の要るリレーから届いた DM")));
  const page = await open(me);
  await page.getByLabel(/^DM/).filter({ visible: true }).first().click();
  await until(() => visible(page, "認証の要るリレーから届いた DM"), "自分の DM 用リレー（認証が要る）の DM が読めない", 20_000);
  return page;
});

test("DM：認証を断る DM 用リレーがあっても、購読を作り直し続けない（固まらない）", async () => {
  // 会員だけのリレー（nostr.wine など）は認証を断り、REQ のたびに AUTH を送り直す。NDK は AUTH が来るたびに
  // 「認証できた」を知らせるので、それで購読を作り直すと、REQ → AUTH → 作り直し…が止まらず、10 秒で 1 万回を超えていた
  const me = user("e2e-dmmembers-me");
  await dmRelays(me, [RELAY, MEMBERS_RELAY]);
  const before = await refusedReqsAt(MEMBERS_RELAY);
  const page = await open(me);
  // 開いてすぐは、DM・ほかの読み込みの REQ がいくつか断られる。そのあとは増えない
  await sleep(4000);
  const early = (await refusedReqsAt(MEMBERS_RELAY)) - before;
  if (early > 30) throw new Error(`認証を断るリレーに、開いてから 4 秒で認証の要る REQ を ${early} 回送った`);
  await sleep(5000);
  const later = (await refusedReqsAt(MEMBERS_RELAY)) - before - early;
  if (later > 2) throw new Error(`認証を断るリレーに、そのあとの 8 秒でも認証の要る REQ を ${later} 回送った（作り直し続けている）`);
  const alive = await Promise.race([page.evaluate(() => true), sleep(3000).then(() => false)]);
  if (!alive) throw new Error("画面が固まっている");
  return page;
});

test("DM：返事をしないリレーが混ざっていても、相手の DM 用リレーを調べて送れる", async () => {
  const me = user("e2e-dmsilent-me");
  const peer = user("e2e-dmsilent-peer");
  const listed = user("e2e-dmsilent-listed");
  await profile(peer);
  await profile(listed);
  await dmRelays(listed, [RELAY]);
  // peer は DM 用リレーの一覧を出していない（ほかのリレーが「ない」と答えきるまで待つと、返事をしないリレーのせいで時間切れになる）
  // 自分の DM 用リレーに、返事をしないリレーを入れる（つないだままになり、問い合わせがそこにも行く）
  await dmRelays(me, [RELAY, SILENT_RELAY]);
  const page = await open(me);
  await page.goto(`${BASE}/dm/${peer.pk}`);
  await sleep(1500);
  await page.getByLabel("メッセージ", { exact: true }).fill("返事の遅いリレーがあっても");
  await page.getByLabel("送信", { exact: true }).click();
  await until(
    async () => (await query({ kinds: [1059], "#p": [peer.pk] })).some((w) => nip17.unwrapEvent(w, peer.sk).content === "返事の遅いリレーがあっても"),
    "返事をしないリレーが混ざると、相手に届かない",
    25_000,
  );
  if (await visible(page, /調べられませんでした/)) throw new Error("相手の DM 用リレーを「調べられなかった」ことにしている");
  await until(() => visible(page, "送信済み"), "届いたのに「送信済み」にならない");
  await until(() => visible(page, /公開していません/), "一覧のない相手なのに、注意が出ない");
  // 一覧を出している人には、その一覧のリレーへ送れる
  await page.goto(`${BASE}/dm/${listed.pk}`);
  await sleep(1500);
  await page.getByLabel("メッセージ", { exact: true }).fill("一覧のある相手へ");
  await page.getByLabel("送信", { exact: true }).click();
  await until(
    async () => (await query({ kinds: [1059], "#p": [listed.pk] })).some((w) => nip17.unwrapEvent(w, listed.sk).content === "一覧のある相手へ"),
    "一覧のある相手に届かない",
    25_000,
  );
  return page;
});

test("一時的につないで外したリレーがまたつながっても、購読を全部作り直さない（使うほど重くならない）", async () => {
  // 公開リレーでは、NDK がほかの人のリレーを一時的につないで 30 秒で外し、また必要になるとつなぐ。
  // それを「つなぎ直し」と取りちがえると、タイムライン・通知・DM の購読を何度も作り直して重くなる。
  // ここでは、DM の送り先（自分のふだんのリレーにない相手の DM 用リレー）で同じことを起こす
  const me = user("e2e-storm-me");
  const peer = user("e2e-storm-peer");
  await profile(peer);
  await dmRelays(peer, [AUTH_RELAY]);
  const page = await open(me);
  await page.goto(`${BASE}/dm/${peer.pk}`);
  const sendOne = async (text) => {
    await page.getByLabel("メッセージ", { exact: true }).fill(text);
    await page.getByLabel("送信", { exact: true }).click();
    await until(
      () => withAuth(peer, async (r) => (await r.query({ kinds: [1059], "#p": [peer.pk] })).some((w) => nip17.unwrapEvent(w, peer.sk).content === text)),
      "DM が届かない",
      20_000,
    );
  };
  await sendOne("1 通目");
  // 送り終わると、送り先のリレーは外される
  await sleep(3000);
  const before = Date.now();
  await sendOne("2 通目（外したリレーにまたつなぐ）");
  await sleep(6000);
  const extra = await resubscribedSince(before, me.pk);
  if (process.env.E2E_TRACE) log(`      作り直しで増えた REQ：${extra}`);
  // 直す前は、通知と DM の購読を作り直して 3 つ増えていた（ホームを開いていればもっと）。直したあとは 0
  if (extra > 1) throw new Error(`送り先のリレーにまたつないだだけで、ふだんのリレーに ${extra} 個の購読を作り直した`);
  return page;
});

test("DM：前に届いた DM と、閉じていたあいだに届いた DM が、開き直しても出る", async () => {
  const me = user("e2e-dmkeep-me");
  const friend = user("e2e-dmkeep-friend");
  const other = user("e2e-dmkeep-other");
  await profile(friend);
  await profile(other);
  await sendRaw(nip17.wrapEvent(friend.sk, { publicKey: me.pk }, "前からある DM"));
  const page = await open(me);
  await page.getByLabel(/^DM/).filter({ visible: true }).first().click();
  await until(() => visible(page, "e2e-dmkeep-friend"), "前からある DM が一覧に出ない", 15_000);
  // 閉じているあいだに、別の人から届く
  await sendRaw(nip17.wrapEvent(other.sk, { publicKey: me.pk }, "閉じていたあいだの DM"));
  await page.reload();
  await until(() => visible(page, "e2e-dmkeep-friend"), "開き直すと、前からある DM が消える", 15_000);
  await until(() => visible(page, "e2e-dmkeep-other"), "開き直したあと、閉じていたあいだの DM が出ない", 15_000);
  await page.getByText("e2e-dmkeep-other").filter({ visible: true }).first().click();
  await until(() => visible(page, "閉じていたあいだの DM"), "会話を開いても本文が出ない", 10_000);
  return page;
});

test("DM：自分の DM 用リレーを変えたあとも、前のリレーに届いた DM を読める", async () => {
  const me = user("e2e-dmmove-me");
  const friend = user("e2e-dmmove-friend");
  const late = user("e2e-dmmove-late");
  await profile(friend);
  await profile(late);
  await dmRelays(me, [AUTH_RELAY]);
  await withAuth(friend, (r) => r.send(nip17.wrapEvent(friend.sk, { publicKey: me.pk }, "前のリレーの DM")));
  const page = await open(me);
  await page.getByLabel(/^DM/).filter({ visible: true }).first().click();
  await until(() => visible(page, "e2e-dmmove-friend"), "DM 用リレーの DM が読めない", 20_000);
  // DM 用リレーを変える。前のリレーには、変えたことを知らない人からまだ届く
  await sleep(1100);
  await dmRelays(me, [RELAY]);
  await withAuth(late, (r) => r.send(nip17.wrapEvent(late.sk, { publicKey: me.pk }, "変えたあとに前のリレーへ届いた DM")));
  await page.reload();
  await until(() => visible(page, "e2e-dmmove-late"), "DM 用リレーを変えたあと、前のリレーに届いた DM を読まない", 20_000);
  return page;
});

test("DM：開いたあとに DM 用リレーの一覧が届いても、調べ直してそのリレーの DM を読む（作ったばかりのアカウントで DM が届かなかった）", async () => {
  const me = user("e2e-dmlate-me");
  const friend = user("e2e-dmlate-friend");
  await profile(friend);
  // 開いたときには、まだ DM 用リレーの一覧がない（作った直後で、リレーに届いていないのと同じ形）
  const page = await open(me);
  await page.getByLabel(/^DM/).filter({ visible: true }).first().click();
  await sleep(1500);
  // あとから一覧が届き、DM はその一覧のリレー（認証の要るリレー）にだけ置かれる
  await dmRelays(me, [AUTH_RELAY]);
  await withAuth(friend, (r) => r.send(nip17.wrapEvent(friend.sk, { publicKey: me.pk }, "あとから届いた一覧のリレーの DM")));
  await until(() => visible(page, "e2e-dmlate-friend"), "一覧があとから届くと、DM 用リレーを読まない（調べ直さない）", 25_000);
  return page;
});

test("新しく作ったアカウントは、出した DM 用リレーをすぐ覚えて読み、控えもそこへ送る", async () => {
  const page = await openFresh();
  const pk = await createAccount(page, "e2e-dmnew", "pass-1234-word");
  await until(() => visible(page, "フォロー"), "作ったあと、ホームが出ない", 20_000);
  const remembered = await page.evaluate((p) => JSON.parse(localStorage.getItem(`noroshi.dm.inboxRelays.${p}`) ?? "[]"), pk);
  if (remembered.length === 0) throw new Error("出した DM 用リレーを覚えていない（リレーに届くまで DM を読まない）");
  return page;
});

test("DM：「読んだ」と記録だけ残った DM を、「最初から読み直す」で取り戻せる", async () => {
  const me = user("e2e-dmreread-me");
  const friend = user("e2e-dmreread-friend");
  await profile(friend);
  const wrap = nip17.wrapEvent(friend.sk, { publicKey: me.pk }, "記録だけ残っていた DM");
  await sendRaw(wrap);
  // 以前の版の不具合のあと：封筒は「読んだ」と記録されているのに、本文は保存されていない
  const page = await open(me);
  await page.evaluate(([owner, id]) => localStorage.setItem(`noroshi.dm.${owner}`, JSON.stringify({ messages: [], processed: [id] })), [me.pk, wrap.id]);
  await page.reload();
  await page.getByLabel(/^DM/).filter({ visible: true }).first().click();
  await until(() => visible(page, "前の DM が見つからないとき：最初から読み直す"), "「最初から読み直す」が出ない", 15_000);
  if (await visible(page, "e2e-dmreread-friend")) throw new Error("記録だけ残った DM が、読み直す前から出ている（再現できていない）");
  await page.getByText("前の DM が見つからないとき：最初から読み直す").filter({ visible: true }).first().click();
  await until(() => visible(page, "e2e-dmreread-friend"), "最初から読み直しても、DM が出ない", 15_000);
  if (!page.dialogs.some((d) => d.includes("復号の確認"))) throw new Error("読み直す前に確認を出していない");
  return page;
});

test("DM：送れなかったメッセージは消えずに残り、押すと送り直せる", async () => {
  const me = user("e2e-dmfail-me");
  const peer = user("e2e-dmfail-peer");
  await profile(peer);
  await dmRelays(peer, [DEAD_RELAY]);
  const page = await open(me);
  await page.goto(`${BASE}/dm/${peer.pk}`);
  await page.getByLabel("メッセージ", { exact: true }).fill("届かないかもしれない DM");
  await page.getByLabel("送信", { exact: true }).click();
  await until(() => visible(page, "届かないかもしれない DM"), "送った文が吹き出しに出ない", 3000);
  await until(() => visible(page, "送信中"), "送っているあいだ「送信中」と出ない", 3000);
  await until(() => visible(page, /送れませんでした/), "届かなかったことを吹き出しに出さない", 30_000);
  if (page.dialogs.length > 0) throw new Error(`ダイアログで知らせている：${page.dialogs[0]}`);
  // 相手が DM 用リレーを直したら、送り直すと届く
  await dmRelays(peer, [RELAY]);
  await page.getByText(/送れませんでした/).filter({ visible: true }).first().click();
  await page.getByText("もう一度送る", { exact: true }).filter({ visible: true }).first().click();
  await until(
    async () => (await query({ kinds: [1059], "#p": [peer.pk] })).some((w) => nip17.unwrapEvent(w, peer.sk).content === "届かないかもしれない DM"),
    "送り直しても届かない",
    20_000,
  );
  await until(() => visible(page, "送信済み"), "送り直して届いたのに「送信済み」にならない");
  return page;
});

test("DM：相手の DM 用リレーに届かないものがあっても、1 つに届けばすぐ「送信済み」になる", async () => {
  const me = user("e2e-dmfast-me");
  const peer = user("e2e-dmfast-peer");
  await profile(peer);
  await dmRelays(peer, [DEAD_RELAY, RELAY]);
  const page = await open(me);
  await page.goto(`${BASE}/dm/${peer.pk}`);
  await page.getByLabel("メッセージ", { exact: true }).fill("速く届く DM");
  const t0 = Date.now();
  await page.getByLabel("送信", { exact: true }).click();
  await until(() => visible(page, "送信済み"), "届いたリレーがあるのに「送信済み」にならない", 8000);
  const took = Date.now() - t0;
  if (took > 6000) throw new Error(`届かないリレーの返事を待っていた（${took}ms）`);
  return page;
});

test("DM：送っている途中でログアウトしても、送り終わったあとに本文を端末に書き戻さない", async () => {
  const me = user("e2e-dmlogout-me");
  const peer = user("e2e-dmlogout-peer");
  await profile(peer);
  // 相手の DM 用リレーは、返事に 5 秒かかる（そのあいだにログアウトする）
  const slowUrl = EXTRA_RELAY(4);
  const slow = await startRelay(portOf(slowUrl), { LATENCY: "5000" });
  try {
    await dmRelays(peer, [slowUrl]);
    const page = await open(me);
    await page.goto(`${BASE}/dm/${peer.pk}`);
    await page.getByLabel("メッセージ", { exact: true }).fill("ログアウトの直前に送った DM");
    await page.getByLabel("送信", { exact: true }).click();
    await until(() => visible(page, "送信中"), "送っているあいだ「送信中」と出ない", 5000);
    await goInApp(page, "/settings?section=account");
    await page.getByRole("button", { name: "ログアウト", exact: true }).filter({ visible: true }).first().click();
    await until(() => visible(page, "拡張機能でログイン"), "ログアウトしない", 15_000);
    // 相手のリレーが受け取ったあと（5 秒）も、消した DM を端末に書き戻さない
    await sleep(8000);
    const leaked = await page.evaluate(() => Object.keys(localStorage).filter((k) => (localStorage.getItem(k) ?? "").includes("ログアウトの直前に送った DM")));
    if (leaked.length > 0) throw new Error(`ログアウトしたあとに、DM の本文を端末に書き戻した（${leaked.join("、")}）`);
    return page;
  } finally {
    slow.kill();
  }
});
