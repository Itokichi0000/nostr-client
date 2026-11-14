// 時刻ごとの空の色（朝・昼・夕方・夜）。プロフィールの「のろし台」（バナーのない人の空）で使う

/** 時刻ごとの空の色（上から下へ）と、奥・中ほどの丘の色 */
export type Sky = { name: string; stops: string[]; far: string; mid: string; stars: boolean; sun?: string };

// 名前（name）は見分けに使う（PlazaGround の timeOfDay。画面には出さない）
const SKIES: Record<"morning" | "day" | "evening" | "night", Sky> = {
  // i18n-ignore
  morning: { name: "朝", stops: ["#6aaef5", "#a9d6ff", "#ffd9b0"], far: "#7d9fd0", mid: "#5d7fb8", stars: false, sun: "#fff3d1" },
  // i18n-ignore
  day: { name: "昼", stops: ["#3f8ff0", "#86c3ff", "#d6edff"], far: "#78acdc", mid: "#5490c8", stars: false, sun: "#fffbe6" },
  // i18n-ignore
  evening: { name: "夕方", stops: ["#3b1d6e", "#a2477f", "#ff9a5a", "#ffd08a"], far: "#7a3f7f", mid: "#4e2a68", stars: false, sun: "#fff1c9" },
  // i18n-ignore
  night: { name: "夜", stops: ["#0b0820", "#1d1240", "#2f1a5c", "#3b2270"], far: "#2a1b4d", mid: "#20153b", stars: true },
};

export function skyAt(date: Date): Sky {
  const h = date.getHours();
  if (h >= 5 && h < 9) return SKIES.morning;
  if (h >= 9 && h < 16) return SKIES.day;
  if (h >= 16 && h < 19) return SKIES.evening;
  return SKIES.night;
}
