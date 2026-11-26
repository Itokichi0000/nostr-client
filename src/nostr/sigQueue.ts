// 署名の確かめを、少しずつ（1 回 8 ミリ秒まで）に分けて行う。
// NDK はふだん、届いたイベントを 1 件ずつその場で確かめるので、たくさん届くと画面が固まっていた。
// ここに任せると、NDK はイベントを先に画面へ渡し、確かめは後ろで進める（偽の署名なら、そのリレーを NDK が信用しなくなる）。
// 確かめそのものは nostr-tools（NDK と同じ @noble の実装）に任せ、自前の暗号処理はしない
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { getEventHash, verifyEvent, type NostrEvent } from "nostr-tools/pure";
import { kv } from "@/lib/kv";

/** done：確かめ終わった（先に回す列に移したとき、同じものが 2 つの列に入るので、あとの方は飛ばす） */
type Job = { raw: NostrEvent; resolve: (ok: boolean) => void; done: boolean };

const SLICE_MS = 8;
/**
 * 後回しの列だけが残っているときは、1 回ごとにこれだけ休んでから続ける（画面の描き直し・指の操作に JS のスレッドを渡す）。
 * iPhone（Hermes）では 1 件 10ms ほどかかり、休まずに続けると、たまった数百件を確かめ終わるまで JS のスレッドが
 * ほとんど埋まって、スクロール・押した反応が引っかかっていた（2026-11-03）。先に回す列（画面に出すもの）は休まない
 */
const BREATHE_MS = 12;
/**
 * 先に回す列：画面に出す投稿（verifyShown.ts）と、使う前に確かめるもの（verified()）。
 * NDK が届いたものを後回しで確かめる列（queue）より先に回す。iPhone（Hermes）では 1 件 10ms ほどかかり、
 * 後回しの列が何百とたまると、見えている投稿・押したものの確かめが、その後ろで何秒も待っていた
 */
const urgent: Job[] = [];
const queue: Job[] = [];
let scheduled = false;
/** 待っている数（2 つの列に入ったものも 1 つに数える） */
let waiting = 0;

/** 重さの記録（diagnostics.ts）が読む数：確かめた数・かかった時間・覚えていた結果を使った数 */
export const verifyCounters = { verified: 0, ms: 0, reused: 0 };
export const verifyQueueLength = () => waiting;

function pump() {
  scheduled = false;
  const start = Date.now();
  while ((urgent.length > 0 || queue.length > 0) && Date.now() - start < SLICE_MS) {
    const job = (urgent.length > 0 ? urgent : queue).shift()!;
    if (job.done) continue;
    job.done = true;
    waiting -= 1;
    let ok = false;
    const t0 = performance.now();
    try {
      ok = verifyEvent(job.raw);
    } catch {
      ok = false;
    }
    verifyCounters.verified += 1;
    verifyCounters.ms += performance.now() - t0;
    // 自動の確認（scripts/e2e）：window.__noroshiVerifyTally を置いたときだけ、確かめた数を足す
    const tally = (globalThis as { __noroshiVerifyTally?: { n: number } }).__noroshiVerifyTally;
    if (tally) tally.n += 1;
    job.resolve(ok);
  }
  if (urgent.length > 0) schedule();
  else if (queue.length > 0) schedule(BREATHE_MS);
}

/** 次に回す時刻。休んでいるあいだに先に回すものが来たら、休みを切り上げる */
let timer: ReturnType<typeof setTimeout> | null = null;
let timerAt = 0;
function schedule(delay = 0) {
  const at = Date.now() + delay;
  if (scheduled && timerAt <= at) return;
  if (timer) clearTimeout(timer);
  scheduled = true;
  timerAt = at;
  timer = setTimeout(() => {
    timer = null;
    pump();
  }, delay);
}

/**
 * 確かめた結果（id → 署名と結果）。同じイベントは、いくつものリレー・いくつもの購読から何度も届く。
 * NDK は購読ごとにしか重ならないようにしておらず、覚えておく数も少ない（1000 件・1 分）うえ、
 * 後回しで確かめている間に届いた同じイベントはまた確かめるので、公開リレーでは同じ署名を何度も確かめていた（CPU の 2 割近く）
 */
