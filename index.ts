// Tor の関所（漏れ止め）を、ほかのどの部品よりも先に付ける（fetch・WebSocket を覚える前に包む。src/nostr/tor/guard.ts）
import "@/nostr/tor/install";
// NDK の暗号処理・文字コード処理に必要なポリフィルを、ルーターより先に読み込む
import "react-native-get-random-values";
import "@bacons/text-decoder/install";
// iPhone・Android で Pressable の関数の style が消えるのを、画面を描く前に直す（NativeWind の不具合）
import "@/lib/pressableStyleFix";
// iPhone・Android の Release で、描画の外の例外でアプリごと落ちないようにする（記録だけして続ける）
import "@/lib/crashGuard";
// 画像のメモリのキャッシュに上限を付ける（iPhone・Android）
import "@/lib/imageCache";
import "expo-router/entry";
