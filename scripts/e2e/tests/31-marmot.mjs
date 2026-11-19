// Marmot（MLS のグループチャット）
import { finalizeEvent, generateSecretKey, nip19, nip44 } from "nostr-tools";
import { bytesToHex } from "@noble/hashes/utils.js";
import path from "node:path";
import fs from "node:fs";
import { sha256 } from "@noble/hashes/sha2.js";
import { BASE, RELAY, ROOT, blobs, goInApp, log, open, publish, query, test, until, user, visible } from "../harness.mjs";

/**
 * Marmot に対応したほかのアプリ（White Noise など）の代わり：marmot-ts をそのまま使う相手を、Node の上で動かす。
 * アプリのつなぎ（NDK の通信・署名・保存）を通らないので、アプリが決まりどおりのものをリレーに出しているかを確かめられる
 */
async function marmotPeer(u) {
  // E2E_MARMOT_LOG=2：marmot-ts の中の記録（どのエポックの鍵で包んだ・開いたか）も出す（debug は読み込むときに見るので、先に決める）
  if (process.env.E2E_MARMOT_LOG === "2") process.env.DEBUG = "marmot-ts:group-crypto";
  const { MarmotClient, GroupRumorHistory, createApplicationMessageIntent, createChatRumor, getMediaAttachments, downloadMediaAttachment } = await import("@internet-privacy/marmot-ts");
  const { getEventHash } = await import("nostr-tools/pure");
  const { InMemoryKeyValueStore, KeyValueRumorHistoryBackend } = await import("@internet-privacy/marmot-ts/extra");
  const { SimplePool } = await import("nostr-tools/pool");
  const pool = new SimplePool();
  const network = {
    async publish(relays, event) {
      const out = {};
      const pending = pool.publish(relays, event);
      await Promise.all(
        relays.map(async (url, i) => {
          try {
            await pending[i];
            out[url] = { from: url, ok: true };
          } catch (e) {
            out[url] = { from: url, ok: false, message: String(e?.message ?? e) };
          }
        }),
      );
      return out;
    },
    async request(relays, filters) {
      const all = [];
      for (const f of Array.isArray(filters) ? filters : [filters]) all.push(...(await pool.querySync(relays, f)));
      return [...new Map(all.map((e) => [e.id, e])).values()];
    },
    subscription(relays, filters) {
      return {
        subscribe(observer) {
          const subs = (Array.isArray(filters) ? filters : [filters]).map((f) => pool.subscribe(relays, f, { onevent: (ev) => observer.next?.(ev) }));
          return { unsubscribe: () => subs.forEach((s) => s.close()) };
        },
      };
    },
    getUserInboxRelays: async () => [RELAY],
  };
  const histories = new Map();
  const client = new MarmotClient({
    signer: {
      getPublicKey: async () => u.pk,
      signEvent: async (t) => finalizeEvent({ ...t }, u.sk),
      nip44: {
        encrypt: async (peer, text) => nip44.encrypt(text, nip44.getConversationKey(u.sk, peer)),
        decrypt: async (peer, text) => nip44.decrypt(text, nip44.getConversationKey(u.sk, peer)),
      },
    },
    network,
    groupStateStore: new InMemoryKeyValueStore(),
    keyPackageStore: new InMemoryKeyValueStore(),
    historyFactory: GroupRumorHistory.makeFactory((groupId) => {
      const id = bytesToHex(groupId);
      if (!histories.has(id)) histories.set(id, new InMemoryKeyValueStore());
      return new KeyValueRumorHistoryBackend(histories.get(id));
    }),
    clientId: bytesToHex(generateSecretKey()),
  });
  // E2E_MARMOT_LOG=1：相手の側で、届いたイベントをどう扱ったかを出す（届かないときの手がかり）
  if (process.env.E2E_MARMOT_LOG) {
    client.groups.on("ingestResult", (id, r) =>
      log(
        `      [相手] ${r.kind} ${r.reason ?? ""} ${JSON.stringify(r.disposition ?? "")} ${(r.event ?? r.envelope)?.id?.slice(0, 8) ?? ""}` +
          (r.kind === "unreadable" ? ` 復号の失敗=${r.decryptFailure ?? false} わけ=${(r.errors ?? []).map(String).join(" / ")} いまのエポック=${client.groups.loaded.find((g) => g.idStr === bytesToHex(id))?.snapshot.epoch}` : ""),
      ),
    );
    client.groups.on("unreadable", (_id, e) => log(`      [相手] 読めない ${e.id.slice(0, 8)}`));
    client.groups.on("rejected", (_id, e, reason) => log(`      [相手] 断った ${e.id.slice(0, 8)} ${JSON.stringify(reason)}`));
  }
  const sync = client.groups.connectAll();
  const listening = await client.invites.listen([RELAY]);
  return {
    client,
    publishKeyPackage: () => client.keyPackages.ensurePublished({ relays: [RELAY] }),
    /** 届いた招待を受けて参加する（参加したグループを返す） */
    async join() {
      let invite;
      await until(async () => (invite = (await client.invites.getUnread())[0]), "相手（marmot-ts）に招待が届かない", 20_000);
      const { group } = await client.joinGroupFromWelcome({ welcomeRumor: invite });
      await client.invites.markAsRead(invite.id);
      await group.selfUpdate();
      return group;
    },
    /** その人の鍵パッケージ（リレーにいちばん新しく出ているもの） */
    async keyPackageOf(pubkey) {
      let found = [];
      await until(async () => (found = await network.request([RELAY], [{ kinds: [30443], authors: [pubkey] }])).length > 0, "鍵パッケージがリレーに出ていない", 20_000);
      return found.sort((a, b) => b.created_at - a.created_at)[0];
    },
    say: (groupId, text) => client.groups.send(groupId, createApplicationMessageIntent(createChatRumor({ pubkey: u.pk, content: text }))),
    async texts(groupId) {
      const group = await client.groups.get(groupId);
      return (await group.history.queryRumors({ kinds: [9] })).map((r) => r.content);
    },
    /** その kind の、読めたひとこと（kind 9・7・5） */
    async rumors(groupId, kind) {
      const group = await client.groups.get(groupId);
      return group.history.queryRumors({ kinds: [kind] });
    },
    /** リアクション（kind 7）を送る */
    async react(groupId, target, emoji) {
      const r = { pubkey: u.pk, created_at: Math.floor(Date.now() / 1000), kind: 7, tags: [["e", target.id], ["p", target.pubkey], ["k", "9"]], content: emoji };
      return client.groups.send(groupId, createApplicationMessageIntent({ ...r, id: getEventHash(r) }));
    },
    /** ひとことの添付（写真）を取ってきて復号する（Blossom のまねから、そのまま読む） */
    async media(groupId, rumor) {
      const group = await client.groups.get(groupId);
      const [att] = getMediaAttachments(rumor.tags);
      if (!att) throw new Error("写真の添付がない");
      const source = await group.session.mediaSourceForRumor(rumor.id);
      const transport = {
        upload: async () => {
          throw new Error("使わない");
        },
        fetch: async ({ url }) => new Uint8Array(await (await fetch(url)).arrayBuffer()),
      };
      return { attachment: att, data: (await downloadMediaAttachment(group, att, source, { transport })).data };
    },
    close() {
      sync.unsubscribe();
      listening.unsubscribe?.();
      pool.close([RELAY]);
    },
  };
}

