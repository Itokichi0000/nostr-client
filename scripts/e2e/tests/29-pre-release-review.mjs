// 公開に向けた見直し（鍵・秘密・アカウントのつながり）
import { generateSecretKey, getPublicKey, nip19, nip44 } from "nostr-tools";
import { bytesToHex } from "@noble/hashes/utils.js";
import fs from "node:fs";
import path from "node:path";
import { BASE, ROOT, blobUploaders, createAccount, goInApp, open, openFresh, profile, query, sleep, test, until, user, visible } from "../harness.mjs";

test("読み取り専用のログインは、64 文字の 16 進数を受け付けない（秘密鍵の 16 進数かもしれない）。npub ならログインできる", async () => {
  const sk = generateSecretKey();
  const secretHex = bytesToHex(sk);
  const page = await openFresh();
  await page.getByText("読み取り専用", { exact: true }).first().click();
  await page.getByLabel("npub または NIP-05").fill(secretHex);
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  await until(() => visible(page, /64 文字の英数字（16 進数）は受け付けていません/), "16 進数を入れても、受け付けないわけを出さない");
  await sleep(1000);
  if (await visible(page, "読み取り専用でログインしています")) throw new Error("16 進数（秘密鍵かもしれない）でログインした");
  const stored = await page.evaluate(() => JSON.stringify(localStorage));
  if (stored.includes(secretHex)) throw new Error("16 進数（秘密鍵かもしれない）を、ログインの記録に残した");
  // npub ならいままでどおり
  await page.getByLabel("npub または NIP-05").fill(nip19.npubEncode(getPublicKey(sk)));
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  await until(() => visible(page, "読み取り専用でログインしています"), "npub でログインできない", 15_000);
  return page;
});

test("下書き：秘密鍵（nsec1…）の入った文は、投稿の下書きにも DM の下書きにも端末に残さない（前に残した版はそのまま）", async () => {
  const me = user("e2e-draft-secret-me");
  const friend = user("e2e-draft-secret-friend");
  await profile(friend);
  const nsec = nip19.nsecEncode(generateSecretKey());
  const page = await open(me);
  const saved = () => page.evaluate(() => JSON.stringify(localStorage));
  await goInApp(page, "/compose");
  await page.locator("textarea").first().fill("ふつうの書きかけ");
  await until(async () => (await saved()).includes("ふつうの書きかけ"), "ふつうの書きかけが下書きに残らない");
  const drafts = JSON.parse(await page.evaluate(() => localStorage.getItem("noroshi.drafts.v1") ?? "[]"));
  if (!drafts.some((d) => d.text === "ふつうの書きかけ" && d.owner === me.pk)) throw new Error("下書きに、投稿するアカウント（owner）が入っていない");
  await page.locator("textarea").first().fill(`ふつうの書きかけ ${nsec}`);
  await sleep(900);
  if ((await saved()).includes(nsec)) throw new Error("秘密鍵の入った文を、投稿の下書きとして端末に残した");
  await page.getByLabel("戻る").filter({ visible: true }).first().click();
  await sleep(600);
  if ((await saved()).includes(nsec)) throw new Error("閉じたときに、秘密鍵の入った文を下書きに残した");
  if (!(await saved()).includes("ふつうの書きかけ")) throw new Error("前に残した下書きまで消えた");
  // DM の下書き
  await goInApp(page, `/dm/${friend.pk}`);
  const box = page.getByLabel("メッセージ", { exact: true });
  await box.fill("DM の書きかけ");
  await until(async () => (await saved()).includes("DM の書きかけ"), "DM の書きかけが下書きに残らない");
  await box.fill(`DM の書きかけ ${nsec}`);
  await sleep(900);
  await goInApp(page, "/dm");
  await sleep(600);
  if ((await saved()).includes(nsec)) throw new Error("秘密鍵の入った文を、DM の下書きとして端末に残した");
  return page;
});

