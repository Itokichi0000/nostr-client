// 投稿を裏で送る（X・Instagram と同じ）。押したら投稿画面はすぐ閉じ、写真が置き終わるのを待つ・署名する・リレーに上げるのは
// 裏で行う。そのあいだは知らせ（「のろしを上げます…」）を出し、送信の取り消しがオンなら「取り消す」を出す。
// 前は、署名が返るまで（リモート署名では署名アプリの返事を待つので数秒）・写真が置き終わるまで、投稿画面が閉じなかった。
// 送信の取り消し（Gmail・X と同じ）：押してから UNDO_MS たつまで上げない。待つあいだに署名と写真の置き場所への送信を済ませる。
// 下書きは上がるまで残しておくので、取り消したら・失敗したらそこから開き直せる
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { router } from "expo-router";
import { AppState } from "react-native";

import { feedback } from "@/lib/feedback";
import { removeDraft } from "@/lib/drafts";
import type { UploadedMedia } from "@/lib/upload";
import { publishSigned } from "@/nostr/actions";
import { publishStrokes } from "@/nostr/doodle";
import { hideEvent } from "@/nostr/hidden";
import { ndk } from "@/nostr/ndk";
import { clearInFlight, markInFlight } from "@/nostr/postsInFlight";
import { dismissToast, toast, updateToast } from "../overlay/Toast";
import type { MediaSlot } from "./Attachments";
import { t, tc } from "@/i18n";

/** 押してから上げるまで待つ時間（送信の取り消しがオンのとき） */
export const UNDO_MS = 5000;

/** 送る途中の知らせを出しておく上限（写真を置くのに時間がかかっても消えないように。終わったら閉じる） */
const WORKING_TOAST_MS = 10 * 60_000;

type Job = {
  id: number;
  cancelled: boolean;
  /** アプリが裏に回った：待たずに上げる（iPhone は裏に回るとタイマーが止まる） */
  rush: boolean;
  /** 上げはじめた（もう取り消せない） */
  publishing: boolean;
  /** 書き手がログアウトした・アカウントを消した：下書きを残し直さず、上げない（cancelBackgroundPosts） */
  gone: boolean;
  /** 書き手（下書きの持ち主） */
  owner?: string;
  toastId: number;
  event?: NDKEvent;
  /** 取り消しの待ちを終わらせる */
  wake?: () => void;
};
const jobs = new Map<number, Job>();
let seq = 0;

/**
 * アプリが裏に回る（画面を消す・ほかのアプリへ）ときは、待たずにすぐ上げる。iPhone は裏に回るとタイマーが止まるので、
 * 前は「上げます…」のまま開き直すまで上がらなかった（ほかの人から見ると、投稿できていない）。
 * 見るのは background だけ（inactive は、Face ID の確認・コントロールセンターでも来る。そこで取り消しの時間をなくさない）
 */
let watching = false;
function watchBackground() {
  if (watching) return;
  watching = true;
  AppState.addEventListener("change", (state) => {
    if (state !== "background") return;
    for (const job of [...jobs.values()]) {
      job.rush = true;
      job.wake?.();
    }
  });
}

/** 取り消したとき・失敗したときに開き直す投稿画面 */
export type Reopen = { draft: string; reply?: string; quote?: string; community?: string };

export type BackgroundPost = {
  /** 添付（並んでいる順）。置いている途中のものは、終わるのを待ってから署名する */
  media: MediaSlot[];
  /** 写真がそろったら、投稿を組み立てて署名する（投稿画面で押したときのアカウント・中身で） */
  sign: (media: UploadedMedia[]) => Promise<NDKEvent>;
  /** 送信の取り消し（押してから UNDO_MS は上げない） */
  undo: boolean;
  /** 押した時刻（取り消しの時間はここから数える。署名を待つあいだも数える） */
  pressedAt: number;
  replyTo?: NDKEvent;
  /** 送っているあいだの知らせ（「のろしを上げます…」） */
  waiting: string;
  /** 上がったときの知らせ */
  done: string;
  /** 下書き。置き終わった写真がそろったら、写真ごと残し直す（失敗・取り消しのあとに開くと、写真も戻る） */
  draft: { key: string; owner?: string; save: (media: UploadedMedia[]) => void };
  reopen: Reopen;
  /**
   * 投稿と一緒に上げるイベント（落書きの描き順 kind 2773。nostr/doodle.ts）。sign のあとに読む。
   * 取り消したときは上げない。届かなくても投稿は続ける
   */
  companions?: () => NDKEvent[];
  /** 署名できたとき（重さの記録に、押してから署名までの時間を残す） */
  onSigned?: (event: NDKEvent) => void;
};

const openDraft = (reopen: Reopen) => router.push({ pathname: "/compose", params: reopen });

/** 写真が置き終わるのを待つ。途中は知らせに「写真を置いています（1/3）…」と出す */
async function gather(job: Job, post: BackgroundPost): Promise<UploadedMedia[]> {
  const total = post.media.length;
  let ready = post.media.filter((s) => s.ready).length;
  const progress = () => {
    if (!job.cancelled && ready < total) updateToast(job.toastId, t("写真を置いています（{ready}/{total}）…", { ready, total }));
  };
  progress();
  const media = await Promise.all(
    post.media.map(async (s) => {
      if (s.ready) return s.ready;
      const up = await s.wait!;
      ready += 1;
      progress();
      return { ...up, alt: s.alt ?? up.alt };
    }),
  );
  if (!job.cancelled) updateToast(job.toastId, post.waiting);
  return media;
}

