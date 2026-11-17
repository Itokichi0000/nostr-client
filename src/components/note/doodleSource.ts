// 投稿が指している、落書きの描き順（docs/doodle.md）。投稿の本文（NoteContent）が渡し、画像の入れもの（Gallery）が読んで、
// その画像に「描くところを見る」のボタンを出す。ほかの部品を読み込まない小さなファイルにしておく（読み込みが輪にならない）
import { createContext } from "react";

import type { DoodleRef } from "@/nostr/doodleSpec";

/** author：投稿を書いた人（描き順のイベントも、この人が書いたものだけを使う） */
export const DoodleSource = createContext<{ author: string; refs: DoodleRef[] } | null>(null);
