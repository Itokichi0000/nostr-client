// Amethyst・アカウントと安全（アカウントを消す・人の通報・プライバシーロック・12 語・リレーの道具）
import { nip19 } from "nostr-tools";
import { AUTH_RELAY, RELAY, SILENT_RELAY, contacts, dmRelays, goInApp, note, open, openFresh, profile, query, sleep, test, until, user, visible } from "../harness.mjs";

test("Amethyst・アカウントと安全：アカウントを消すと、全部のリレー宛ての kind 62 と空のプロフィールがリレーに届き、ログアウトする。読み取り専用では出さない", async () => {
  const me = user("e2e-vanish-me");
  await profile(me);
  const page = await open(me);
  await goInApp(page, "/settings?section=account");
  await page.getByRole("button", { name: "アカウントを消す", exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "消すと、こうなります"), "「アカウントを消す」の画面が開かない");
  await until(() => visible(page, /依頼を読まないリレー・ほかのクライアント/), "消えないことがあると伝えない");
  // 1 段目：取り消せないことに印を付けずに押すと、わけを出して消さない
  const removeButton = () => page.getByRole("button", { name: "アカウントを消す", exact: true }).filter({ visible: true }).last();
  await removeButton().click();
  await until(() => visible(page, /印を付けてください/), "印を付けずに押しても、わけを出さない");
  if (page.dialogs.length > 0) throw new Error("印を付ける前に、最後の確認を出した");
  await sleep(500);
  if ((await query({ kinds: [62], authors: [me.pk] })).length > 0) throw new Error("印を付ける前に消す依頼を送った");
  // 2 段目：最後の確認（ブラウザの確認を受ける）で消す
  await page.getByLabel("やめるわけ").fill("e2e のテストでやめます");
  await page.getByRole("checkbox", { name: /取り消せないこと/ }).click();
  await removeButton().click();
  await until(async () => (await query({ kinds: [62], authors: [me.pk] })).length > 0, "消す依頼（kind 62）がリレーに届かない", 20_000);
  if (!page.dialogs.some((d) => /本当にアカウントを消しますか/.test(d))) throw new Error("最後の確認を出さずに消した");
  const [request] = await query({ kinds: [62], authors: [me.pk] });
  if (!request.tags.some((t) => t[0] === "relay" && t[1] === "ALL_RELAYS")) throw new Error(`全部のリレー宛て（ALL_RELAYS）になっていない：${JSON.stringify(request.tags)}`);
  if (request.content !== "e2e のテストでやめます") throw new Error("やめるわけが入っていない");
  await until(
    async () => {
      const [meta] = await query({ kinds: [0], authors: [me.pk] });
      const p = meta ? JSON.parse(meta.content) : null;
      return !!p && p.name === "" && p.picture === "" && meta.created_at > request.created_at - 1;
    },
    "名前・画像を空にしたプロフィール（kind 0）が届かない",
  );
  await until(() => visible(page, "拡張機能でログイン"), "消したあと、ログアウトしない", 15_000);

  // 読み取り専用のログインでは「アカウントを消す」を出さず、わけを出す
  const ro = await openFresh();
  await ro.getByText("読み取り専用", { exact: true }).first().click();
  await ro.getByLabel("npub または NIP-05").fill(nip19.npubEncode(user("e2e-vanish-ro").pk));
  await ro.getByRole("button", { name: "ログイン", exact: true }).click();
  await until(() => visible(ro, "読み取り専用でログインしています"), "読み取り専用でログインできない", 15_000);
  await goInApp(ro, "/settings?section=account");
  await until(() => visible(ro, /アカウントを消す依頼に署名できないため/), "読み取り専用で、出さないわけを書かない");
  if ((await ro.getByRole("button", { name: "アカウントを消す", exact: true }).filter({ visible: true }).count()) > 0) throw new Error("読み取り専用なのに「アカウントを消す」を出した");
  return page;
});

