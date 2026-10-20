// 線のアイコン（24×24、線の太さは Icon が決める）。Lucide / Feather の形を参考に手で描いたもの。
// fill: true のものは塗りつぶして描く
type IconDef = { d: string; fill?: boolean };

const circle = (cx: number, cy: number, r: number) => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${r * 2} 0a${r} ${r} 0 1 0 ${-r * 2} 0`;
const HEART = "M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z";
const ZAP = "M13 2L4 14h8l-1 8 9-12h-8l1-8z";

const ICONS = {
  home: { d: "M3 10l9-7 9 7v10a2 2 0 0 1-2 2h-4v-7H9v7H5a2 2 0 0 1-2-2z" },
  menu: { d: "M3 6h18M3 12h18M3 18h18" },
  reply: { d: "M21 11.5a8.4 8.4 0 0 1-12.6 7.3L3 21l1.9-5.1A8.5 8.5 0 1 1 21 11.5z" },
  repost: { d: "M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3" },
  heart: { d: HEART },
  "heart-filled": { d: HEART, fill: true },
  zap: { d: ZAP },
  "zap-filled": { d: ZAP, fill: true },
  flame: {
    d: "M12 2C17 7 19.5 11 19.5 15A7.5 7.5 0 0 1 4.5 15C4.5 11.5 6.5 9 8 7.5 8.5 10 10 11 11 11 10 7 11 4.5 12 2Z",
    fill: true,
  },
  more: { d: `${circle(5, 12, 1.2)}${circle(12, 12, 1.2)}${circle(19, 12, 1.2)}`, fill: true },
  search: { d: `${circle(11, 11, 7)}M20 20l-3.5-3.5` },
  close: { d: "M18 6L6 18M6 6l12 12" },
  "arrow-up": { d: "M12 19V5M5 12l7-7 7 7" },
  copy: { d: "M11 9h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2zM5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" },
  share: { d: "M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7M16 6l-4-4-4 4M12 2v13" },
  trash: { d: "M3 6h18M8 6V4h8v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6" },
  link: { d: "M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" },
  mail: { d: "M5 4.5h14A2.5 2.5 0 0 1 21.5 7v10a2.5 2.5 0 0 1-2.5 2.5H5A2.5 2.5 0 0 1 2.5 17V7A2.5 2.5 0 0 1 5 4.5zM3 7l9 6 9-6" },
  bell: { d: "M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0" },
  image: { d: `M6 3h12a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3z${circle(8.5, 8.5, 1.5)}M21 15l-5-5L5 21` },
  "image-plus": { d: `M21 12v6a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3h7${circle(8.5, 8.5, 1.5)}M21 15l-5-5L5 21M19 2v6M16 5h6` },
  eye: { d: `M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z${circle(12, 12, 3)}` },
  "eye-off": { d: "M17.9 17.9A10 10 0 0 1 12 20C5 20 1 12 1 12a18 18 0 0 1 5.1-5.9M9.9 4.2A9 9 0 0 1 12 4c7 0 11 8 11 8a18 18 0 0 1-2.2 3.2M14.1 14.1a3 3 0 1 1-4.2-4.2M1 1l22 22" },
  bookmark: { d: "M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" },
  send: { d: "M22 2L11 13M22 2l-7 20-4-9-9-4z" },
  plus: { d: "M12 5v14M5 12h14" },
  check: { d: "M20 6L9 17l-5-5" },
  at: { d: `${circle(12, 12, 4)}M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-3.9 7.9` },
  hash: { d: "M4 9h16M4 15h16M10 3L8 21M16 3l-2 18" },
  external: { d: "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14L21 3" },
  quote: { d: "M3 21c3 0 7-1 7-8V5c0-1.2-.8-2-2-2H4c-1.2 0-2 .8-2 2v6c0 1.2.8 2 2 2h3c0 3-1 4-4 4zM15 21c3 0 7-1 7-8V5c0-1.2-.8-2-2-2h-4c-1.2 0-2 .8-2 2v6c0 1.2.8 2 2 2h3c0 3-1 4-4 4z" },
  "chevron-down": { d: "M6 9l6 6 6-6" },
  "chevron-right": { d: "M9 18l6-6-6-6" },
  "chevron-left": { d: "M15 18l-6-6 6-6" },
  user: { d: `${circle(12, 8, 4)}M4 21a8 8 0 0 1 16 0` },
  users: { d: `${circle(9, 8, 4)}M2 21a7 7 0 0 1 14 0M16 3.1a4 4 0 0 1 0 7.8M22 21a7 7 0 0 0-5-6.7` },
  "user-plus": { d: `${circle(9, 8, 4)}M2 21a7 7 0 0 1 14 0M19 8v6M16 11h6` },
  "user-x": { d: `${circle(9, 8, 4)}M2 21a7 7 0 0 1 14 0M17 8l5 5M22 8l-5 5` },
  lock: { d: "M7 11V7a5 5 0 0 1 10 0v4M6 11h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1z" },
  gear: { d: `${circle(12, 12, 3)}M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1L7 17M17 7l2.1-2.1` },
  smile: { d: `${circle(12, 12, 9.5)}M8 14.5s1.5 2 4 2 4-2 4-2M9 9.5h.01M15 9.5h.01` },
  play: { d: "M7 4l13 8-13 8z", fill: true },
  globe: { d: `${circle(12, 12, 9.5)}M2.5 12h19M12 2.5a14.5 14.5 0 0 1 0 19a14.5 14.5 0 0 1 0-19` },
  edit: { d: "M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" },
  mute: { d: "M11 5L6 9H2v6h4l5 4zM23 9l-6 6M17 9l6 6" },
  key: { d: `${circle(7.5, 15.5, 4.5)}M10.7 12.3L20 3M17 6l3 3M15 8l2 2` },
  flag: { d: "M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1zM4 22v-7" },
  pin: { d: "M12 17v5M9 3h6l-1 7 4 4v2H6v-2l4-4z" },
  list: { d: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" },
  qr: { d: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 14h2M14 18h2v2M18 18h2v2h-2" },
  article: { d: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M16 13H8M16 17H8M10 9H8" },
  trending: { d: "M23 6l-9.5 9.5-5-5L1 18M17 6h6v6" },
  server: { d: "M5 3h14a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM5 13h14a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1zM8 7h.01M8 17h.01" },
  switch: { d: "M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5" },
  sliders: { d: "M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6" },
} satisfies Record<string, IconDef>;

export type IconName = keyof typeof ICONS;
export const ICON_DEFS: Record<IconName, IconDef> = ICONS;
