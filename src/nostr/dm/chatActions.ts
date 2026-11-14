// DM（とくにグループ）の LINE・Discord のような操作を送る。どれもふつうの NIP-17 のメッセージに Noroshi だけのタグを足したもの
// （extras.ts）。本文はほかのアプリでも読める文にしてある
import { cleanName } from "@/lib/format";

import { hideConversation, setMutedConv } from "./convPrefs";
import {
  announceTags,
  editTags,
  iconTags,
  isIconEmoji,
  leaveTags,
  MAX_NICK,
  nickTags,
  pollTags,
  pollText,
  systemTags,
  unsendTags,
  voteTags,
  type DmPoll,
} from "./extras";
import { noteGroupIcon, renameGroup, sendDm, useDmStore } from "./store";
import type { DmMessage } from "./types";
import { t } from "@/i18n";

const short = (t: string, n = 30) => {
  const s = t.replace(/\s+/g, " ").trim();
  return [...s].length > n ? `${[...s].slice(0, n).join("")}…` : s;
};

/** 投票を作って送る */
export async function sendPoll(conv: string, poll: DmPoll): Promise<void> {
  const question = cleanName(poll.question).slice(0, 200);
  const options = poll.options.map((o) => cleanName(o).slice(0, 80)).filter(Boolean);
  if (!question) throw new Error(t("質問を入れてください"));
  if (options.length < 2) throw new Error(t("選択肢を 2 つ以上入れてください"));
  const p = { question, options, multi: poll.multi };
  await sendDm(conv, pollText(p), pollTags(p));
}

/** 投票に答える（いくつでも選べる投票は、選んだもの全部を送る。空なら取り消し） */
export async function votePoll(conv: string, poll: DmMessage, choices: number[]): Promise<void> {
  const options = poll.x?.poll?.options ?? [];
  const names = choices.map((c) => options[c]).filter(Boolean);
  // i18n-ignore（本文はほかのアプリにも届く。Noroshi の画面はタグから作る）
  const body = names.length > 0 ? `📊 「${short(names.join("」「"), 60)}」に投票しました` : "📊 投票を取り消しました";
  await sendDm(conv, body, voteTags(poll.id, choices));
}

/** 自分のメッセージを書き直す（ほかのアプリでは、新しい文のメッセージに見える） */
export async function editMessage(conv: string, target: DmMessage, text: string): Promise<void> {
  const body = text.trim();
  if (!body) throw new Error(t("文を入れてください"));
  await sendDm(conv, body, editTags(target.id));
}

/** 自分のメッセージの送信を取り消す（Noroshi の画面から消える。ほかのアプリには残ることがある） */
export async function unsendMessage(conv: string, target: DmMessage): Promise<void> {
  // i18n-ignore
  await sendDm(conv, "メッセージの送信を取り消しました", unsendTags(target.id));
}

/** アナウンス（全員の会話の上に出す）。null で外す */
export async function announceMessage(conv: string, target: DmMessage | null, preview: string): Promise<void> {
  // i18n-ignore
  await sendDm(conv, target ? `📢 アナウンス：${short(preview, 60)}` : "📢 アナウンスを外しました", announceTags(target?.id ?? null));
}

/** グループのアイコン（絵文字）を変える */
export async function setGroupIcon(conv: string, icon: string): Promise<void> {
  if (!isIconEmoji(icon)) throw new Error(t("アイコンには絵文字を 1 つ選んでください"));
  const owner = useDmStore.getState().owner;
  if (owner) noteGroupIcon(owner, conv, icon, Math.floor(Date.now() / 1000));
  // i18n-ignore
  await sendDm(conv, `グループのアイコンを ${icon} にしました`, iconTags(icon));
}

/** このグループでの自分の呼び名（空で元に戻す） */
export async function setNickname(conv: string, nick: string): Promise<void> {
  const name = cleanName(nick).slice(0, MAX_NICK);
  // i18n-ignore
  await sendDm(conv, name ? `このグループでの呼び名を「${name}」にしました` : "このグループでの呼び名を元に戻しました", nickTags(name));
}

/** グループの名前を変えて、参加者にすぐ知らせる */
export async function renameAndTell(conv: string, name: string): Promise<void> {
  const subject = cleanName(name).slice(0, 100);
  if (!subject) throw new Error(t("名前を入れてください"));
  renameGroup(conv, subject);
  // i18n-ignore
  await sendDm(conv, `グループの名前を「${subject}」にしました`, systemTags("rename"));
}

/** 作ったグループに、はじめの知らせを送る */
export async function announceCreated(conv: string): Promise<void> {
  // i18n-ignore
  await sendDm(conv, "グループを作りました", systemTags("create"));
}

/**
 * グループを抜ける。NIP-17 のグループは参加者の組で決まるので、ほかの人がこの組に送ると、あなたにも届く。
 * Noroshi では、抜けたことを知らせてから、一覧から外して通知を切る
 */
export async function leaveGroup(conv: string): Promise<void> {
  // i18n-ignore
  await sendDm(conv, "グループを退出しました", leaveTags());
  setMutedConv(conv, true);
  hideConversation(conv, Math.floor(Date.now() / 1000) + 1);
}
