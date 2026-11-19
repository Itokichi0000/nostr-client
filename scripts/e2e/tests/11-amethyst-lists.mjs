// Amethyst・リスト（NIP-51 のミュート・ブックマーク・人のリスト、NIP-58 の kind 10008、Blossom の kind 10063、検索のリレー kind 10007）
import { nip19, nip44 } from "nostr-tools";
import path from "node:path";
import { BASE, ROOT, WEB_PORT, contacts, goInApp, latestOwn, note, noteMenuItem, now, open, profile, publish, query, rumorsFor, sleep, test, until, user, visible } from "../harness.mjs";

/** 自分あてに暗号化した、NIP-51 の非公開の項目を開く */
function privateItems(u, event) {
  if (!event?.content) return [];
  return JSON.parse(nip44.decrypt(event.content, nip44.getConversationKey(u.sk, u.pk)));
}
const sealFor = (u, tags) => nip44.encrypt(JSON.stringify(tags), nip44.getConversationKey(u.sk, u.pk));
/** SHOT=フォルダ で、Amethyst・リストの画面を撮って残す（見た目を確かめるとき） */
const amShot = async (page, name) => {
  if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, `am-${name}.png`) });
};

test("Amethyst・リスト：ミュート一覧（kind 10000）の非公開の人・言葉と公開のタグを読み、「そろえる」でミュートした言葉を非公開に書く。別の端末（設定が空）でも効き、一覧だけの人を外せる", async () => {
  const me = user("e2e-am-mute-me");
  const friend = user("e2e-am-mute-friend");
  const spammer = user("e2e-am-mute-spam");
  await Promise.all([profile(friend), profile(spammer)]);
  await contacts(me, [friend, spammer]);
  // ほかのクライアント（Amethyst など）が書いたミュート一覧：公開のタグ（t）と、非公開の人（p）・言葉（word）
  await publish(me, { kind: 10000, created_at: now() - 600, tags: [["t", "e2eamtag"]], content: sealFor(me, [["p", spammer.pk], ["word", "ひみつのことば"]]) });
  await note(friend, "ふつうの投稿 e2eam", 60);
  await note(spammer, "スパムの投稿 e2eam", 50);
  await publish(friend, { kind: 1, created_at: now() - 40, content: "タグの投稿 #e2eamtag", tags: [["t", "e2eamtag"]] });
  await note(friend, "これは ひみつのことば を含む e2eam", 30);
  await note(friend, "あとで隠すe2eam語 の投稿", 20);

  const page = await open(me);
  await until(() => visible(page, "ふつうの投稿 e2eam"), "ホームに投稿が出ない", 15_000);
  await until(() => visible(page, "あとで隠すe2eam語 の投稿"), "まだミュートしていない言葉の投稿が出ない");
  await sleep(1500);
  for (const t of ["スパムの投稿 e2eam", "タグの投稿", "ひみつのことば を含む"]) if (await visible(page, t)) throw new Error(`ミュート一覧（非公開・タグ）が効かない：${t}`);

  // そろえるをオンにして、言葉をミュートする（初期は非公開で書く）
  await goInApp(page, "/settings?section=mute");
  await page.getByRole("switch", { name: "ほかの端末・クライアントとそろえる" }).click();
  await until(() => visible(page, "非公開で書く"), "そろえるをオンにしても、書き方の選び方が出ない");
  await page.getByLabel("ミュートする言葉").fill("あとで隠すe2eam語");
  await page.getByLabel("ミュートする言葉").press("Enter");
  let list;
  await until(
    async () => {
      list = await latestOwn(me, 10000);
      return privateItems(me, list).some((t) => t[0] === "word" && t[1] === "あとで隠すe2eam語");
    },
    "ミュートした言葉が、ミュート一覧（kind 10000）の非公開の項目に書かれない",
    20_000,
  );
  if (list.tags.some((t) => t[0] === "word")) throw new Error("非公開で書くはずの言葉を、公開のタグに書いた");
  if (!list.tags.some((t) => t[0] === "t" && t[1] === "e2eamtag")) throw new Error("ほかのクライアントが書いた公開のタグを消した");
  const priv = privateItems(me, list);
  if (!priv.some((t) => t[0] === "p" && t[1] === spammer.pk) || !priv.some((t) => t[0] === "word" && t[1] === "ひみつのことば")) throw new Error("ほかのクライアントが書いた非公開の項目を消した");

  // 別の端末（設定が空）：一覧から読んで、同じミュートが効く
  const page2 = await open(me);
  await until(() => visible(page2, "ふつうの投稿 e2eam"), "別の端末でホームに投稿が出ない", 15_000);
  await until(async () => !(await visible(page2, "あとで隠すe2eam語 の投稿")), "別の端末で、そろえたミュートの言葉が効かない", 8000);
  await sleep(1000);
  for (const t of ["スパムの投稿 e2eam", "あとで隠すe2eam語 の投稿"]) if (await visible(page2, t)) throw new Error(`別の端末でミュートが効かない：${t}`);
  // 別の端末の設定には「一覧だけにあるミュート」として出て、一覧から外せる
  await goInApp(page2, "/settings?section=mute");
  await until(() => visible(page2, "あとで隠すe2eam語 ×"), "一覧だけにある言葉が設定に出ない", 10_000);
  await amShot(page2, "mute-sync");
  await page2.getByLabel(`${spammer.name} を一覧から外す`).click();
  await until(
    async () => !privateItems(me, await latestOwn(me, 10000)).some((t) => t[0] === "p" && t[1] === spammer.pk),
    "非公開でミュートした人を、一覧から外せない",
    20_000,
  );
  const after = await latestOwn(me, 10000);
  if (!privateItems(me, after).some((t) => t[0] === "word" && t[1] === "あとで隠すe2eam語")) throw new Error("人を外したら、ほかの非公開の項目まで消えた");
  return page2;
});

