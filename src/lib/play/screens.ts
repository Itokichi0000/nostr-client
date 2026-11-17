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
  { path: "/radio", label: "ラジオモード", short: "ラジオ", shortEn: "Radio", tag: "読み上げで聴く", icon: "megaphone", desc: "タイムラインの投稿を、読み上げで順に聴く", play: "radioMode" }, // i18n-ignore
];
