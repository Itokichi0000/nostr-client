// この端末で隠す投稿の id：自分で消したもの・署名が偽物だとわかったもの。一覧（NoteList）はこれを見て出さない
import { create } from "zustand";

export const useDeleted = create<{ ids: Record<string, true> }>()(() => ({ ids: {} }));

export function hideEvent(id: string) {
  useDeleted.setState((s) => (s.ids[id] ? s : { ids: { ...s.ids, [id]: true } }));
}