test("Amethyst・リスト：非公開でブックマークすると kind 10003 の暗号化した中身に入り、ブックマークの画面に出る（ほかのアプリの非公開のものも読む。設定で、はじめから非公開にできる）", async () => {
  const me = user("e2e-am-bm-me");
  const friend = user("e2e-am-bm-friend");
  await profile(friend);
  await contacts(me, [friend]);
  const pub = await note(friend, "公開でしおり e2eambm", 80);
  const sec = await note(friend, "非公開でしおり e2eambm", 70);
  const other = await note(friend, "ほかのアプリで非公開 e2eambm", 60);
  const later = await note(friend, "はじめから非公開 e2eambm", 50);
  // ほかのクライアントが書いた、非公開のブックマーク
  await publish(me, { kind: 10003, created_at: now() - 600, tags: [], content: sealFor(me, [["e", other.id]]) });

  const page = await open(me);
  await goInApp(page, "/saved");
  await until(() => visible(page, "ほかのアプリで非公開 e2eambm"), "ほかのアプリの非公開のブックマークが出ない", 15_000);
  await until(() => visible(page, /非公開 1 件/), "非公開のブックマークの数が出ない");

  // 投稿の「⋯」→「そのほか」→「非公開でブックマーク」
  await goInApp(page, `/thread/${sec.id}`);
  await until(() => visible(page, "非公開でしおり e2eambm"), "投稿が開かない", 15_000);
  await noteMenuItem(page, "非公開でブックマーク", true);
  await until(async () => privateItems(me, await latestOwn(me, 10003)).some((t) => t[0] === "e" && t[1] === sec.id), "非公開のブックマークが、kind 10003 の暗号化した中身に入らない", 20_000);
  let list = await latestOwn(me, 10003);
  if (list.tags.some((t) => t[0] === "e" && t[1] === sec.id)) throw new Error("非公開のブックマークを、公開のタグに書いた");
  if (!privateItems(me, list).some((t) => t[0] === "e" && t[1] === other.id)) throw new Error("ほかのアプリの非公開のブックマークを消した");

  // ふつうの「ブックマーク」は公開のまま（非公開の中身はそのまま残す）
  await goInApp(page, `/thread/${pub.id}`);
  await until(() => visible(page, "公開でしおり e2eambm"), "投稿が開かない", 15_000);
  await noteMenuItem(page, "ブックマーク");
  await until(async () => (await latestOwn(me, 10003))?.tags.some((t) => t[0] === "e" && t[1] === pub.id), "ブックマークが公開のタグに入らない", 20_000);
  list = await latestOwn(me, 10003);
  if (privateItems(me, list).length !== 2) throw new Error("公開のブックマークを足したら、非公開の項目が変わった");

  // 設定で「はじめから非公開」にすると、ふつうの「ブックマーク」も非公開で入る
  await goInApp(page, "/settings?section=lists");
  await page.getByRole("switch", { name: "ブックマークを、はじめから非公開にする" }).click();
  await goInApp(page, `/thread/${later.id}`);
  await until(() => visible(page, "はじめから非公開 e2eambm"), "投稿が開かない", 15_000);
  await noteMenuItem(page, "ブックマーク");
  await until(async () => privateItems(me, await latestOwn(me, 10003)).some((t) => t[0] === "e" && t[1] === later.id), "はじめから非公開にしても、ブックマークが非公開に入らない", 20_000);
  if ((await latestOwn(me, 10003)).tags.some((t) => t[0] === "e" && t[1] === later.id)) throw new Error("はじめから非公開なのに、公開のタグに書いた");

  await goInApp(page, "/saved");
  for (const t of ["公開でしおり e2eambm", "非公開でしおり e2eambm", "ほかのアプリで非公開 e2eambm", "はじめから非公開 e2eambm"]) await until(() => visible(page, t), `ブックマークの画面に出ない：${t}`, 15_000);
  await until(() => visible(page, /非公開 3 件/), "非公開のブックマークの数が 3 にならない");
  await amShot(page, "saved");
  return page;
});

