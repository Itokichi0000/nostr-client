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

import { connectBunker, signChecked } from "./bunker.js";
import { reviveRelays } from "./reconnect.js";
import { copyFilter, fetchPagedVerified, fetchVerified, matches, rawOf } from "./verify.js";
import { toHexPubkey } from "./ntfy.js";
import { awardedIn, awardTags, badgeCoord, followersOf, followsOf, hasProfile, jstDay, MAX_SKEW_SEC, morningDay, TaisoStore, vouchersOf } from "./taiso.js";
import { VERIFY_ALL } from "./watcher.js";

const DATA_DIR = process.env.DATA_DIR ?? "./data";
const official = toHexPubkey(process.env.TAISO_OFFICIAL);
if (!official) {
  console.error("[taiso] TAISO_OFFICIAL に公式アカウントの npub1… を書いてください（server/.env）");
  process.exit(1);
}
const BADGE_D = process.env.TAISO_BADGE_D || "noroshi-radio-taiso-10";
const NEED = Math.max(2, Number(process.env.TAISO_DAYS || 10));
// 公式のフォローの人が何人フォローしていれば信じるか（2 人だと、仲間 2 人で作った使い捨てのアカウントにも贈れてしまうので 3 人）
const MIN_TRUST = Math.max(1, Number(process.env.TAISO_MIN_TRUST || 3));
const coord = badgeCoord(official, BADGE_D);
const relays = (process.env.TAISO_RELAYS || process.env.DEFAULT_RELAYS || "wss://yabu.me,wss://r.kojira.io,wss://relay.damus.io,wss://nos.lol")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const HOUR = 3600_000;
const CHUNK = 200;
const MAX_PARTICIPANTS = 5000;
// 公式アカウントをフォローしている人の kind 3 は、リレーが 1 回に返す数に上限がある（strfry は 500）ので、
// 500 件ずつ until でさかのぼって読む（リレーごとに 10 回まで＝5,000 件）
const PAGE = 500;
const MAX_PAGES = 10;
// リレーにつなぎ直したら、2 秒まとめてから購読し直す（NDK は購読を送り直さない）。5 分ごとの見回りでも、
// 切れたリレーをつなぎ、購読し直す（watcher.js と同じ）
const RESUB_DEBOUNCE_MS = 2000;
// 自動の確認（server/test/taiso-e2e.test.js）だけ、時計をずらして朝にし、見直しの間を短くする
const TEST = process.env.TAISO_TEST === "1";
const SHIFT_MS = TEST ? Number(process.env.TAISO_TEST_SHIFT_MS || 0) : 0;
const CHECK_MS = TEST ? Number(process.env.TAISO_TEST_CHECK_MS || 1500) : 10 * 60_000;
const WATCHDOG_MS = TEST ? Number(process.env.TAISO_TEST_WATCHDOG_MS || 5 * 60_000) : 5 * 60_000;
const clock = () => Date.now() + SHIFT_MS;
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

const store = new TaisoStore(DATA_DIR);
// 署名をすべて確かめる（参加者の一覧・信頼の数えに偽物を入れない）
const ndk = new NDK({ explicitRelayUrls: relays, enableOutboxModel: false, ...VERIFY_ALL });

/**
 * 決まった時間で打ち切る読み込み。頼んだ条件に合い、署名を自分で確かめたものだけ
 * （NDK は偽の写しが先に届くと、本物を受け取らない。verify.js）。使う前に、書いた人・タグも確かめる（taiso.js）
 */
const fetchAll = (filter, ms = 15000) => fetchVerified(ndk, filter, { ms });

/** 公式アカウントのフォロー（信頼の土台） */
let officialFollows = new Set();
/** 参加している人（公式アカウントをフォローしている人） */
let participants = [];
let subs = [];

async function refreshPeople() {
  // 公式アカウントが書いた kind 3 だけ（リレーがほかの人の kind 3 を返しても、公式のフォローにしない）
  const mine = followsOf(await fetchAll({ kinds: [3], authors: [official] }), official);
  if (mine) officialFollows = mine;
  // 公式アカウントをフォローしている人：その人のいちばん新しい kind 3 に、まだ公式アカウントがいるか
  // 数が上限を超えたときは、前から数えている人・公式がフォローしている人を先に残す
  // （使い捨てのアカウントにたくさんフォローさせて、続けている人を見張りから押し出させない）
  const known = (pk) => (officialFollows.has(pk) ? 0 : store.streak(pk, jstDay(clock())) > 0 ? 1 : 2);
  const events = await fetchPagedVerified(ndk, { kinds: [3], "#p": [official], limit: PAGE }, { pages: MAX_PAGES, ms: 15000 });
  // 新しい kind 3 をたくさん作られると、前からフォローしている人の kind 3 が #p の読み込み（リレーごとに 5,000 件）から
  // はみ出す。朝の投稿が続いている人は、その人の kind 3 を書いた人で読み直して合わせる（いちばん新しいものだけ使う）
  const live = store.active(jstDay(clock())).slice(0, MAX_PARTICIPANTS);
  for (let i = 0; i < live.length; i += CHUNK) {
    const chunk = live.slice(i, i + CHUNK);
    events.push(...(await fetchAll({ kinds: [3], authors: chunk }, 8000)));
  }
  const followers = followersOf(events, official)
    .sort((a, b) => known(a) - known(b))
    .slice(0, MAX_PARTICIPANTS);
  const changed = followers.length !== participants.length || followers.some((p) => !participants.includes(p));
  participants = followers;
  log(`[taiso] 参加 ${participants.length} 人・公式のフォロー ${officialFollows.size} 人`);
  if (changed) watchPosts();
}