const MAX_KNOWN = 20_000;
const known = new Map<string, { sig: string; ok: boolean }>();
/** 確かめている途中のもの（id と署名ごと） */
const inflight = new Map<string, Promise<boolean>>();
/** 確かめを待っているもの（id と署名ごと。先に回す列へ移すため） */
const jobs = new Map<string, Job>();

function remember(id: string, sig: string, ok: boolean) {
  // 本物の署名を確かめた記録は、同じ id の偽物（署名だけ壊したもの）で上書きしない
  if (!ok && known.get(id)?.ok) return;
  known.delete(id);
  known.set(id, { sig, ok });
  if (known.size > MAX_KNOWN) known.delete(known.keys().next().value!);
  if (ok) {
    saveGenuine(id, sig);
    onGenuine(id);
  }
}

/**
 * 本物と確かめたイベントを端末に覚える（id の頭 40 文字と署名の頭 24 文字）。開くたびに、前に確かめた同じ投稿・通知・プロフィールの
 * 署名を確かめ直していて、iPhone（Hermes）では 1 件 10〜20ms、開いて 10 秒のうち 4 秒ほど JS のスレッドが埋まっていた（2026-11-26）。
 * 使うのは、中身から計算した id が同じときだけ（id は書いた人・時刻・中身のハッシュなので、id が合えば、前に確かめた本物と同じ中身）。
 * 署名が違う写し（署名だけ壊した偽物）は当たらないので、今までどおり確かめて偽物として扱う。偽物は覚えない
 */
const GENUINE_KEY = "noroshi.sig.genuine.v1";
const MAX_SAVED = 4000;
const SAVED_LEN = 64;
const SAVE_AFTER_MS = 15_000;
const savedKey = (id: string, sig: string) => id.slice(0, 40) + sig.slice(0, 24);
let saved: Set<string> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function savedSet(): Set<string> {
  if (saved) return saved;
  saved = new Set();
  try {
    const s = kv.getItem(GENUINE_KEY) ?? "";
    for (let i = 0; i + SAVED_LEN <= s.length; i += SAVED_LEN) saved.add(s.slice(i, i + SAVED_LEN));
  } catch {}
  return saved;
}

function saveGenuine(id: string, sig: string) {
  if (id.length !== 64 || sig.length < 24) return;
  const set = savedSet();
  const k = savedKey(id, sig);
  if (set.has(k)) return;
  set.add(k);
  if (set.size > MAX_SAVED) set.delete(set.values().next().value!);
  if (!saveTimer) {
    saveTimer = setTimeout(() => {
      saveTimer = null;
      try {
        kv.setItem(GENUINE_KEY, [...savedSet()].join(""));
      } catch {}
    }, SAVE_AFTER_MS);
  }
}

/** 最後のアカウントのログアウト：覚えた記録を消す（見ていた投稿がわかるため。forgetAccount.ts） */
export function forgetGenuineRecords() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  saved = new Set();
  try {
    kv.removeItem(GENUINE_KEY);
  } catch {}
}

/** この id の本物の署名を確かめたことがあるか */
export function hasGenuine(id: string): boolean {
  return known.get(id)?.ok === true;
}

/**
 * 前に確かめた結果を使ってよいか：同じ id・同じ署名で、中身から計算した id も同じとき（中身だけ変えた偽物を通さない）。
 * id の計算（ハッシュ）は署名の確かめよりずっと軽い
 */
const sameContent = (raw: NostrEvent) => {
  try {
    return getEventHash(raw) === raw.id;
  } catch {
    return false;
  }
};

/**
 * NDK の signatureVerificationFunction に渡す（NDK は event だけを渡すので、後回しの列に入る）。
 * soon：先に回す列に入れる（画面に出す・使う前に確かめるとき）。後回しの列で待っているものも、先に回す列へ移す
 */
export function verifyInSlices(event: NDKEvent, soon = false): Promise<boolean> {
  return verifyRawInSlices(event.rawEvent() as NostrEvent, soon);
}