test("Amethyst・リスト：人のリスト（kind 30000）を作って人を足し、名前を変え、ホームのフィードに足して読める。プロフィールの「⋯」→「リストに追加…」でも足せ、消せる（親しい友達の一覧は出さない）", async () => {
  const me = user("e2e-am-list-me");
  const artist = user("e2e-am-list-artist");
  const other = user("e2e-am-list-other");
  await Promise.all([profile(artist), profile(other)]);
  await contacts(me, [artist, other]);
  await note(artist, "絵を描きました e2eamlist", 60);
  await note(other, "ほかの人の投稿 e2eamlist", 50);
  // 親しい友達の一覧（同じ kind 30000）は、人のリストに出さない
  await publish(me, { kind: 30000, created_at: now() - 600, tags: [["d", "noroshi-close-friends"], ["title", "親しい友達"]], content: sealFor(me, [["p", other.pk]]) });

  const page = await open(me);
  await goInApp(page, "/lists");
  await until(() => visible(page, "人のリストはまだありません"), "人のリストの画面が開かない", 15_000);
  if (await visible(page, "親しい友達")) throw new Error("親しい友達の一覧が、人のリストに出た");
  await page.getByLabel("新しいリストの名前").fill("e2e 絵描きさん");
  await page.getByText("作る", { exact: true }).click();
  let d;
  await until(
    async () => {
      const got = (await query({ kinds: [30000], authors: [me.pk] })).find((e) => e.tags.some((t) => t[0] === "title" && t[1] === "e2e 絵描きさん"));
      d = got?.tags.find((t) => t[0] === "d")?.[1];
      return !!d;
    },
    "人のリスト（kind 30000）が作られない",
    20_000,
  );
  if (d === "noroshi-close-friends") throw new Error("親しい友達と同じ d タグで作った");
  // 作ったリストを開いた画面で、人を足す・名前を変える
  await until(() => visible(page, "まだだれも入っていません"), "作ったリストの画面が開かない", 10_000);
  await page.getByLabel("リストに足す人（npub・NIP-05）").fill(nip19.npubEncode(artist.pk));
  await page.getByText("足す", { exact: true }).click();
  const listOf = async () => (await query({ kinds: [30000], authors: [me.pk], "#d": [d] })).sort((a, b) => b.created_at - a.created_at)[0];
  await until(async () => (await listOf())?.tags.some((t) => t[0] === "p" && t[1] === artist.pk), "リストに人を足せない", 20_000);
  await page.getByLabel("リストの名前").fill("e2e 絵描き");
  await page.getByText("名前を変える", { exact: true }).click();
  await until(async () => (await listOf())?.tags.some((t) => t[0] === "title" && t[1] === "e2e 絵描き"), "リストの名前を変えられない", 20_000);
  if ((await listOf()).tags.filter((t) => t[0] === "title").length !== 1) throw new Error("名前を変えたら、名前のタグが 2 つになった");
  await amShot(page, "list");

  // ホームのフィードに足して読む
  await page.getByText("ホームのフィードに足す", { exact: true }).click();
  await goInApp(page, "/");
  await until(async () => (await page.getByRole("tab", { name: "e2e 絵描き" }).count()) > 0, "作ったリストがホームのフィードに出ない", 15_000);
  await page.getByRole("tab", { name: "e2e 絵描き" }).first().click();
  await until(() => visible(page, "絵を描きました e2eamlist"), "リストのフィードに、入れた人の投稿が出ない", 15_000);
  await sleep(1500);
  if (await visible(page, "ほかの人の投稿 e2eamlist")) throw new Error("リストのフィードに、入れていない人の投稿が出た");

  // プロフィールの「⋯」→「リストに追加…」
  await goInApp(page, `/user/${other.pk}`);
  await until(() => visible(page, "ほかの人の投稿 e2eamlist"), "プロフィールが開かない", 15_000);
  await page.getByLabel(/^そのほかの操作（/).filter({ visible: true }).first().click();
  await page.getByText("リストに追加…", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "e2e 絵描き（1 人）"), "「リストに追加…」に自分のリストが出ない");
  await sleep(600);
  await amShot(page, "add-to-list");
  await page.getByText("e2e 絵描き（1 人）", { exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await listOf())?.tags.some((t) => t[0] === "p" && t[1] === other.pk), "プロフィールの「リストに追加…」で足せない", 20_000);
  if (!(await listOf()).tags.some((t) => t[0] === "p" && t[1] === artist.pk)) throw new Error("足したら、前に入れた人が消えた");

  // リストを消す（削除の依頼と、中身を空にした版）
  await goInApp(page, `/list/${d}`);
  await until(() => visible(page, "このリストを消す"), "リストの画面が開かない", 10_000);
  await page.getByText("このリストを消す", { exact: true }).click();
  await until(async () => (await query({ kinds: [5], authors: [me.pk] })).some((e) => e.tags.some((t) => t[0] === "a" && t[1] === `30000:${me.pk}:${d}`)), "リストを消しても、削除の依頼（kind 5）が出ない", 20_000);
  // 消したら前の画面に戻り、ホームのフィードからも外れる
  await until(async () => (await page.getByRole("tab", { name: "e2e 絵描き" }).count()) === 0, "消したリストが、ホームのフィードに残る", 10_000);
  await goInApp(page, "/lists");
  await until(() => visible(page, "人のリストはまだありません"), "消したリストが一覧に残る", 10_000);
  return page;
});

