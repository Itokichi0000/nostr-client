// ラジオたいそう皆勤賞を贈る見張り番（npm run taiso）。通知サーバーとは別に動かす。
//
//   参加：公式アカウント（TAISO_OFFICIAL）をフォローしている人
//   数える：日本時間の朝 5〜10 時に、このサーバーに届いた kind 1（投稿の時刻と届いた時刻の差が 10 分まで）
//   贈る：TAISO_DAYS 日（初めは 10 日）続いた人に、公式アカウントの名前で皆勤賞のバッジ（NIP-58 kind 8）を 1 回だけ
//   ずる対策：プロフィール（kind 0）があり、公式アカウントがフォローしているか、公式アカウントのフォローの人が
//            TAISO_MIN_TRUST 人以上フォローしている人だけ（使い捨てのアカウントに贈らない）
//
// 署名は bunker://（TAISO_BUNKER）。書いていないときは、贈る人を data/taiso-pending.json に書き出して知らせるだけ。
// sats は、このサーバーは送らない（公式アカウントの持ち主が、アプリの「皆勤賞の人」から手で Zap する）
import "./eventId.js";
import fs from "node:fs";
import path from "node:path";

import NDK, { NDKEvent, NDKSubscriptionCacheUsage } from "@nostr-dev-kit/ndk";

import { connectBunker } from "./bunker.js";
import { copyFilter, fetchVerified, rawOf } from "./verify.js";
import { toHexPubkey } from "./ntfy.js";
import { awardTags, badgeCoord, jstDay, morningDay, TaisoStore } from "./taiso.js";
import { VERIFY_ALL } from "./watcher.js";

const DATA_DIR = process.env.DATA_DIR ?? "./data";
const official = toHexPubkey(process.env.TAISO_OFFICIAL);
if (!official) {
  console.error("[taiso] TAISO_OFFICIAL に公式アカウントの npub1… を書いてください（server/.env）");
  process.exit(1);
}
const BADGE_D = process.env.TAISO_BADGE_D || "noroshi-radio-taiso-10";
const NEED = Math.max(2, Number(process.env.TAISO_DAYS || 10));
const MIN_TRUST = Math.max(1, Number(process.env.TAISO_MIN_TRUST || 2));
const coord = badgeCoord(official, BADGE_D);
const relays = (process.env.TAISO_RELAYS || process.env.DEFAULT_RELAYS || "wss://yabu.me,wss://r.kojira.io,wss://relay.damus.io,wss://nos.lol")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const HOUR = 3600_000;
const CHUNK = 200;
const MAX_PARTICIPANTS = 5000;
// 自動の確認（server/test/taiso-e2e.test.js）だけ、時計をずらして朝にし、見直しの間を短くする
const TEST = process.env.TAISO_TEST === "1";
const SHIFT_MS = TEST ? Number(process.env.TAISO_TEST_SHIFT_MS || 0) : 0;
const CHECK_MS = TEST ? Number(process.env.TAISO_TEST_CHECK_MS || 1500) : 10 * 60_000;
const clock = () => Date.now() + SHIFT_MS;
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

const store = new TaisoStore(DATA_DIR);
// 署名をすべて確かめる（参加者の一覧・信頼の数えに偽物を入れない）
const ndk = new NDK({ explicitRelayUrls: relays, enableOutboxModel: false, ...VERIFY_ALL });

/** 決まった時間で打ち切る読み込み。署名は自分で確かめる（NDK は偽の写しが先に届くと、本物を受け取らない。verify.js） */
const fetchAll = (filter, ms = 15000) => fetchVerified(ndk, filter, { ms });

/** いちばん新しい kind 3（置き換え型）を 1 人 1 つに */
function latestByAuthor(events) {
  const out = new Map();
  for (const e of events) if (!out.has(e.pubkey) || (out.get(e.pubkey).created_at ?? 0) < (e.created_at ?? 0)) out.set(e.pubkey, e);
  return out;
}

const pTags = (e) => e.tags.filter((t) => t[0] === "p" && /^[0-9a-f]{64}$/.test(t[1] ?? "")).map((t) => t[1]);

/** 公式アカウントのフォロー（信頼の土台） */
let officialFollows = new Set();
/** 参加している人（公式アカウントをフォローしている人） */
let participants = [];
let subs = [];

async function refreshPeople() {
  const [mine] = [...latestByAuthor(await fetchAll({ kinds: [3], authors: [official] })).values()];
  if (mine) officialFollows = new Set(pTags(mine));
  // 公式アカウントをフォローしている人：その人のいちばん新しい kind 3 に、まだ公式アカウントがいるか
  // 数が上限を超えたときは、前から数えている人・公式がフォローしている人を先に残す
  // （使い捨てのアカウントにたくさんフォローさせて、続けている人を見張りから押し出させない）
  const known = (pk) => (officialFollows.has(pk) ? 0 : store.streak(pk, jstDay(clock())) > 0 ? 1 : 2);
  const followers = [...latestByAuthor(await fetchAll({ kinds: [3], "#p": [official], limit: MAX_PARTICIPANTS }, 20000)).values()]
    .filter((e) => pTags(e).includes(official))
    .map((e) => e.pubkey)
    .sort((a, b) => known(a) - known(b))
    .slice(0, MAX_PARTICIPANTS);
  const changed = followers.length !== participants.length || followers.some((p) => !participants.includes(p));
  participants = followers;
  log(`[taiso] 参加 ${participants.length} 人・公式のフォロー ${officialFollows.size} 人`);
  if (changed) watchPosts();
}