test("Marmot：はじめると鍵パッケージが出て、グループを作って招待し、marmot-ts の相手と話せる。相手からの招待も受けられ、開き直しても残り、ログアウトで消える", async () => {
  const me = user("e2e-marmot-me");
  const friend = user("e2e-marmot-friend");
  const stranger = user("e2e-marmot-nokp");
  await publish(me, { kind: 0, content: JSON.stringify({ name: me.name }) });
  await publish(friend, { kind: 0, content: JSON.stringify({ name: "マーモの友" }) });
  await publish(stranger, { kind: 0, content: JSON.stringify({ name: "未対応の人" }) });
  await publish(me, { kind: 3, tags: [["p", friend.pk]] });
  const peer = await marmotPeer(friend);
  await peer.publishKeyPackage();
  const page = await open(me);
  // SHOT=フォルダ：主な画面を撮って残す（見た目の確認用）
  const shot = async (name) => {
    if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, `marmot-${name}.png`) });
  };
  try {
    // はじめる：説明を読んで押すと、鍵パッケージ（kind 30443）がリレーに出る
    await goInApp(page, "/marmot");
    await page.getByRole("button", { name: "グループチャットをはじめる" }).waitFor({ timeout: 15_000 });
    await shot("1-intro");
    await page.getByRole("button", { name: "グループチャットをはじめる" }).click();
    await until(() => visible(page, "まだグループがありません"), "はじめたあと、空の一覧が出ない", 30_000);
    await shot("2-empty");
    let mine = [];
    await until(async () => (mine = await query({ kinds: [30443], authors: [me.pk] })).length > 0, "自分の鍵パッケージがリレーに出ない", 20_000);
    if (!/^[0-9a-f]{64}$/.test(mine[0].tags.find((t) => t[0] === "d")?.[1] ?? "")) throw new Error("鍵パッケージの d タグが、64 桁の 16 進数でない");

    // 作る：鍵パッケージのない人は招待できないと出て、作れない
    await page.getByRole("button", { name: "グループチャットを作る" }).click();
    await page.getByLabel("グループの名前").fill("のろしの会");
    await page.getByLabel("招待する人を探す").fill(nip19.npubEncode(stranger.pk));
    await page.getByLabel("招待する人を探す").press("Enter");
    await until(() => visible(page, "Marmot に対応したアプリを使っていません"), "鍵パッケージのない人を、招待できないと出さない", 20_000);
    if (!(await visible(page, "招待できない人を外してください"))) throw new Error("招待できない人がいるのに、作れるボタンになっている");
    await shot("3-new-blocked");
    await page.getByLabel("未対応の人 を外す").click();
    await page.getByLabel("招待する人を探す").fill(nip19.npubEncode(friend.pk));
    await page.getByLabel("招待する人を探す").press("Enter");
    await until(() => visible(page, "招待できます"), "鍵パッケージのある人を、招待できると出さない", 20_000);
    await shot("4-new-ok");
    await page.getByRole("button", { name: "2 人ではじめる" }).click();
    await page.getByLabel("グループに書く").waitFor({ timeout: 30_000 });

    // 相手（marmot-ts）に招待が届いて参加でき、両方向に話せる
    const theirs = await peer.join();
    if (theirs.snapshot.groupData?.name !== "のろしの会") throw new Error(`相手に見えるグループの名前が違う：${theirs.snapshot.groupData?.name}`);
    const id = theirs.idStr;
    await page.getByLabel("グループに書く").fill("こんにちは、マーモット");
    await page.getByRole("button", { name: "送る", exact: true }).click();
    await until(async () => (await peer.texts(id)).includes("こんにちは、マーモット"), "アプリから送ったひとことが、相手に届かない", 20_000);
    await until(async () => !(await visible(page, "送信中…")), "送れたのに「送信中」のまま");
    await peer.say(id, "やあ、のろし");
    await until(() => visible(page, "やあ、のろし"), "相手のひとことが、アプリに出ない", 20_000);
    await shot("5-chat");

    // リレーに出たグループのイベント（445）は、使い捨ての鍵で署名し、参加者の公開鍵を出さない
    const wire = await query({ kinds: [445] });
    if (wire.length < 2) throw new Error("グループのイベント（kind 445）がリレーに出ていない");
    for (const e of wire) {
      if (e.pubkey === me.pk || e.pubkey === friend.pk) throw new Error("kind 445 を、自分の鍵で署名している");
      if (e.tags.some((t) => t[0] === "p") || /こんにちは|のろしの会/.test(e.content)) throw new Error("kind 445 に、参加者や中身がそのまま出ている");
    }

    // メンバーと設定：名前を変えると、相手にも伝わる
    await page.getByLabel("メンバーと設定").click();
    await until(() => visible(page, "メンバー（2 人）"), "メンバーの一覧が出ない");
    await shot("6-settings");
    await page.getByLabel("グループの名前").fill("のろしの会 2");
    await page.getByRole("button", { name: "名前と説明を変える" }).click();
    await until(() => theirs.snapshot.groupData?.name === "のろしの会 2", "変えた名前が、相手に伝わらない", 20_000);

    // 相手からの招待：一覧に出て、参加すると話せる
    const room = await peer.client.groups.create("友の部屋", { relays: [RELAY], invitees: [await peer.keyPackageOf(me.pk)] });
    await goInApp(page, "/marmot");
    await until(() => visible(page, "マーモの友 からの招待"), "相手からの招待が、一覧に出ない", 30_000);
    await shot("7-invite");
    await page.getByRole("button", { name: "友の部屋 に参加する" }).click();
    await page.getByLabel("グループに書く").waitFor({ timeout: 30_000 });
    await until(() => room.snapshot.members.length === 2, "相手から見て、2 人になっていない", 20_000);
    // アプリは参加した直後に自分の鍵を更新する（commit）。相手がそれを受け取ってから話す。
    // 相手は marmot-ts をそのまま使っていて、commit を処理している最中に送りはじめると、そのあとのひとことを読めなくなることがある
    // （marmot-ts 0.9.0 の競合。アプリの側は、関所＝src/nostr/marmot/gate.ts で重ねないようにしている）
    await until(() => room.snapshot.epoch >= 2n && room.convergenceStatus === "Settled", "アプリの鍵の更新（commit）が、相手に届かない", 20_000);
    await peer.say(room.idStr, "ようこそ");
    await until(() => visible(page, "ようこそ"), "招待されたグループのひとことが出ない", 20_000);
    await page.getByLabel("グループに書く").fill("おじゃまします");
    await page.getByRole("button", { name: "送る", exact: true }).click();
    await until(async () => (await peer.texts(room.idStr)).includes("おじゃまします"), "招待されたグループで送ったひとことが、相手に届かない", 20_000);

    // 見ていないあいだに届くと、DM のタブと一覧に未読が付く
    await goInApp(page, "/dm");
    await page.getByLabel(/^グループチャット/).filter({ visible: true }).first().waitFor({ timeout: 10_000 });
    await peer.say(room.idStr, "見ていないあいだのひとこと");
    await until(async () => (await page.getByLabel(/グループチャット（新着 1 件）/).filter({ visible: true }).count()) > 0, "見ていないあいだに届いても、未読が付かない", 20_000);
    await shot("8-dm-tab");

    // 開き直しても、グループと履歴が残る（鍵と履歴は、このブラウザの中にある）
    await page.reload();
    // DM のタブで開き直す。入り口の行に、未読の数が残っている
    await until(async () => (await page.getByLabel(/グループチャット（新着 1 件）/).filter({ visible: true }).count()) > 0, "開き直したら、未読の数が消えた", 30_000);
    await goInApp(page, "/marmot");
    await until(async () => (await visible(page, "のろしの会 2")) && (await visible(page, "友の部屋")), "開き直したら、グループが消えた", 30_000);
    await shot("9-list");
    await page.getByLabel(/^グループ のろしの会 2/).click();
    await until(async () => (await visible(page, "こんにちは、マーモット")) && (await visible(page, "やあ、のろし")), "開き直したら、履歴が消えた", 20_000);
    await peer.say(id, "開き直したあとも届く");
    await until(() => visible(page, "開き直したあとも届く"), "開き直したあと、新しいひとことが届かない", 20_000);

    // ログアウトすると、この端末の Marmot のデータ（グループの鍵・履歴）を消す
    const dbName = `noroshi-marmot-${me.pk}`;
    const has = () => page.evaluate(async (name) => (await indexedDB.databases()).some((d) => d.name === name), dbName);
    if (!(await has())) throw new Error("Marmot のデータの置き場（IndexedDB）が見つからない");
    await goInApp(page, "/settings?section=account");
    await page.getByRole("button", { name: /ログアウト/ }).filter({ visible: true }).first().click();
    await until(async () => !(await has()), "ログアウトしても、Marmot のデータが端末に残っている", 15_000);
  } finally {
    peer.close();
  }
  return page;
});