test("Amethyst・リスト：プロフィールのバッジは kind 10008（新しい形）を先に読み、飾り直すと 10008 と 30008 の両方に書く", async () => {
  const me = user("e2e-am-badge-me");
  const issuer = user("e2e-am-badge-issuer");
  await Promise.all([profile(me), profile(issuer)]);
  await publish(issuer, { kind: 30009, content: "", tags: [["d", "e2e-am-new"], ["name", "新しい形のバッジ"]] });
  await publish(issuer, { kind: 30009, content: "", tags: [["d", "e2e-am-old"], ["name", "古い形のバッジ"]] });
  const newCoord = `30009:${issuer.pk}:e2e-am-new`;
  const oldCoord = `30009:${issuer.pk}:e2e-am-old`;
  const awardNew = await publish(issuer, { kind: 8, content: "", tags: [["a", newCoord], ["p", me.pk]] });
  const awardOld = await publish(issuer, { kind: 8, content: "", tags: [["a", oldCoord], ["p", me.pk]] });
  // ほかのクライアントで飾ったもの：新しい形（10008）には新しいバッジ、古い形（30008）には古いバッジ
  await publish(me, { kind: 10008, created_at: now() - 300, content: "", tags: [["a", newCoord], ["e", awardNew.id]] });
  await publish(me, { kind: 30008, created_at: now() - 200, content: "", tags: [["d", "profile_badges"], ["a", oldCoord], ["e", awardOld.id]] });

  const page = await open(me);
  await goInApp(page, `/user/${me.pk}`);
  await until(async () => (await page.getByLabel("バッジ：新しい形のバッジ").count()) > 0, "kind 10008 で飾ったバッジがプロフィールに出ない", 15_000);
  if ((await page.getByLabel("バッジ：古い形のバッジ").count()) > 0) throw new Error("kind 10008 があるのに、古い kind 30008 のバッジまで出た");

  // 飾り直すと、新しい形と古い形の両方に書く
  await goInApp(page, "/profile-edit");
  await until(async () => (await page.getByLabel("古い形のバッジ を飾る").count()) > 0, "もらったバッジが編集に出ない", 15_000);
  await page.getByLabel("古い形のバッジ を飾る").click();
  await page.getByRole("button", { name: "保存", exact: true }).click();
  const hasBoth = (e) => !!e && [newCoord, oldCoord].every((c) => e.tags.some((t) => t[0] === "a" && t[1] === c));
  await until(async () => hasBoth(await latestOwn(me, 10008)), "飾ったバッジが kind 10008 に書かれない", 20_000);
  await until(async () => hasBoth(await latestOwn(me, 30008)), "飾ったバッジが古い kind 30008 に書かれない", 20_000);
  const fresh = await latestOwn(me, 10008);
  if (fresh.tags.some((t) => t[0] === "d")) throw new Error("kind 10008 に d タグを付けた");
  const at = fresh.tags.findIndex((t) => t[0] === "a" && t[1] === oldCoord);
  if (fresh.tags[at + 1]?.[0] !== "e" || fresh.tags[at + 1][1] !== awardOld.id) throw new Error("kind 10008 の a と e の組が崩れた");
  if ((await latestOwn(me, 30008)).tags.find((t) => t[0] === "d")?.[1] !== "profile_badges") throw new Error("古い形に d=profile_badges が付いていない");
  return page;
});

