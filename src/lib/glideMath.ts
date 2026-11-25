// 一覧を先頭へ戻すときの計算（lib/glideTop.ts）。部品を持たないので、ユニットテストで直接読む

/** 画面の何倍より遠ければ、近くまで一気に移るか */
export const GLIDE_FAR = 2.5;
/** 一気に移る先（先頭から画面の何倍の位置か）。ここから先頭まではすべらせる */
export const GLIDE_FROM = 1.1;

/** いまの位置と画面の高さから、一気に移る先（null ならそのまますべらせる）。部品を持たないのでテストで直接読む */
export function glideJumpTarget(offset: number, viewport: number): number | null {
  if (!(viewport > 0) || !(offset > viewport * GLIDE_FAR)) return null;
  return Math.round(viewport * GLIDE_FROM);
}
