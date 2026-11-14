// 話題（NIP-7D kind 11）の種類と題。カード（KindCards）から読む軽い部分だけ（部屋のやりとりは topics.ts）
import type { NDKEvent, NDKKind } from "@nostr-dev-kit/ndk";
import { t } from "@/i18n";

export const TOPIC_KIND = 11 as NDKKind;
export const MAX_TOPIC_TITLE = 200;

/** 話題の題（なければ本文の頭） */
export function topicTitle(e: Pick<NDKEvent, "content" | "tags">): string {
  const title = e.tags.find((x) => x[0] === "title" && x[1])?.[1] ?? e.tags.find((x) => x[0] === "subject" && x[1])?.[1];
  if (title) return title.slice(0, MAX_TOPIC_TITLE);
  const first = e.content.split("\n").find((l) => l.trim()) ?? "";
  return first.slice(0, 60) || t("（題なし）");
}
