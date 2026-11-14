import { t } from "@/i18n";
// 投稿・リアクションなどを送るときの、段階ごとにかかった時間の記録（重さの記録のいちばん下に出す。本文・公開鍵は入れない）。
// 「投稿に時間がかかる」とき、署名・送り先を決める・最初のリレーに届く、のどこで待っているかを数で見るため
export type PublishTime = {
  at: number;
  kind: number;
  /** 署名にかかった時間（署名アプリ・Face ID の確認を含む） */
  signMs?: number;
  /** 送り先のリレーを決めるのにかかった時間 */
  setMs: number;
  /** 最初のリレーが受け取るまで（送りはじめてから） */
  firstMs?: number;
  /** 全部のリレーの返事がそろうまで */
  allMs?: number;
  targets: number;
  ok: number;
  failed: number;
  /** 最初に受け取ったリレー */
  first?: string;
  /** どこにも届かなかったわけ */
  error?: string;
};

const MAX = 12;
const times: PublishTime[] = [];
/** 署名にかかった時間（イベントの id ごと。送るときに取り出す） */
const signTimes = new Map<string, number>();

export function noteSignTime(id: string | undefined, ms: number) {
  if (!id) return;
  signTimes.set(id, Math.round(ms));
  if (signTimes.size > 50) signTimes.delete(signTimes.keys().next().value!);
}

export function takeSignTime(id: string): number | undefined {
  const ms = signTimes.get(id);
  signTimes.delete(id);
  return ms;
}

export function startPublishTime(kind: number): PublishTime {
  const t: PublishTime = { at: Date.now(), kind, setMs: 0, targets: 0, ok: 0, failed: 0 };
  times.push(t);
  if (times.length > MAX) times.shift();
  return t;
}

export function recentPublishTimes(): PublishTime[] {
  return times.slice();
}

const hostOf = (url: string) => url.replace(/^wss?:\/\//, "").replace(/\/$/, "");

export function composeTimeLine(c: ComposeTime): string {
  return `  ${new Date(c.at).toLocaleTimeString("ja-JP")} ` + t("投稿の画面：押してから署名まで {signed}ms · 閉じはじめるまで {leave}ms", { signed: c.signedMs, leave: c.leaveMs });
}

export function publishTimeLine(p: PublishTime): string {
  const when = new Date(p.at).toLocaleTimeString("ja-JP");
  const parts = [
    `kind ${p.kind}`,
    p.signMs !== undefined ? t("署名 {ms}ms", { ms: p.signMs }) : null,
    t("送り先を決める {ms}ms", { ms: p.setMs }),
    p.firstMs !== undefined
      ? t("最初に届く {ms}ms（{relay}）", { ms: p.firstMs, relay: p.first ? hostOf(p.first) : "-" })
      : p.error
        ? t("届かない（{error}）", { error: p.error.slice(0, 60) })
        : t("まだ届いていない"),
    p.allMs !== undefined ? t("全部の返事 {ms}ms", { ms: p.allMs }) : null,
    t("{ok}/{all} 個に届く", { ok: p.ok, all: p.targets }) + (p.failed ? t("・{n} 個は届かない", { n: p.failed }) : ""),
  ].filter(Boolean);
  return `  ${when} ${parts.join(" · ")}`;
}

/** 投稿の画面で「のろしを上げる」を押してから、署名が終わる・画面を閉じはじめるまで（押しても閉じないときに、どこで待っているか） */
export type ComposeTime = { at: number; signedMs: number; leaveMs: number };
const composeTimes: ComposeTime[] = [];
export function noteComposeTime(t: ComposeTime) {
  composeTimes.push(t);
  if (composeTimes.length > MAX) composeTimes.shift();
}
export function recentComposeTimes(): ComposeTime[] {
  return composeTimes.slice();
}

// 自動の確認・負荷の確認（scripts/soak-outbox.mjs）から読む
(globalThis as { __noroshiComposeTimes?: () => ComposeTime[] }).__noroshiComposeTimes = recentComposeTimes;
(globalThis as { __noroshiPublishes?: () => PublishTime[] }).__noroshiPublishes = recentPublishTimes;
