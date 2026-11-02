// 1 回きりの小さな演出（Flair.tsx・Flair.web.tsx）の種類と長さ。iPhone・Android と Web で同じ長さにする

/** その場で動く：ぽんと弾む・ぷるぷる揺れる・くるっと回る・ぷにっと弾む（ボタンのような大きなもの） */
export type KickKind = "bump" | "wiggle" | "spin" | "nudge";
/** 出して消える：大きなハート・浮かぶ札（+21 sats）・光の輪 */
export type FxKind = "heart" | "float" | "flash";

export const KICK_MS: Record<KickKind, number> = { bump: 520, wiggle: 640, spin: 620, nudge: 480 };
export const FX_MS: Record<FxKind, number> = { heart: 900, float: 1100, flash: 620 };
