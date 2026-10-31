// iPhone 版の SQLite キャッシュ（NDK Mobile）は、見たイベントを全部ためて消さない。
// 何週間も使うと events が何十万行にもなり、読むたびの検索が遅くなって「重い」と感じる。
// 1 日に 1 回、古い使い捨てのイベント（投稿・反応・Zap など）を消す。自分のものと置き換え型（プロフィール・一覧）は残す
import { Platform } from "react-native";

import { kv } from "@/lib/kv";
import { ndk } from "./ndk";

/** これより古い使い捨てのイベントを消す */
const KEEP_DAYS = 14;
/** 反応・リポスト・Zap の受領は数を出すためだけのものなので、もっと早く消す（いちばん数が多い） */
const KEEP_REACTION_DAYS = 2;
/** これだけ読み直していない人のプロフィールは消す（起動のたびに全部を読み込むので、増え続けると起動が遅くなる） */
const KEEP_PROFILE_DAYS = 30;
/**
 * ほかの人のフォロー一覧（kind 3）。1 つが 10〜50KB あり、フォロワーの画面を開くと何百も入る（Amethyst も古い版は消す）。
 * 置き換え型なので残していたが、要るときはリレーから取り直せる。これより古いものと、多すぎる分を消す
 */
const KEEP_OTHERS_CONTACTS_DAYS = 7;
const MAX_OTHERS_CONTACTS = 1000;
/** 消すのは 1 日に 1 回まで */
const PRUNE_EVERY_MS = 24 * 60 * 60_000;
/** 起動してすぐは画面の表示を優先し、少し待ってから */
const START_DELAY_MS = 15_000;
const KEY = "noroshi.cache.prunedAt";

type Params = (string | number)[];
type Db = {
  runSync: (sql: string, ...params: Params) => unknown;
  /** expo-sqlite の非同期版（別のスレッドで動くので、消しているあいだも画面が止まらない） */
  runAsync?: (sql: string, ...params: Params) => Promise<unknown>;
  execSync: (sql: string) => void;
};

function database(): Db | null {
  const db = (ndk.cacheAdapter as unknown as { db?: Db } | undefined)?.db;
  return db && typeof db.runSync === "function" ? db : null;
}

/** 実際に消す。かかった時間を返す（ログ用） */
export async function pruneCache(me: string): Promise<number> {
  const db = database();
  if (!db) return 0;
  const run = (sql: string, ...params: Params) => (db.runAsync ? db.runAsync(sql, ...params) : Promise.resolve(db.runSync(sql, ...params)));
  const started = Date.now();
  const nowSec = Math.floor(Date.now() / 1000);
  const day = 24 * 60 * 60;
  try {
    // 時刻の索引がないと毎回全部を見るので、1 度だけ作る（IF NOT EXISTS）
    await run("CREATE INDEX IF NOT EXISTS idx_events_created_at ON events (created_at);");
    // 反応・リポスト・Zap の受領（自分のものは残す）
    await run("DELETE FROM events WHERE created_at < ? AND pubkey != ? AND kind IN (6, 7, 16, 9735);", nowSec - KEEP_REACTION_DAYS * day, me);
    // 置き換え型（kind 0・3、10000〜19999、30000〜39999）と自分のイベントは残す
    await run(
      "DELETE FROM events WHERE created_at < ? AND pubkey != ? AND kind NOT IN (0, 3) AND NOT (kind BETWEEN 10000 AND 19999) AND NOT (kind BETWEEN 30000 AND 39999);",
      nowSec - KEEP_DAYS * day,
      me,
    );
    // ほかの人のフォロー一覧（kind 3）：古いもの、そして新しい順で上限より後ろのもの
    await run("DELETE FROM events WHERE kind = 3 AND pubkey != ? AND created_at < ?;", me, nowSec - KEEP_OTHERS_CONTACTS_DAYS * day);
    await run(
      "DELETE FROM events WHERE kind = 3 AND pubkey != ? AND id NOT IN (SELECT id FROM events WHERE kind = 3 AND pubkey != ? ORDER BY created_at DESC LIMIT ?);",
      me,
      me,
      MAX_OTHERS_CONTACTS,
    );
    await run("DELETE FROM event_tags WHERE event_id NOT IN (SELECT id FROM events);");
    await run("DELETE FROM profiles WHERE catched_at < ? AND pubkey != ?;", nowSec - KEEP_PROFILE_DAYS * day, me);
  } catch {
    // キャッシュの形が違う版では何もしない
  }
  return Date.now() - started;
}

let timer: ReturnType<typeof setTimeout> | null = null;

/** ログインしたら予約する。Web 版（キャッシュが別の形）では何もしない */
export function scheduleCachePrune(me: string) {
  if (Platform.OS === "web") return;
  if (timer) clearTimeout(timer);
  const last = Number(kv.getItem(KEY) ?? 0);
  if (Date.now() - last < PRUNE_EVERY_MS) return;
  timer = setTimeout(() => {
    timer = null;
    void pruneCache(me).finally(() => kv.setItem(KEY, String(Date.now())));
  }, START_DELAY_MS);
}
