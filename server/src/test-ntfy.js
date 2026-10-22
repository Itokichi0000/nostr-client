// ntfy に試しの通知を 1 件送る。npm run test-ntfy（.env を読む）
// iPhone の ntfy アプリで購読したあと、届くかどうかを確かめるのに使う
import { createNtfySender, ntfyTopic } from "./ntfy.js";

const topic = ntfyTopic(process.env.NTFY_TOPIC, process.env.DATA_DIR ?? "./data");
const server = process.env.NTFY_SERVER || "https://ntfy.sh";
const deliver = createNtfySender({
  server,
  topic,
  token: process.env.NTFY_TOKEN || undefined,
  scheme: process.env.APP_SCHEME ?? "satsosnostr",
});
await deliver({ type: "reaction", title: "Noroshi の通知テスト", body: "これが届けば準備完了です", url: "/alerts" });
// トピック名は知っている人が通知を読めるので、ログには先頭だけ出す
console.log(`${server.replace(/\/+$/, "")}/${topic.slice(0, 8)}… に送りました。iPhone の ntfy アプリに届いたか見てください`);
