// いまの着せ替えで決まる投稿の見た目（theme/postLook.ts）
import { MOCHI_LOOK, POP_LOOK, type PostLook } from "./postLook";
import { useSkin } from "./ThemeProvider";

export function usePostLook(): PostLook {
  return useSkin().pop ? POP_LOOK : MOCHI_LOOK;
}
