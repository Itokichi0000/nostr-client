// 通知サーバー（server/）の場所。【要確認：置き場所】決まったら .env に書く
//   EXPO_PUBLIC_NOTIFY_SERVER_URL=https://notify.example.com
//   EXPO_PUBLIC_NOTIFY_API_KEY=（server/.env の API_KEY と同じ値）
// API キーはアプリに埋め込まれるので秘密にはならない。知らない人からの登録を減らすための簡単な合言葉。
export const NOTIFY_SERVER_URL = (process.env.EXPO_PUBLIC_NOTIFY_SERVER_URL ?? "").replace(/\/$/, "");
export const NOTIFY_API_KEY = process.env.EXPO_PUBLIC_NOTIFY_API_KEY ?? "";