test("Amethyst・リスト：Blossom サーバーの一覧（kind 10063）を読み書きし、アップロードはその順に試す", async () => {
  const me = user("e2e-am-blossom-me");
  const peer = user("e2e-am-blossom-peer");
  await profile(peer);
  // ほかのクライアントで決めた一覧（テスト用の Blossom のまね）
  await publish(me, { kind: 10063, created_at: now() - 300, content: "", tags: [["server", `${BASE}/blossom`]] });
  // この端末のアップロード先は受け取らないサーバー。一覧の順に試して、まねのサーバーに置けば送れる
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom-down` } });
  await goInApp(page, "/settings?section=upload");
  await until(() => visible(page, `localhost:${WEB_PORT}/blossom`), "kind 10063 の一覧が設定に出ない", 15_000);
  await until(() => visible(page, "これをアップロード先にする"), "一覧のいちばん上を、アップロード先にする入り口が出ない");
  await amShot(page, "blossom");

  await goInApp(page, `/dm/${peer.pk}`);
  await sleep(1000);
  const file = path.join(ROOT, "assets/icon/icon-192.png");
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByLabel("写真・動画を送る（暗号化）").click()]);
  await chooser.setFiles(file);
  await until(async () => (await page.getByLabel("送る前の写真・動画 1 個").filter({ visible: true }).count()) > 0, "選んだ写真が送る前の欄に置かれない", 5000);
  await page.getByLabel("送信", { exact: true }).click();
  let rumor;
  await until(
    async () => {
      rumor = (await rumorsFor(peer, (r) => r.kind === 15))[0];
      return !!rumor;
    },
    "アップロード先が受け取らないとき、kind 10063 のサーバーに置いて送れない",
    20_000,
  );
  if (!rumor.content.startsWith(`${BASE}/blossom/`)) throw new Error(`kind 10063 のサーバーに置いていない：${rumor.content}`);

  // 一覧に足して公開する（server タグの順のまま）
  await goInApp(page, "/settings?section=upload");
  await until(() => visible(page, "署名して公開"), "一覧の編集が出ない", 10_000);
  await page.getByLabel("足す Blossom サーバーの URL").fill("https://blossom.e2e-am.example");
  await page.getByText("＋ 追加", { exact: true }).filter({ visible: true }).last().click();
  await page.getByText("署名して公開", { exact: true }).filter({ visible: true }).last().click();
  await until(
    async () => {
      const servers = ((await latestOwn(me, 10063))?.tags ?? []).filter((t) => t[0] === "server").map((t) => t[1]);
      return servers.length === 2 && servers[0] === `${BASE}/blossom` && servers[1] === "https://blossom.e2e-am.example";
    },
    "Blossom サーバーの一覧（kind 10063）を公開できない",
    20_000,
  );
  return page;
});

test("Amethyst・リスト：検索のリレーの一覧（kind 10007）を読み書きする", async () => {
  const me = user("e2e-am-search-me");
  // 2026-11-01 にフォローしているタグの確かめを外したとき、この準備の行まで一緒に消えていた（いつも失敗していた）
  await publish(me, { kind: 10007, created_at: now() - 300, content: "", tags: [["relay", "wss://search.e2e-am.example"]] });

  const page = await open(me);
  await goInApp(page, "/settings?section=searchRelays");
  await until(() => visible(page, /search\.e2e-am\.example/), "kind 10007 の検索のリレーが設定に出ない", 15_000);
  await page.getByLabel("追加するリレーの URL").fill("wss://search2.e2e-am.example");
  await page.getByText("＋ 追加", { exact: true }).click();
  await page.getByText("署名して公開", { exact: true }).click();
  await until(
    async () => {
      const relays = ((await latestOwn(me, 10007))?.tags ?? []).filter((t) => t[0] === "relay").map((t) => t[1]);
      return relays.includes("wss://search.e2e-am.example/") && relays.includes("wss://search2.e2e-am.example/");
    },
    "検索のリレーの一覧（kind 10007）を公開できない",
    20_000,
  );
  return page;
});