// 届いた写しの確かめは、購読を作り直しても使い続ける（同じ投稿は、はじめて届いたときだけ数える。
// つなぎ直したあとに流し直された投稿を、そのときの時刻で数え直さない）
const pass = copyFilter({ max: 50_000 });
/** 購読した時刻（秒。つなぎ直したときに、そこから読む） */
let subscribedSec = 0;
/** 購読した時刻（ミリ秒。つないだ直後の知らせで、作り直したばかりの購読を作り直さない） */
let subscribedAt = 0;

/**
 * 参加している人の投稿を、届いたときに数える。
 * resume：つなぎ直したとき・見回りのとき。前に購読した時刻から読む（切れていたあいだの投稿も読む。
 * 数えるのは投稿の時刻と届いた時刻の差が 10 分までのものなので、10 分より前は読まない）
 */
function watchPosts(resume = false) {
  for (const s of subs) s.stop();
  subs = [];
  const nowSec = Math.floor(Math.min(Date.now(), clock()) / 1000);
  const since = resume && subscribedSec > 0 ? Math.max(nowSec - MAX_SKEW_SEC, subscribedSec - 60) : nowSec - 60;
  for (let i = 0; i < participants.length; i += CHUNK) {
    const filter = { kinds: [1], authors: participants.slice(i, i + CHUNK), since };
    const count = (e) => {
      const raw = rawOf(e);
      // 頼んだ条件（書いた人・since）に合うものだけ（NDK も確かめているが、それに頼らない。verify.js）
      if (!matches(filter, raw) || !pass(raw)) return;
      const day = morningDay(raw, clock());
      if (day && store.mark(raw.pubkey, day)) log(`[taiso] ${raw.pubkey.slice(0, 8)}… の朝のハンコ（${day}・${store.streak(raw.pubkey, day)} 日目）`);
    };
    subs.push(
      ndk.subscribe(filter, {
        closeOnEose: false,
        groupable: false,
        cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
        skipVerification: true,
        onEvent: count,
        onEventDup: count,
      }),
    );
  }
  subscribedSec = nowSec;
  subscribedAt = Date.now();
}

let resubTimer = null;
/** リレーがつなぎ直したとき。NDK は購読を送り直さないので、こちらで作り直す（2 秒まとめてから） */
function relayConnected(relay) {
  if (subs.length === 0 || Date.now() - subscribedAt < RESUB_DEBOUNCE_MS) return;
  clearTimeout(resubTimer);
  resubTimer = setTimeout(() => {
    log(`[taiso] ${relay.url} につなぎ直したので購読し直します`);
    watchPosts(true);
  }, RESUB_DEBOUNCE_MS);
  resubTimer.unref?.();
}

/** 5 分ごとの見回り：切れたままのリレーをつなぎ、購読を作り直す（つなぎ直しの知らせを取りこぼしても止まらない） */
function check() {
  const revived = reviveRelays(ndk);
  if (revived > 0) log(`[taiso] 切れていた ${revived} 個のリレーにつなぎ直します`);
  if (subs.length > 0) watchPosts(true);
}

/** 信頼できる人か：プロフィールがあり、公式がフォローしているか、公式のフォローの人が MIN_TRUST 人以上フォローしている */
async function trusted(pk) {
  // その人が書いた kind 0 だけ（ほかの人のプロフィールで「プロフィールがある」にしない）
  if (!hasProfile(await fetchAll({ kinds: [0], authors: [pk], limit: 1 }, 8000), pk)) return false;
  if (officialFollows.has(pk)) return true;
  const authors = [...officialFollows].slice(0, 1000);
  const by = new Set();
  for (let i = 0; i < authors.length && by.size < MIN_TRUST; i += CHUNK) {
    // 数えるのは、公式のフォローの人が書いた kind 3 だけ
    const found = vouchersOf(await fetchAll({ kinds: [3], authors: authors.slice(i, i + CHUNK), "#p": [pk], limit: 20 }, 8000), pk, officialFollows);
    for (const v of found) by.add(v);
  }
  return by.size >= MIN_TRUST;
}

/** もう贈った人（サーバーの記録が消えても、リレーにある贈りものから戻す） */
async function loadAwarded() {
  // 公式アカウントが書いた、このバッジの贈りものだけ（ほかのバッジの贈りもので「もう贈った」にしない）
  const done = awardedIn(await fetchAll({ kinds: [8], authors: [official], "#a": [coord], limit: 500 }, 15000), official, coord);
  if (done.length > 0) store.markAwarded(done);
  log(`[taiso] 前に贈った人 ${done.length} 人`);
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
    // 公式アカウントの鍵で署名されたかを、署名そのもので確かめる（ev.pubkey は NDK が書くので確かめにならない。bunker.js）。
    // 違えば贈らず、贈ったことにもしない（あとでもう一度）
    await signChecked(ev, signer, official);
    await ev.publish();
    store.markAwarded(batch);
    log(`[taiso] 皆勤賞を ${batch.length} 人に贈りました`);
  }
}

async function main() {
  ndk.pool.on("relay:connect", relayConnected);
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
  setInterval(check, WATCHDOG_MS).unref?.();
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
