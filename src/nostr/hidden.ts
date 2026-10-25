// この端末で隠す投稿の id：自分で消したもの・署名が偽物だとわかったもの。一覧（NoteList）はこれを見て出さない
import { create } from "zustand";

export const useDeleted = create<{ ids: Record<string, true> }>()(() => ({ ids: {} }));

export function hideEvent(id: string) {
  useDeleted.setState((s) => (s.ids[id] ? s : { ids: { ...s.ids, [id]: true } }));
}

/** 署名が偽物だったので隠した id（あとで同じ id の本物が届いたら戻す。自分で消したものは戻さない） */
const forgedHidden = new Set<string>();

export function hideForged(id: string) {
  if (useDeleted.getState().ids[id]) return;
  forgedHidden.add(id);
  hideEvent(id);
}

export function unhideForged(id: string) {
  if (!forgedHidden.delete(id)) return;
  useDeleted.setState((s) => {
    const { [id]: _, ...rest } = s.ids;
    return { ids: rest };
  });
}