/** 取り消しの時間が終わるまで待つ（裏に回ったら、すぐ終わる） */
function waitUntil(job: Job, at: number): Promise<void> {
  return new Promise((resolve) => {
    const ms = at - Date.now();
    if (ms <= 0 || job.rush || job.cancelled) return resolve();
    const timer = setTimeout(() => {
      job.wake = undefined;
      resolve();
    }, ms);
    job.wake = () => {
      clearTimeout(timer);
      job.wake = undefined;
      resolve();
    };
  });
}

function cancel(job: Job, post: BackgroundPost) {
  if (job.cancelled || job.publishing) return;
  job.cancelled = true;
  jobs.delete(job.id);
  job.wake?.();
  // 先に出しておいた自分の投稿を、一覧から消す（リレーには上げていない）
  if (job.event) {
    clearInFlight(job.event.id);
    hideEvent(job.event.id);
  }
  toast(t("取り消しました。下書きに残しています"), "ok", { action: { label: t("開く"), onPress: () => openDraft(post.reopen) }, ms: 6000 });
}

/**
 * ログアウト・アカウントの切り離し・アカウントを消すとき（forgetAccountData）：そのアカウントで送っている途中の投稿を止める。
 * 止めないと、ログアウトのあとに下書きが書き戻され（置いている途中だった写真の分）、取り消しの時間を待っていた投稿が上がった。
 * もう上げはじめたもの（リレーに送り出したもの）は止められない
 */
export function cancelBackgroundPosts(owner: string): void {
  for (const job of [...jobs.values()]) {
    if (job.owner && job.owner !== owner) continue;
    if (job.cancelled || job.publishing) continue;
    job.cancelled = true;
    job.gone = true;
    jobs.delete(job.id);
    job.wake?.();
    if (job.event) {
      clearInFlight(job.event.id);
      hideEvent(job.event.id);
    }
    dismissToast(job.toastId);
  }
}

/** 失敗したあと「もう一度」で送り直すときの添付：置けたものはそのまま、置けなかったものは置き直す */
function retrySlots(slots: MediaSlot[], placed: (UploadedMedia | undefined)[]): MediaSlot[] {
  return slots.flatMap((s, i): MediaSlot[] => {
    if (s.ready) return [s];
    const up = placed[i];
    if (up) return [{ ready: up, alt: s.alt }];
    if (s.again) {
      const again = s.again;
      return [{ wait: again(), again, alt: s.alt }];
    }
    return [];
  });
}

/**
 * 投稿を裏で送る。呼んだらすぐ戻る（投稿画面はすぐ閉じてよい）。
 * 順番：写真が置き終わるのを待つ → 署名する → 自分の一覧に先に出す → 取り消しの時間が終わるのを待つ → リレーに上げる
 */
export function sendInBackground(post: BackgroundPost): void {
  const job: Job = { id: ++seq, cancelled: false, rush: false, publishing: false, gone: false, owner: post.draft.owner, toastId: 0 };
  jobs.set(job.id, job);
  watchBackground();
  job.toastId = toast(post.waiting, "ok", {
    ms: WORKING_TOAST_MS,
    action: post.undo ? { label: tc("undo", "取り消す"), onPress: () => cancel(job, post) } : undefined,
    // 続けてもう 1 つ投稿しても、この知らせ（この投稿の「取り消す」）を入れ替えない
    own: true,
  });
  // 置けた写真（失敗したときに、置けたものは置き直さない）
  const placed: (UploadedMedia | undefined)[] = post.media.map((s) => s.ready);
  for (const [i, s] of post.media.entries()) void s.wait?.then((up) => (placed[i] = { ...up, alt: s.alt ?? up.alt })).catch(() => {});

  void (async () => {
    try {
      const media = await gather(job, post);
      // 置いている途中だった写真も、下書きに残し直す（取り消し・失敗のあとに開くと、写真も戻る）
      if (!job.gone && post.media.some((s) => !s.ready)) post.draft.save(media);
      if (job.cancelled) return;
      const event = await post.sign(media);
      if (job.cancelled) return;
      job.event = event;
      post.onSigned?.(event);
      // 自分の一覧（ホーム・プロフィール・スレッド）には、上げるのを待たずにすぐ出す（取り消したら消す）。
      // 届くまでは淡く出す（nostr/postsInFlight.ts。届いたら濃く）
      markInFlight(event.id);
      try {
        ndk.subManager.dispatchEvent(event.rawEvent(), undefined, true);
      } catch {
        // 出せなくても、上げるのはこのあと
      }
      if (post.undo) await waitUntil(job, post.pressedAt + UNDO_MS);
      if (job.cancelled) return;
      job.publishing = true;
      jobs.delete(job.id);
      // もう取り消せないので、「取り消す」を外す（残すと、押しても何も起きないまま投稿が上がる）
      updateToast(job.toastId, post.waiting, { action: null });
      // 落書きの描き順は、投稿より先に上げはじめる（投稿を見た人が、すぐ再生できるように。待たない）
      const extra = post.companions?.() ?? [];
      if (extra.length > 0) void publishStrokes(extra);
      await publishSigned(event, post.replyTo);
      clearInFlight(event.id);
      dismissToast(job.toastId);
      removeDraft(post.draft.key, post.draft.owner);
      feedback.sent();
      toast(post.done);
    } catch (e) {
      jobs.delete(job.id);
      if (job.cancelled || job.gone) return;
      dismissToast(job.toastId);
      // 上がらなかった投稿は、自分の一覧からも消す（ほかの人には見えていない）
      if (job.event) {
        clearInFlight(job.event.id);
        hideEvent(job.event.id);
      }
      feedback.error();
      const why = e instanceof Error ? e.message : String(e);
      toast(t("{why}（下書きにも残しています）", { why }), "error", {
        action: { label: t("もう一度"), onPress: () => sendInBackground({ ...post, media: retrySlots(post.media, placed), pressedAt: Date.now(), undo: false }) },
        ms: 12_000,
      });
    }
  })();
}