test("グループチャット（Marmot）：注意書きが出て、写真を暗号化して送り、リアクション・送信の取り消し・消える時間・解散が相手（marmot-ts）に伝わる", async () => {
  const me = user("e2e-mgroup-me");
  const friend = user("e2e-mgroup-friend");
  await publish(me, { kind: 0, content: JSON.stringify({ name: me.name }) });
  await publish(friend, { kind: 0, content: JSON.stringify({ name: "グルチャの友" }) });
  await publish(me, { kind: 3, tags: [["p", friend.pk]] });
  const peer = await marmotPeer(friend);
  await peer.publishKeyPackage();
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  const shot = async (name) => {
    if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, `mgroup-${name}.png`) });
  };
  try {
    await goInApp(page, "/marmot");
    await page.getByRole("button", { name: "グループチャットをはじめる" }).waitFor({ timeout: 15_000 });
    // 注意書き：Marmot 対応のアプリどうしでだけ話せる
    if (!(await visible(page, "Marmot 対応のアプリどうしで話せます"))) throw new Error("はじめる画面に、Marmot 対応のアプリが要るという注意書きがない");
    await page.getByRole("button", { name: "グループチャットをはじめる" }).click();
    await until(() => visible(page, "まだグループがありません"), "はじめたあと、空の一覧が出ない", 30_000);
    await page.getByRole("button", { name: "グループチャットを作る" }).click();
    await page.getByLabel("グループの名前").fill("写真の会");
    await page.getByLabel("招待する人を探す").fill(nip19.npubEncode(friend.pk));
    await page.getByLabel("招待する人を探す").press("Enter");
    await until(() => visible(page, "招待できます"), "鍵パッケージのある人を、招待できると出さない", 20_000);
    await page.getByRole("button", { name: "2 人ではじめる" }).click();
    await page.getByLabel("グループに書く").waitFor({ timeout: 30_000 });
    const theirs = await peer.join();
    const id = theirs.idStr;
    await until(() => theirs.convergenceStatus === "Settled", "相手のグループが落ち着かない", 20_000);

    // 写真：選ぶと送る前の欄に置き、ひとことと一緒に送る。管理者なので、写真を使えるようにしてから送る
    const file = path.join(ROOT, "assets/icon/icon-192.png");
    // 写真の置き場のまねは全部の確かめで共有。前の確かめがこの絵をそのまま置いていても、この確かめで置かれたかだけを見る
    blobs.delete(bytesToHex(sha256(new Uint8Array(fs.readFileSync(file)))));
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByLabel("写真・動画を添える").click()]);
    await chooser.setFiles(file);
    await until(async () => (await page.getByTestId("marmot-staged").filter({ visible: true }).count()) === 1, "選んだ写真が、送る前の欄に置かれない");
    await page.getByLabel("グループに書く").fill("のろしの写真");
    await page.getByRole("button", { name: "送る", exact: true }).click();
    let photo;
    await until(async () => !!(photo = (await peer.rumors(id, 9)).find((r) => r.content === "のろしの写真" && r.tags.some((t) => t[0] === "imeta"))), "写真のひとことが、相手に届かない", 40_000);
    if (!theirs.snapshot.groupData?.encryptedMedia) throw new Error("相手のグループで、写真が使えるようになっていない");
    const got = await peer.media(id, photo);
    const original = new Uint8Array(fs.readFileSync(file));
    if (bytesToHex(sha256(got.data)) !== bytesToHex(sha256(original))) throw new Error("相手が復号した写真が、送った写真と違う");
    if (blobs.has(bytesToHex(sha256(original)))) throw new Error("Blossom に、暗号化していない写真が置かれた");
    await until(async () => (await page.getByLabel(/暗号化された写真/).filter({ visible: true }).count()) > 0, "送った写真が、アプリの吹き出しに出ない", 20_000);
    await shot("1-photo");

    // 相手のリアクションが、写真のひとことの下に出る
    await peer.react(id, photo, "❤️");
    await until(async () => (await page.getByLabel("❤️ 1（押すと同じものを付ける）").filter({ visible: true }).count()) > 0, "相手のリアクションが出ない", 20_000);

    // 相手のひとことに、アプリからリアクションを付ける
    await peer.say(id, "いい写真！");
    await until(() => visible(page, "いい写真！"), "相手のひとことが出ない", 20_000);
    const theirLine = (await peer.rumors(id, 9)).find((r) => r.content === "いい写真！");
    await page.getByRole("button", { name: "リアクションを付ける" }).filter({ visible: true }).first().click();
    await page.getByRole("button", { name: "👍 を付ける" }).click();
    await until(async () => (await peer.rumors(id, 7)).some((r) => r.pubkey === me.pk && r.content === "👍" && r.tags.some((t) => t[0] === "e" && t[1] === theirLine.id)), "アプリのリアクションが、相手に届かない", 20_000);
    await until(async () => (await page.getByLabel("👍 1（押すと取り消す）").filter({ visible: true }).count()) > 0, "付けたリアクションが、自分の画面に出ない", 20_000);
    await shot("2-reactions");

    // 送信の取り消し：自分のひとことを取り消すと、相手に kind 5 が届き、自分の画面から消える
    await page.getByLabel("グループに書く").fill("まちがえたひとこと");
    await page.getByRole("button", { name: "送る", exact: true }).click();
    let wrong;
    await until(async () => !!(wrong = (await peer.rumors(id, 9)).find((r) => r.content === "まちがえたひとこと")), "ひとことが相手に届かない", 20_000);
    await until(async () => !(await visible(page, "送信中…")), "送れたのに「送信中」のまま");
    await page.getByRole("button", { name: "リアクションを付ける" }).filter({ visible: true }).first().click();
    await page.getByText("送信を取り消す", { exact: true }).click();
    await until(async () => (await peer.rumors(id, 5)).some((r) => r.pubkey === me.pk && r.tags.some((t) => t[0] === "e" && t[1] === wrong.id)), "取り消しが、相手に届かない", 20_000);
    await until(async () => !(await visible(page, "まちがえたひとこと")), "取り消したひとことが、自分の画面に残っている", 20_000);

    // メンバーと設定：消えるメッセージの時間が、相手にも伝わる
    await page.getByLabel("メンバーと設定").click();
    await until(() => visible(page, "メンバー（2 人）"), "メンバーの一覧が出ない");
    if (!(await visible(page, "このグループでは、写真・動画を送れます（端末の中で暗号化してから置きます。サーバーには暗号文しか置かれません）"))) throw new Error("写真を使えるグループなのに、設定にそう出ない");
    await page.getByLabel("消えるメッセージ：24 時間").click();
    await until(() => theirs.snapshot.groupData?.messageRetention === 86400n, "消えるメッセージの時間が、相手に伝わらない", 20_000);
    // 選んだ時間の札は、選んだ形（押せない）になる
    await until(() => page.getByLabel("消えるメッセージ：24 時間").isDisabled(), "消える時間を決めたことが、設定に出ない", 10_000);
    await shot("3-settings");

    // 解散：確かめのあと、相手のグループも解散になる
    await until(() => theirs.convergenceStatus === "Settled", "相手のグループが落ち着かない", 20_000);
    await page.getByRole("button", { name: "グループを解散する" }).click();
    await until(() => theirs.status === "disbanded", "解散が、相手に伝わらない", 40_000);
    await until(() => visible(page, "グループを解散しました"), "解散したと出ない", 20_000);
  } finally {
    peer.close();
  }
  return page;
});