test("下書きはアカウントごと：ほかのアカウントの下書きは一覧に出さず、ほかの端末へそろえる（NIP-37）のは自分の下書きだけ（前の版のアカウントのわからない下書きは送らない）", async () => {
  const me = user("e2e-draft-owner-me");
  const other = user("e2e-draft-owner-other");
  const page = await open(me);
  await page.evaluate(
    ([otherPk]) => {
      const at = Date.now() - 60_000;
      localStorage.setItem(
        "noroshi.drafts.v1",
        JSON.stringify([
          { id: "dother1", owner: otherPk, text: "ほかのアカウントの下書き", mentions: [], updatedAt: at },
          { id: "dlegacy1", text: "前の版の下書き", mentions: [], updatedAt: at - 1000 },
        ]),
      );
    },
    [other.pk],
  );
  await page.reload();
  await page.getByText("フォロー", { exact: true }).first().waitFor({ timeout: 15_000 });
  await goInApp(page, "/drafts");
  await until(() => visible(page, "前の版の下書き"), "前の版の下書きが一覧に出ない");
  if (await visible(page, "ほかのアカウントの下書き")) throw new Error("ほかのアカウントの下書きが一覧に出た");
  await goInApp(page, "/settings?section=posting");
  await page.getByRole("switch", { name: "下書きをほかの端末とそろえる" }).click();
  await goInApp(page, "/compose");
  await page.locator("textarea").first().fill("自分の下書き");
  await sleep(700);
  await page.getByLabel("戻る").filter({ visible: true }).first().click();
  await until(async () => (await query({ kinds: [31234], authors: [me.pk] })).some((e) => e.content), "自分の下書き（kind 31234）がリレーに置かれない", 25_000);
  await sleep(1500);
  const texts = (await query({ kinds: [31234], authors: [me.pk] }))
    .filter((e) => e.content)
    .map((e) => JSON.parse(nip44.decrypt(e.content, nip44.getConversationKey(me.sk, me.pk))).content);
  if (!texts.includes("自分の下書き")) throw new Error("自分の下書きがそろえられていない");
  if (texts.includes("ほかのアカウントの下書き")) throw new Error("ほかのアカウントの下書きを、このアカウントの下書きとしてリレーに置いた");
  if (texts.includes("前の版の下書き")) throw new Error("アカウントのわからない前の版の下書きを、リレーに置いた");
  return page;
});

test("ほかのアカウントで投稿するとき、写真は選んだアカウントの署名でサーバーに置き、写真を付けたあとはアカウントを変えられない", async () => {
  const me = user("e2e-as-media-main");
  await profile(me);
  const page = await open(me, { prefs: { mediaServer: `${BASE}/blossom` } });
  await page.goto(`${BASE}/account-add`);
  const second = await createAccount(page, "e2e-as-media-sub", "sub password");
  await until(async () => !(await visible(page, "アカウントを追加")), "作ったあと画面が閉じない", 15_000);
  await page.goto(`${BASE}/compose`);
  await until(() => visible(page, "e2e-as-media-sub"), "新しいアカウントに切り替わっていない");
  await page.getByLabel("投稿するアカウントを選ぶ").click();
  await page.getByText("e2e-as-media-main", { exact: true }).filter({ visible: true }).last().click();
  await until(() => visible(page, "ほかのアカウントで投稿"), "選んだアカウントにならない");
  const before = blobUploaders.length;
  const b64 = fs.readFileSync(path.join(ROOT, "assets/icon/icon-192.png")).toString("base64");
  await page.evaluate((data) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], "paste.png", { type: "image/png" }));
    document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true }));
  }, b64);
  await until(async () => (await page.getByLabel("添付 1 に説明を付ける").count()) > 0, "貼り付けた写真が並ばない");
  await until(() => blobUploaders.length > before, "写真がサーバーに置かれない（使用中のアカウントの鍵で置こうとしてパスワードを待っている）", 15_000);
  const uploaders = blobUploaders.slice(before);
  if (uploaders.some((pk) => pk !== me.pk)) throw new Error(`写真を、投稿するアカウントでない鍵で置いた（${uploaders.join(", ")}、使用中は ${second}）`);
  if (await visible(page, "鍵のロックを解除")) throw new Error("使っていない鍵のパスワードを聞かれた");
  // 写真を付けたあとは、投稿するアカウントを変えられない（置いたサーバーに、2 つのアカウントのつながりが残るため）
  await page.getByLabel("投稿するアカウントを選ぶ").click();
  await until(() => visible(page, /写真・動画を付けているあいだは、投稿するアカウントを変えられません/), "写真を付けたままアカウントを変えようとしても、わけを出さない");
  if (!(await visible(page, "ほかのアカウントで投稿"))) throw new Error("写真を付けたまま、投稿するアカウントが変わった");
  await page.getByLabel("投稿の本文").fill("選んだアカウントの写真");
  await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click();
  await until(async () => (await query({ kinds: [1], authors: [me.pk] })).some((e) => e.content.startsWith("選んだアカウントの写真")), "選んだアカウントで投稿されない", 15_000);
  if ((await query({ kinds: [1], authors: [second] })).length > 0) throw new Error("使用中のアカウントで投稿された");
  return page;
});