/** 参加している人の投稿を、届いたときに数える */
function watchPosts() {
  for (const s of subs) s.stop();
  subs = [];
  const since = Math.floor(Math.min(Date.now(), clock()) / 1000) - 60;
  const pass = copyFilter();
  const count = (e) => {
    const raw = pass(rawOf(e));
    if (!raw) return;
    const day = morningDay(raw, clock());
    if (day && store.mark(raw.pubkey, day)) log(`[taiso] ${raw.pubkey.slice(0, 8)}… の朝のハンコ（${day}・${store.streak(raw.pubkey, day)} 日目）`);
  };
  for (let i = 0; i < participants.length; i += CHUNK) {
    subs.push(
      ndk.subscribe(
        { kinds: [1], authors: participants.slice(i, i + CHUNK), since },
        {
          closeOnEose: false,
          groupable: false,
          cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
          skipVerification: true,
          onEvent: count,
          onEventDup: count,
        },
      ),
    );
  }
}

/** 信頼できる人か：プロフィールがあり、公式がフォローしているか、公式のフォローの人が MIN_TRUST 人以上フォローしている */
async function trusted(pk) {
  const [profile] = await fetchAll({ kinds: [0], authors: [pk], limit: 1 }, 8000);
  if (!profile) return false;
  if (officialFollows.has(pk)) return true;
  const authors = [...officialFollows].slice(0, 1000);
  const by = new Set();
  for (let i = 0; i < authors.length && by.size < MIN_TRUST; i += CHUNK) {
    for (const e of await fetchAll({ kinds: [3], authors: authors.slice(i, i + CHUNK), "#p": [pk], limit: 20 }, 8000)) if (pTags(e).includes(pk)) by.add(e.pubkey);
  }
  return by.size >= MIN_TRUST;
}

/** もう贈った人（サーバーの記録が消えても、リレーにある贈りものから戻す） */
async function loadAwarded() {
  const awards = await fetchAll({ kinds: [8], authors: [official], "#a": [coord], limit: 500 }, 15000);
  const done = awards.filter((e) => e.pubkey === official).flatMap(pTags);
  if (done.length > 0) store.markAwarded(done);
  log(`[taiso] 前に贈った人 ${new Set(done).size} 人`);
}

let signer = null;
async function award() {
  const today = jstDay(clock());
  const cands = store.candidates(today, NEED).filter((p) => participants.includes(p));
  if (cands.length === 0) return;
  const ok = [];
  for (const pk of cands) if (await trusted(pk)) ok.push(pk);
  const skipped = cands.filter((p) => !ok.includes(p));
  if (skipped.length > 0) log(`[taiso] つながりが足りないので贈らない人 ${skipped.length} 人（あとで見直す）`);
  if (ok.length === 0) return;
  if (!signer) {
    const file = path.join(DATA_DIR, "taiso-pending.json");
    fs.writeFileSync(file, JSON.stringify({ coord, pubkeys: ok, at: new Date().toISOString() }, null, 2), { mode: 0o600 });
    log(`[taiso] 皆勤賞の人 ${ok.length} 人を ${file} に書き出しました（TAISO_BUNKER を書くと自動で贈ります）`);
    return;
  }
  for (let i = 0; i < ok.length; i += 100) {
    const batch = ok.slice(i, i + 100);
    const ev = new NDKEvent(ndk, { kind: 8, content: "", tags: awardTags(coord, batch) });
    await ev.sign(signer);
    if (ev.pubkey !== official) throw new Error("署名アプリが公式アカウントとは別の鍵で署名しました。TAISO_BUNKER を確かめてください");
    await ev.publish();
    store.markAwarded(batch);
    log(`[taiso] 皆勤賞を ${batch.length} 人に贈りました`);
  }
}

async function main() {
  await ndk.connect(5000).catch(() => {});
  log(`[taiso] 公式アカウント ${official.slice(0, 8)}…・バッジ ${BADGE_D}・${NEED} 日続いたら贈る`);
  if (process.env.TAISO_BUNKER) {
    try {
      signer = await connectBunker(ndk, process.env.TAISO_BUNKER, DATA_DIR, log);
      const user = await signer.user();
      if (user.pubkey !== official) throw new Error("bunker の鍵が TAISO_OFFICIAL と違います");
      log("[taiso] 署名アプリにつながりました");
    } catch (e) {
      log(`[taiso] 署名アプリにつながりませんでした（贈る人は書き出すだけにします）：${e instanceof Error ? e.message : e}`);
      signer = null;
    }
  } else {
    log("[taiso] TAISO_BUNKER がないので、贈る人を data/taiso-pending.json に書き出すだけにします");
  }
  await loadAwarded();
  await refreshPeople();
  setInterval(() => refreshPeople().catch((e) => log("[taiso]", e)), HOUR).unref?.();
  setInterval(() => award().catch((e) => log("[taiso]", e)), CHECK_MS);
  await award().catch((e) => log("[taiso]", e));
}

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    store.flush();
    process.exit(0);
  });
}
process.on("unhandledRejection", (e) => log("[taiso] 処理の途中でエラー（続けます）", e instanceof Error ? e.message : e));

void main();
