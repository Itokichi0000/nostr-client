// 通知サーバーの起動。npm start（.env を読む）
import { bindHost, createApi, parsePubkeys, startupProblem } from "./http.js";
import { lookupInbox } from "./inbox.js";
import { createNtfySender, ntfyTopic, toHexPubkey } from "./ntfy.js";
import { installPinnedWebSocket, pinningProblem, publicOnlyDispatcher } from "./pinned.js";
import { createExpoSender } from "./push.js";
import { Store, TYPES } from "./store.js";
import { Watcher } from "./watcher.js";

const PORT = Number(process.env.PORT ?? 8787);
const DATA_DIR = process.env.DATA_DIR ?? "./data";
const store = new Store(DATA_DIR);
const defaultRelays = (process.env.DEFAULT_RELAYS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

// リレーにつなぐときに名前を引き直して、家の中・このパソコンのアドレスならつながない（登録のときに確かめたあとで、
// 名前の行き先を変えられても）。.env に書いたリレー（DEFAULT_RELAYS）と、開発用リレー（DEV_RELAY=1 の localhost）は持ち主が決めたものなので通す
const ownHosts = new Set(process.env.DEV_RELAY === "1" ? ["localhost"] : []);
for (const url of defaultRelays) {
  try {
    ownHosts.add(new URL(url).hostname.toLowerCase());
  } catch {
    // 読めない URL は見張らない（watcher.js）
  }
}
const pinnedSockets = installPinnedWebSocket({ allowHosts: ownHosts });
// LNURL の問い合わせ（lnurl.js）も同じ仕組みを使う
const pinnedFetches = publicOnlyDispatcher() !== null;

// 想定外のエラー：Promise のものは記録して続ける。それ以外は記録して終了し、タスク スケジューラなどに起動し直してもらう
process.on("unhandledRejection", (e) => {
  console.error("[notify] 処理の途中でエラー（続けます）", e instanceof Error ? e.stack ?? e.message : e);
});
process.on("uncaughtException", (e) => {
  console.error("[notify] 想定外のエラーで終了します", e instanceof Error ? e.stack ?? e.message : e);
  try {
    store.flush();
  } catch {
    // 書けなくても終了する
  }
  process.exit(1);
});
process.on("exit", () => store.flush());

const send = createExpoSender({
  accessToken: process.env.EXPO_ACCESS_TOKEN || undefined,
  onInvalidToken: (token) => {
    console.log("[push] 使われなくなった端末を削除しました");
    store.remove(token);
    scheduleRefresh();
  },
});
// ntfy：WATCH_PUBKEY を書くと、アプリからの登録なしでその人宛ての通知を ntfy に送る（Apple Developer Program が要らない）
const fixed = [];
if (process.env.WATCH_PUBKEY) {
  const pubkey = toHexPubkey(process.env.WATCH_PUBKEY);
  if (!pubkey) {
    console.error("[ntfy] WATCH_PUBKEY が読めません。npub1… か 64 桁の hex を書いてください");
    process.exit(1);
  }
  const topic = ntfyTopic(process.env.NTFY_TOPIC, DATA_DIR);
  const server = process.env.NTFY_SERVER || "https://ntfy.sh";
  const types = (process.env.NOTIFY_TYPES || TYPES.join(","))
    .split(",")
    .map((s) => s.trim())
    .filter((t) => TYPES.includes(t));
  // グループチャット（Marmot）：アプリの「メンバーと設定」の「通知サーバー用の番号」を、カンマ区切りで書く（h@wss://リレー|wss://リレー）
  const groups = parseMarmotGroups(process.env.WATCH_MARMOT_GROUPS ?? "");
  if (groups.length > 0) console.log(`[ntfy] グループチャット ${groups.length} 個の新着も知らせます`);
  fixed.push({
    name: "ntfy",
    pubkey,
    relays: [],
    groups,
    types,
    deliver: createNtfySender({ server, topic, token: process.env.NTFY_TOKEN || undefined, scheme: process.env.APP_SCHEME ?? "satsosnostr" }),
  });
  // トピック名は知っている人が通知を読めるので、ログには先頭だけ出す（全部は .env か data/ntfy-topic.txt）
  console.log(`[ntfy] ${server.replace(/\/+$/, "")}/${topic.slice(0, 8)}… に送ります（${types.join(", ")}）`);
  console.log("[ntfy] iPhone の ntfy アプリで、このトピックを購読してください（トピック名の全部は data/ntfy-topic.txt。人に教えない）");
}

/** WATCH_MARMOT_GROUPS を読む（形の合わないものは捨てる。30 個・リレーは 4 つまで） */
function parseMarmotGroups(text) {
  const out = [];
  for (const item of text.split(",")) {
    const [h, relays = ""] = item.trim().split("@");
    if (!/^[0-9a-f]{64}$/.test(h ?? "")) continue;
    const urls = relays.split("|").map((r) => r.trim()).filter((r) => /^wss?:\/\/[^\s|,@]+$/.test(r)).slice(0, 4);
    if (urls.length > 0) out.push({ h, relays: urls });
    if (out.length >= 30) break;
  }
  return out;
}

const followsOnly = process.env.NOTIFY_FOLLOWS_ONLY === "1";
if (followsOnly) console.log("[watch] フォローしている人からの通知だけ届けます（NOTIFY_FOLLOWS_ONLY=1。DM は差出人がわからないので全部届けます）");
const watcher = new Watcher({ store, send, defaultRelays, fixed, followsOnly });

// 登録が続けて変わっても、購読し直すのは少し待ってから 1 回にする
let timer = null;
function scheduleRefresh() {
  clearTimeout(timer);
  timer = setTimeout(() => watcher.refresh().catch((e) => console.error("[watch]", e)), 1000);
}

// ntfy だけで使うとき（EXPO_PUSH=1 でないとき）は、端末の登録を受け付けない（/register を開かない）。
// 前の版の設定（ntfy と API_KEY の両方）では、API_KEY があれば登録も受ける
const registration = process.env.EXPO_PUSH === "1" || fixed.length === 0 || !!process.env.API_KEY;
// 端末の登録を受けないとき・PUBLIC_URL がないときは、このパソコンの中からしか開かない（HOST を書けばそこで待ち受ける。
// 家の中の iPhone から PUBLIC_URL なしで登録するときは HOST=0.0.0.0 などを書く）
const HOST = bindHost({ host: process.env.HOST, registration, publicUrl: process.env.PUBLIC_URL });
// 外から届くアドレスで、だれでも登録できる設定では起動しない（使い捨ての鍵で登録の枠を埋めて、ほかの人を締め出せるので）
const problem = startupProblem({ host: HOST, registration, allowedPubkeys: parsePubkeys(process.env.ALLOWED_PUBKEYS), openRegistration: process.env.OPEN_REGISTRATION === "1" });
if (problem) {
  console.error(`[notify] ${problem}`);
  process.exit(1);
}
// だれでも登録できる設定で、つなぐときに行き先を確かめられない（Node が違う）ときも起動しない（pinned.js）
const pinProblem = pinningProblem({ pinned: pinnedSockets && pinnedFetches, registration, allowedPubkeys: parsePubkeys(process.env.ALLOWED_PUBKEYS) });
if (pinProblem) {
  console.error(`[notify] ${pinProblem}`);
  process.exit(1);
}
const api = createApi({ store, apiKey: process.env.API_KEY || undefined, onChange: scheduleRefresh, registration });
if (registration && !process.env.ALLOWED_PUBKEYS) console.log("[notify] だれでも登録できます。自分と仲間だけにするなら ALLOWED_PUBKEYS に公開鍵（16 進数）をカンマ区切りで書いてください");
// 60 日登録し直していない端末は外す（アプリを消した端末・作っただけの登録で、枠が埋まったままにならないように）
const REGISTRATION_TTL_MS = Number(process.env.REGISTRATION_TTL_DAYS || 60) * 24 * 3600_000;
const pruneTimer = setInterval(() => {
  if (store.pruneStale(REGISTRATION_TTL_MS)) scheduleRefresh();
}, 6 * 3600_000);
pruneTimer.unref?.();
if (store.pruneStale(REGISTRATION_TTL_MS)) console.log(`[notify] しばらく登録し直していない端末を外しました（残り ${store.registrations.size} 台）`);
api.listen(PORT, HOST, () => {
  console.log(`[notify] http://${HOST === "0.0.0.0" ? "localhost" : HOST}:${PORT} で待ち受け中（登録 ${store.registrations.size} 台）`);
  if (registration) console.log("[notify] 端末の登録は、その公開鍵で署名した要求（NIP-98）だけ受け付けます");
  if (registration && !process.env.PUBLIC_URL)
    console.log("[notify] PUBLIC_URL がないので、このパソコン・家の中から、家の中の IP（http://192.168.x.x など）あての登録だけ受け付けます（家の中の iPhone から使うときは HOST=0.0.0.0 も書く）。外から使うときは、.env の PUBLIC_URL に外から見える URL を書いてください");
  if (process.env.DEV_RELAY === "1") console.log("[notify] DEV_RELAY=1：ws://localhost のリレーも登録できます（公開するサーバーではオフにしてください）");
  scheduleRefresh();
  // 見張る人が反応・DM を受け取っているリレーも足す（見つかったら購読し直す）
  for (const f of fixed) {
    lookupInbox(defaultRelays, f.pubkey)
      .then((relays) => {
        if (relays.length === 0) return;
        f.relays = relays;
        console.log(`[ntfy] 自分のリレー一覧から ${relays.length} 個のリレーも見張ります`);
        scheduleRefresh();
      })
      .catch(() => {});
  }
});

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    watcher.stop();
    store.flush();
    api.close(() => process.exit(0));
  });
}