test("Amethyst・アカウントと安全：プロフィールの「⋯」から人を通報すると、p タグだけの kind 1984 が届き、その人の投稿を出さない", async () => {
  const me = user("e2e-ureport-me");
  const bad = user("e2e-ureport-bad");
  await profile(bad);
  await note(bad, "荒らしの投稿です e2e-ureport", 60);
  const page = await open(me);
  await goInApp(page, `/user/${bad.pk}`);
  await until(() => visible(page, "荒らしの投稿です e2e-ureport"), "投稿が出ない", 15_000);
  await page.getByLabel(/^そのほかの操作（/).filter({ visible: true }).first().click();
  await page.getByText("通報…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("なりすまし", { exact: true }).filter({ visible: true }).first().click();
  await until(async () => (await query({ kinds: [1984], authors: [me.pk] })).length > 0, "人の通報（kind 1984）がリレーに届かない");
  const [r] = await query({ kinds: [1984], authors: [me.pk] });
  if (r.tags.some((t) => t[0] === "e")) throw new Error("人の通報に投稿（e タグ）が入っている");
  if (!r.tags.some((t) => t[0] === "p" && t[1] === bad.pk && t[2] === "impersonation")) throw new Error(`p タグと理由がない：${JSON.stringify(r.tags)}`);
  // 通報した人は、この端末でミュートに入れて投稿を出さない
  await until(() => visible(page, "ミュート中なので投稿を隠しています"), "通報した人の投稿が見えたまま");
  await goInApp(page, "/settings?section=mute");
  await until(() => visible(page, "e2e-ureport-bad"), "通報した人がミュートの一覧にない（戻せない）");
  return page;
});

test("Amethyst・アカウントと安全：プライバシーロックは、ブラウザの Web 版では使えないわけだけを出す。Touch ID の窓口があれば、離れて戻るとロックし、確かめると開く", async () => {
  const me = user("e2e-privacy-me");
  const page = await open(me);
  await goInApp(page, "/settings");
  await page.getByRole("button", { name: "プライバシーロックの設定" }).filter({ visible: true }).first().click();
  await until(() => visible(page, /ブラウザの Web 版には、指紋・顔で本人を確かめるしくみがないため使えません/), "Web 版で使えないわけを出さない");
  if ((await page.getByRole("radio", { name: /^プライバシーロック：/ }).count()) > 0) throw new Error("Web 版なのに、ロックの選び方を出した");

  // Mac アプリのまね：Touch ID の窓口（auth）を置く。answer を false にすると断ったことにする
  await page.evaluate(() => {
    window.__e2eTouch = { answer: true, asked: 0 };
    window.noroshiDesktop = {
      platform: "darwin",
      keys: { save: async () => {}, load: async () => "", remove: async () => {} },
      setBadge: () => {},
      notify: () => {},
      onNavigate: () => () => {},
      auth: {
        available: async () => true,
        prompt: async () => {
          window.__e2eTouch.asked += 1;
          if (!window.__e2eTouch.answer) throw new Error("断った");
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
  // 離れて戻る（ブラウザの「隠れた・見えた」）。はじめは断る
  await page.evaluate(() => (window.__e2eTouch.answer = false));
  const setHidden = (hidden) =>
    page.evaluate((h) => {
      Object.defineProperty(document, "visibilityState", { value: h ? "hidden" : "visible", configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    }, hidden);
  await setHidden(true);
  await until(async () => (await page.getByTestId("privacy-lock").count()) > 0, "離れたときに画面を隠さない");
  await setHidden(false);
  await until(() => visible(page, "Noroshi はロック中です"), "戻ったときにロックしない");
  await until(() => visible(page, /確かめられませんでした/), "断ったのに、わけを出さない");
  // 確かめると開く
  await page.evaluate(() => (window.__e2eTouch.answer = true));
  await page.getByRole("button", { name: "Touch ID で開く" }).click();
  await until(async () => (await page.getByTestId("privacy-lock").count()) === 0, "確かめても開かない");
  return page;
});

test("Amethyst・アカウントと安全：新しく作ると 12 語の言葉（NIP-06）でも控えられ、その言葉でログインすると同じ公開鍵になる。NIP-06 の見本の言葉も決まった鍵になる", async () => {
  const page = await openFresh();
  await page.getByText("はじめての方：アカウントを作る").filter({ visible: true }).first().click();
  await page.getByLabel("名前", { exact: true }).fill("e2e-seed");
  await page.getByText("鍵を作る").click();
  const npub = (await page.getByText(/^npub1/).filter({ visible: true }).first().textContent()).trim();
  await page.getByRole("button", { name: "言葉を表示" }).click();
  const words = (await page.getByTestId("seed-words").innerText()).split(/\s+/).filter((w) => /^[a-z]+$/.test(w));
  if (words.length !== 12) throw new Error(`12 語にならない（${words.length} 語）`);
  await page.context().close();

  const login = await openFresh();
  await login.getByText("秘密鍵を入れる", { exact: true }).first().click();
  await login.getByText("12 語の言葉（シード）で入れる").click();
  const field = login.getByLabel("12 語の言葉");
  const make = () => login.getByRole("button", { name: "言葉から鍵を作る" }).click();
  // NIP-06 の見本の言葉は、決まった公開鍵（17162c92…）になる
  await field.fill("leader monkey parrot ring guide accident before fence cannon height naive bean");
  await make();
  await until(() => visible(login, /npub1zutzeysacnf…d2x7nu/), "NIP-06 の見本の言葉が、決まった公開鍵にならない");
  // 一覧にない言葉は断る
  await field.fill("leader monkey parrot ring guide accident before fence cannon height naive abcd");
  await make();
  await until(() => visible(login, /言葉が正しくありません/), "正しくない言葉を断らない");
  // 作ったときの言葉で入れると、作ったときと同じ公開鍵
  await field.fill(words.join(" "));
  await make();
  await until(() => visible(login, new RegExp(npub.slice(0, 16))), "言葉から作った公開鍵が、作ったときと違う");
  await login.getByRole("button", { name: "保存せずにログイン" }).click();
  await login.getByText("フォロー", { exact: true }).first().waitFor({ timeout: 15_000 });
  await goInApp(login, "/settings?section=account");
  await until(() => visible(login, npub), "言葉でログインしたアカウントが、作ったアカウントと違う");
  return login;
});

test("Amethyst・アカウントと安全：投稿の「リレーと中身」で中身（JSON）とどのリレーにあるかを見て、ほかのリレーにも送れる。リレーの情報（NIP-11）を開ける", async () => {
  const me = user("e2e-inspect-me");
  const friend = user("e2e-inspect-friend");
  await profile(friend);
  await contacts(me, [friend]);
  const target = await note(friend, "リレーを調べる投稿 e2e-inspect", 60);
  const page = await open(me);
  await until(() => visible(page, "リレーを調べる投稿 e2e-inspect"), "投稿が出ない", 15_000);
  await page.getByLabel("その他の操作", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("そのほか…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("リレーと中身…", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("中身を見る（JSON）", { exact: true }).filter({ visible: true }).first().click();
  await until(() => visible(page, "署名を確かめました（書いた本人のものです）"), "中身の画面で署名を確かめない");
  const json = JSON.parse(await page.getByLabel("イベントの中身（JSON）").filter({ visible: true }).first().textContent());
  if (json.id !== target.id || json.sig !== target.sig || json.content !== target.content) throw new Error("中身（JSON）が投稿と違う");
  await page.getByRole("tab", { name: "リレー" }).filter({ visible: true }).first().click();
  const relayName = RELAY.replace(/^ws:\/\//, "");
  await until(async () => (await page.getByLabel(`受け取ったリレー：${relayName}`).count()) > 0, "受け取ったリレーが出ない");
  await until(async () => (await page.getByLabel(`${relayName}：ある`).count()) > 0, "いまのリレーにあるかを聞かない");
  await page.getByRole("button", { name: "ほかのリレーにも送る" }).filter({ visible: true }).first().click();
  await until(() => visible(page, /1 \/ 1 のリレーに届きました/), "ほかのリレーにも送れない");

  // リレーの情報（NIP-11）：https のリレーは、情報を読んで出す
  await page.route(
    (url) => url.hostname === "info.e2e.example",
    (route) =>
      route.fulfill({
        status: 200,
        headers: { "content-type": "application/nostr+json", "access-control-allow-origin": "*" },
        body: JSON.stringify({
          name: "e2e のリレー",
          description: "自動の確認のリレーです",
          pubkey: friend.pk,
          software: "e2e-relay",
          supported_nips: [1, 11, 45, 62],
          limitation: { auth_required: true, max_content_length: 5000 },
          fees: { admission: [{ amount: 21000, unit: "msats" }] },
        }),
      }),
  );
  await goInApp(page, `/relay-info?url=${encodeURIComponent("wss://info.e2e.example")}`);
  await until(() => visible(page, "e2e のリレー"), "リレーの情報（NIP-11）の名前が出ない", 15_000);
  for (const t of ["自動の確認のリレーです", "45 数を聞く（COUNT）", "読み書きの前に認証（ログインの確かめ）が要ります", "入会：21 sats"]) {
    await until(() => visible(page, t), `リレーの情報に「${t}」が出ない`);
  }
  // 家の中・このパソコンのリレーは情報を読まない（設定のリレーの行を押すと開く）
  await goInApp(page, "/settings?section=relays");
  await page.getByRole("button", { name: `${relayName} の情報` }).filter({ visible: true }).first().click();
  await until(() => visible(page, /家の中・このパソコンのリレー/), "このパソコンのリレーの情報を読もうとした");
  return page;
});

test("Amethyst・アカウントと安全：使わないリレー（NIP-51 kind 10006）に入れると一覧を公開し、そのリレーにはつながない", async () => {
  const me = user("e2e-blocked-me");
  const page = await open(me);
  await goInApp(page, "/settings?section=blockedRelays");
  await page.getByLabel("使わないリレーの URL").fill(SILENT_RELAY);
  await page.getByRole("button", { name: "使わないリレーに入れる" }).click();
  await until(
    async () => {
      const [e] = await query({ kinds: [10006], authors: [me.pk] });
      return !!e && e.tags.some((t) => t[0] === "relay" && t[1].startsWith(SILENT_RELAY));
    },
    "使わないリレーの一覧（kind 10006）が届かない",
  );
  // DM 用リレーに、使わないリレーと、使ってよいリレー（比べるため。認証の要るテスト用リレー）を入れる。
  // 開き直すと、使ってよい方にはつなぎ、使わない方にはつながない（使わないにしなければ、つなぐことを確かめてある）
  await dmRelays(me, [RELAY, SILENT_RELAY, AUTH_RELAY]);
  const sockets = [];
  page.on("websocket", (ws) => sockets.push(ws.url()));
  await page.reload();
  await until(() => sockets.some((u) => u.startsWith(AUTH_RELAY)), "比べるためのリレーにもつながない（DM 用リレーを読んでいない）", 25_000).catch((e) => {
    throw new Error(`${e.message} ${JSON.stringify(sockets)}`);
  });
  await sleep(2000);
  if (sockets.some((u) => u.startsWith(SILENT_RELAY))) throw new Error("使わないリレーにつないだ");
  // 外すと一覧からも消える
  await goInApp(page, "/settings?section=blockedRelays");
  await page.getByRole("button", { name: `${SILENT_RELAY}/ を外す` }).filter({ visible: true }).first().click();
  await until(
    async () => {
      const [e] = await query({ kinds: [10006], authors: [me.pk] });
      return !!e && !e.tags.some((t) => t[0] === "relay");
    },
    "外しても一覧（kind 10006）から消えない",
  );
  return page;
});

test("Amethyst・アカウントと安全：フォロワーの数は、COUNT（NIP-45）に答えるリレーがあれば数で出す", async () => {
  const me = user("e2e-count-me");
  const star = user("e2e-count-star");
  await profile(star);
  for (const fan of [user("e2e-count-a"), user("e2e-count-b"), user("e2e-count-c")]) await contacts(fan, [star]);
  const page = await open(me);
  await goInApp(page, `/user/${star.pk}`);
  await until(async () => (await page.getByLabel("フォロワー 3 人を見る").count()) > 0, "COUNT で聞いたフォロワーの数が出ない", 15_000);
  return page;
});
