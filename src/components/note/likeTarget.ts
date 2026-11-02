// 写真をダブルタップしたときに、いいねする投稿（doubleTapLike.tsx）。投稿の本文（NoteRow の NoteBody）が渡し、写真の入れもの
// （Gallery）が読む。引用のカード（QuoteCard）は null を渡す（引用の中の写真で、外の投稿にいいねしない）。
// ほかの部品を読み込まない小さなファイルにしておく（NoteContent・NoteRow・Gallery のどこから読んでも、読み込みが輪にならない）
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { createContext } from "react";

export const LikeTarget = createContext<NDKEvent | null>(null);
