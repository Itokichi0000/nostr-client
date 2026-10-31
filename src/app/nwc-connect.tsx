// ウォレットのアプリから戻ってきたとき（satsosnostr://nwc-connect?state=<合言葉>&value=…。nostr/nwcPairing.ts）。
// 合言葉が合えばすぐつなぎ、合わない・ない返事は、つなぐ前に聞く（components/zap/NwcConnectScreen.tsx）
export { NwcConnectScreen as default } from "@/components/zap/NwcConnectScreen";