/**
 * NDKEvent になっていないイベント（Zap の受領の中の Zap リクエストなど）を、同じ列で少しずつ確かめる。
 * 同じ id と署名は覚えた結果を使う（中身から計算した id も比べる）
 */
export function verifyRawInSlices(raw: NostrEvent, soon = false): Promise<boolean> {
  const hit = raw.id ? known.get(raw.id) : undefined;
  if (hit && hit.sig === raw.sig) {
    verifyCounters.reused += 1;
    return Promise.resolve(hit.ok && sameContent(raw));
  }
  // 前に開いたときに本物と確かめたもの（中身から計算した id も同じとき）
  if (raw.id && raw.sig && savedSet().has(savedKey(raw.id, raw.sig)) && sameContent(raw)) {
    verifyCounters.reused += 1;
    known.delete(raw.id);
    known.set(raw.id, { sig: raw.sig, ok: true });
    if (known.size > MAX_KNOWN) known.delete(known.keys().next().value!);
    return Promise.resolve(true);
  }
  const key = `${raw.id}:${raw.sig}`;
  const pending = inflight.get(key);
  if (pending) {
    verifyCounters.reused += 1;
    const waitingJob = jobs.get(key);
    if (soon && waitingJob && !waitingJob.done) {
      urgent.push(waitingJob);
      schedule();
    }
    return pending.then((ok) => ok && sameContent(raw));
  }
  const job = new Promise<boolean>((resolve) => {
    const j: Job = { raw, resolve, done: false };
    jobs.set(key, j);
    waiting += 1;
    (soon ? urgent : queue).push(j);
    // 後回しのものは、ほかに回す予定がなければ少し休んでから（届いたその場で確かめ始めない）
    schedule(soon ? 0 : BREATHE_MS);
  }).then((ok) => {
    inflight.delete(key);
    jobs.delete(key);
    if (raw.id && raw.sig) remember(raw.id, raw.sig, ok);
    return ok;
  });
  inflight.set(key, job);
  return job;
}

/**
 * 署名が偽物だとわかったイベント（id と署名の組。表示や土台に使わない）。
 * id だけで覚えると、本物の投稿の署名だけを壊した偽物を送るだけで、本物まで使えなくなる
 */
const forged = new Set<string>();
const forgedKey = (id: string, sig: string | undefined) => `${id}:${sig ?? ""}`;
export function markForged(id: string, sig: string | undefined) {
  forged.add(forgedKey(id, sig));
}
export function isForged(id: string, sig: string | undefined): boolean {
  return forged.has(forgedKey(id, sig));
}

/** 本物だとわかったとき（偽物のせいで隠していた投稿を戻す。ndk.ts が受け取る） */
let onGenuine: (id: string) => void = () => {};
export function setOnGenuine(fn: (id: string) => void) {
  onGenuine = fn;
}

/**
 * このイベントを信じてよいか（署名が本物か）。NDK は確かめを後回しにして先に画面へ渡すので、
 * フォロー一覧・ミュート一覧の土台にする前や、DM を復号する前には、これで確かめてから使う
 */
export async function verified(event: NDKEvent, soon = true): Promise<boolean> {
  if (!event.id || !event.sig || isForged(event.id, event.sig)) return false;
  const raw = event.rawEvent() as NostrEvent;
  // NDK の「確かめ済み」は id だけで決めることがある（eventIdFix.ts）。中身から計算した id と合うときだけ信じる。
  // 合わないときは偽物の印（id と署名の組）を付けない：本物の id と署名のまま中身だけ書き換えた写しで印を付けると、
  // あとから届く本物（同じ id と署名）まで偽物として捨ててしまう
  if (!sameContent(raw)) return false;
  if (event.signatureVerified === true) return true;
  // 使う前の確かめは、NDK が後回しで確かめている列より先に回す（soon が false：急がないもの。後回しの列で確かめる）
  const ok = await verifyInSlices(event, soon);
  if (!ok) markForged(event.id, event.sig);
  return ok;
}