test("プライバシーロック：Touch ID の画面が出ているあいだに裏へ回っても、画面を隠し、戻ったときにロックする", async () => {
  const me = user("e2e-privacy-prompt-me");
  const page = await open(me);
  // Mac アプリのまね：Touch ID の窓口。hang にすると、答えずに待つ（Touch ID の画面が出たまま）
  await page.evaluate(() => {
    window.__e2eTouch = { asked: 0, hang: false, cancel: null };
    window.noroshiDesktop = {
      platform: "darwin",
      keys: { save: async () => {}, load: async () => "", remove: async () => {} },
      setBadge: () => {},
      notify: () => {},
      onNavigate: () => () => {},
      auth: {
        available: async () => true,
        prompt: () => {
          window.__e2eTouch.asked += 1;
          if (!window.__e2eTouch.hang) return Promise.resolve();
          return new Promise((_, reject) => (window.__e2eTouch.cancel = () => reject(new Error("キャンセル"))));
        },
      },
    };
  });
  await goInApp(page, "/settings");
  await goInApp(page, "/settings?section=privacy");
  const appLock = page.getByRole("radio", { name: "プライバシーロック：アプリを開くときに Touch ID で確かめる" });
  await appLock.click();
  await until(async () => (await appLock.getAttribute("aria-checked")) === "true", "ロックを選べない");
  await page.getByRole("radio", { name: "確かめ直すまで：すぐ" }).click();
  await until(async () => (await page.evaluate(() => window.__e2eTouch.asked)) >= 2, "変えるときに本人を確かめない");
  // 設定を変える確かめの Touch ID を出したまま、裏へ回る
  await page.evaluate(() => (window.__e2eTouch.hang = true));
  await page.getByRole("radio", { name: "確かめ直すまで：1 分" }).click();
  await until(async () => (await page.evaluate(() => window.__e2eTouch.asked)) >= 3, "Touch ID を出さない");
  const setHidden = (hidden) =>
    page.evaluate((h) => {
      Object.defineProperty(document, "visibilityState", { value: h ? "hidden" : "visible", configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    }, hidden);
  await setHidden(true);
  await until(async () => (await page.getByTestId("privacy-lock").count()) > 0, "Touch ID の画面が出ているあいだに裏へ回ると、画面を隠さない");
  // 裏へ回ると Touch ID の画面は閉じる（iPhone と同じ）
  await page.evaluate(() => window.__e2eTouch.cancel?.());
  await setHidden(false);
  await until(() => visible(page, "Noroshi はロック中です"), "Touch ID の画面が出ているあいだに裏へ回ったあと、戻ってもロックしない");
  return page;
});

test("ブラウザ拡張のログイン：開き直したとき、拡張で別のアカウントを選んでいたら、そのアカウントとして使わずにわけを出す（前の版の記録も）", async () => {
  const me = user("e2e-nip07-restore-me");
  const other = user("e2e-nip07-restore-other");
  const page = await open(me);
  const sessions = () => page.evaluate(() => JSON.parse(localStorage.getItem("ndk-saved-sessions") ?? "[]"));
  const payloadOf = (list) => JSON.parse(list.find((s) => s.pubkey === me.pk)?.signerPayload ?? "{}");
  await until(async () => payloadOf(await sessions()).payload === me.pk, "ブラウザ拡張のログインの記録に、公開鍵が入っていない");
  // 前の版の記録（公開鍵なし）にして、拡張で別のアカウントを選んだことにする
  await page.evaluate(() => {
    const list = JSON.parse(localStorage.getItem("ndk-saved-sessions") ?? "[]");
    for (const s of list) s.signerPayload = JSON.stringify({ type: "nip07", payload: "" });
    localStorage.setItem("ndk-saved-sessions", JSON.stringify(list));
    localStorage.setItem("e2e-nip07-switched", "1");
  });
  await page.context().addInitScript((pk) => {
    if (localStorage.getItem("e2e-nip07-switched")) window.nostr.getPublicKey = async () => pk;
  }, other.pk);
  await page.reload();
  await until(() => visible(page, /ブラウザ拡張で選んでいるアカウントが、ログインしたアカウントと違います/), "拡張で別のアカウントを選んでいても、わけを出さない", 20_000);
  const after = await sessions();
  if (after.some((s) => s.pubkey === other.pk)) throw new Error("拡張で選んでいた別のアカウントを、ログインの記録に足した");
  if (payloadOf(after).payload !== me.pk) throw new Error("前の版の記録に、ログインしたアカウントの公開鍵を入れていない");
  // 拡張のアカウントを戻せば、いままでどおり使える
  await page.evaluate(() => localStorage.removeItem("e2e-nip07-switched"));
  await page.reload();
  await page.getByText("フォロー", { exact: true }).first().waitFor({ timeout: 15_000 });
  await sleep(5000);
  if (await visible(page, "ログインを読み込めませんでした")) throw new Error("拡張のアカウントを戻しても、ログインを読み込めない");
  return page;
});

test("リレーのおすすめの組：設定のリレーで「世界向け」を選ぶと、確かめてからこのアプリのリレーを入れ替える。英語の画面でも英語で出て、英語の言葉で設定を探せる", async () => {
  const me = user("e2e-relay-preset");
  // おすすめの組は公開リレーのときだけ出す（開発リレーのときは、このアプリのリレーを使わない）
  const page = await open(me, { prefs: { relayMode: "public" } });
  // 公開リレーにはつながない（自動の確認で公開リレーに触れない）。wss:// はすぐ閉じる
  await page.context().routeWebSocket(/^wss:\/\//, (ws) => ws.close({ code: 1001, reason: "e2e" }));
  await page.reload();
  await page.getByText("フォロー", { exact: true }).first().waitFor({ timeout: 15_000 });
  const relays = () => page.evaluate(() => JSON.parse(localStorage.getItem("sats-os-nostr.prefs") ?? "{}").state?.relays ?? []);
  const GLOBAL = ["wss://relay.damus.io", "wss://nos.lol", "wss://relay.primal.net", "wss://relay.snort.social", "wss://offchain.pub", "wss://nostr.mom"];
  await goInApp(page, "/settings?section=relays");
  // 初めは初期値（日本向け）がいまの組
  await page.getByLabel("おすすめの組：日本向け（いまの組）").first().waitFor({ timeout: 15_000 });
  await page.getByRole("button", { name: "おすすめの組：世界向け（英語）" }).first().click();
  await until(() => page.dialogs.some((m) => m.includes("リレーを「世界向け（英語）」の組にしますか？")), "入れ替える前に確かめない");
  await until(async () => JSON.stringify(await relays()) === JSON.stringify(GLOBAL), "このアプリのリレーが「世界向け」の組にならない");
  await page.getByLabel("おすすめの組：世界向け（英語）（いまの組）").first().waitFor({ timeout: 10_000 });
  await until(() => visible(page, "relay.snort.social"), "入れ替えたリレーが一覧に出ない");
  // 英語の画面にすると、おすすめの組も英語で出る
  await goInApp(page, "/settings?section=look");
  await page.getByRole("radio", { name: "言語：English" }).first().click();
  await page.getByText("Display language").first().waitFor({ timeout: 15_000 });
  await goInApp(page, "/settings?section=relays");
  await page.getByLabel("Relay preset: Global (English) (current)").first().waitFor({ timeout: 15_000 });
  for (const text of ["Relay presets", "Japan + Global", "Lightweight"]) await until(() => visible(page, text), `英語の画面で「${text}」が出ない`);
  // 英語の言葉でも設定を探せる
  await goInApp(page, "/settings");
  await page.getByLabel("Search settings").first().fill("quiet hours");
  await page.getByRole("button", { name: "Notification options settings" }).first().waitFor({ timeout: 10_000 });
  return page;
});
