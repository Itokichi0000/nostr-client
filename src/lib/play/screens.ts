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
  { path: "/daily-fire", label: "今日の焚き火", short: "焚き火", shortEn: "Daily fire", tag: "1 日のふり返り", icon: "flame", desc: "その日の投稿・反応・Zap を 1 枚のカードで", play: "dailyFire" }, // i18n-ignore
  { path: "/burner", label: "使い捨て投稿", short: "使い捨て", shortEn: "Burner", tag: "名前を出さずに", icon: "eye-off", desc: "その場で作って捨てる鍵で、名前のない投稿を上げる", play: "burner" }, // i18n-ignore
  { path: "/achievements", label: "実績バッジ", short: "実績", shortEn: "Badges", tag: "解いた実績", icon: "award", desc: "この端末の記録から解いた実績と、まだの実績", play: "achievements" }, // i18n-ignore
  { path: "/emoji-dex", label: "絵文字図鑑", short: "絵文字図鑑", shortEn: "Emoji dex", tag: "集めた絵文字", icon: "smile", desc: "見かけたカスタム絵文字のコレクション", play: "emojiDex" }, // i18n-ignore
  { path: "/year-review", label: "年間まとめ", short: "年間まとめ", shortEn: "Year", tag: "1 年をふり返る", icon: "calendar", desc: "1 年の投稿をまとめた 1 枚のカード", play: "yearReview" }, // i18n-ignore
  { path: "/daily-topic", label: "今日のお題", short: "お題", shortEn: "Topic", tag: "今日のお題", icon: "pencil", desc: "日付で決まる、今日のお題で書く", play: "dailyTopic" }, // i18n-ignore
  { path: "/follow-omikuji", label: "フォローおみくじ", short: "おみくじ", shortEn: "Omikuji", tag: "今日のご縁", icon: "compass", desc: "1 日 1 人、つながりの先の人に出会う", play: "followOmikuji" }, // i18n-ignore
  { path: "/shout", label: "穴に叫ぶ", short: "穴に叫ぶ", shortEn: "Shout", tag: "送らない・残さない", icon: "megaphone", desc: "書いた文が穴に吸い込まれて消える", play: "shoutHole" }, // i18n-ignore
  { path: "/halving", label: "半減期カウントダウン", short: "半減期", shortEn: "Halving", tag: "あと何ブロック", icon: "hourglass", desc: "次の半減期までの残りのブロック数と、目安の日数", play: "halving" }, // i18n-ignore
  { path: "/radio", label: "ラジオモード", short: "ラジオ", shortEn: "Radio", tag: "読み上げで聴く", icon: "megaphone", desc: "タイムラインの投稿を、読み上げで順に聴く", play: "radioMode" }, // i18n-ignore
  { path: "/campfire", label: "焚き火部屋", short: "焚き火部屋", shortEn: "Campfire", tag: "いまいる人と", icon: "flame", desc: "同じ部屋に入った人の顔を、焚き火のまわりに並べる", play: "campfireRoom" }, // i18n-ignore
  { path: "/bigbang", label: "一斉投稿", short: "一斉投稿", shortEn: "Big bang", tag: "1 日 1 回みんなで", icon: "megaphone", desc: "日付から決まる時刻に、みんなで一斉に投稿する", play: "bigBang" }, // i18n-ignore
  { path: "/checkin", label: "会場チェックイン", short: "チェックイン", shortEn: "Check-in", tag: "会場の QR", icon: "qr", desc: "会場の QR を出し、チェックインした人にバッジを贈る", play: "checkin" }, // i18n-ignore
];
