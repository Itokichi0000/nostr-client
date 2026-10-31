// プロフィールの形（名刺・ひろびろ・ポスター・すっきり）。
// 本人がプロフィール（kind 0）に Noroshi だけの項目 noroshi_layout として書き、見る人の Noroshi はそれに合わせる。
// 見る人は設定で「いつもこの形で見る」にも変えられる（prefs.profileLayout）。ほかのアプリは知らない項目を無視する

export const PROFILE_LAYOUT_KEY = "noroshi_layout";

export type ProfileLayoutId = "card" | "wide" | "poster" | "simple";

export const PROFILE_LAYOUTS: { id: ProfileLayoutId; name: string; desc: string }[] = [
  { id: "card", name: "名刺", desc: "バナーの上に、名刺を浮かべる" },
  { id: "wide", name: "ひろびろ", desc: "バナーを幅いっぱいに。アイコンは左に重ねる" },
  { id: "poster", name: "ポスター", desc: "バナーを大きな写真にして、名前を重ねる" },
  { id: "simple", name: "すっきり", desc: "角の丸いバナーの下に、アイコンと数を横に並べる" },
];

export const DEFAULT_PROFILE_LAYOUT: ProfileLayoutId = "card";

export const isProfileLayout = (v: unknown): v is ProfileLayoutId => typeof v === "string" && PROFILE_LAYOUTS.some((l) => l.id === v);

/** 見る人の設定：本人の選んだ形に合わせる（owner）か、いつも決まった形で見るか */
export type ProfileLayoutPref = "owner" | ProfileLayoutId;
export const isProfileLayoutPref = (v: unknown): v is ProfileLayoutPref => v === "owner" || isProfileLayout(v);

/** プロフィールの中身から、本人の選んだ形を読む（なければ null） */
export function profileLayoutOf(profile: unknown): ProfileLayoutId | null {
  if (!profile || typeof profile !== "object") return null;
  const v = (profile as Record<string, unknown>)[PROFILE_LAYOUT_KEY];
  return isProfileLayout(v) ? v : null;
}

/** 実際に使う形 */
export function resolveProfileLayout(pref: ProfileLayoutPref, owner: ProfileLayoutId | null): ProfileLayoutId {
  if (pref !== "owner") return pref;
  return owner ?? DEFAULT_PROFILE_LAYOUT;
}
