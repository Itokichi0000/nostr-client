// 遊び機能の画面の入り口の一覧。メニュー（components/menu/menuItems.ts）の「遊び場」のまとまりは、ここから作る。
// その機能がオンのときだけメニューに出る（オフの人のメニューは増えない）。
//
// 足すとき：下の PLAY_SCREENS に 1 行足す（play は lib/play/features.ts の id）。名前・ひとこと・説明は日本語のまま書き、
// 英語の訳は自分の辞書（src/i18n/en/play*.ts）に足す。画面の側でも、オフのときは中身を読み込まずに「オフになっています」を出す
// （リンクで開かれることがある。src/app/shorts.tsx を見本に）。
//
// このファイルは画面の部品を import しない（型だけ）
import type { MenuItem } from "@/components/menu/menuItems";

type PlayScreen = Omit<MenuItem, "play" | "color"> & { play: string; color?: string };

export const PLAY_SCREENS: PlayScreen[] = [
  // ↓ ここに足す（1 行に 1 つ）
  { path: "/burner", label: "使い捨て投稿", short: "使い捨て", shortEn: "Burner", tag: "名前を出さずに", icon: "eye-off", desc: "その場で作って捨てる鍵で、名前のない投稿を上げる", play: "burner" }, // i18n-ignore
  { path: "/halving", label: "半減期カウントダウン", short: "半減期", shortEn: "Halving", tag: "あと何ブロック", icon: "hourglass", desc: "次の半減期までの残りのブロック数と、目安の日数", play: "halving" }, // i18n-ignore
  { path: "/campfire", label: "焚き火部屋", short: "焚き火部屋", shortEn: "Campfire", tag: "いまいる人と", icon: "flame", desc: "同じ部屋に入った人の顔を、焚き火のまわりに並べる", play: "campfireRoom" }, // i18n-ignore
  { path: "/bigbang", label: "一斉投稿", short: "一斉投稿", shortEn: "Big bang", tag: "1 日 1 回みんなで", icon: "megaphone", desc: "日付から決まる時刻に、みんなで一斉に投稿する", play: "bigBang" }, // i18n-ignore
  { path: "/checkin", label: "会場チェックイン", short: "チェックイン", shortEn: "Check-in", tag: "会場の QR", icon: "qr", desc: "会場の QR を出し、チェックインした人にバッジを贈る", play: "checkin" }, // i18n-ignore
];
