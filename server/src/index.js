// 通知サーバーの起動。npm start（.env を読む）
import { createApi } from "./http.js";
import { createExpoSender } from "./push.js";
import { Store } from "./store.js";
import { Watcher } from "./watcher.js";

const PORT = Number(process.env.PORT ?? 8787);
const store = new Store(process.env.DATA_DIR ?? "./data");
const defaultRelays = (process.env.DEFAULT_RELAYS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const send = createExpoSender({
  accessToken: process.env.EXPO_ACCESS_TOKEN || undefined,
  onInvalidToken: (token) => {
    console.log("[push] 使われなくなった端末を削除しました");
    store.remove(token);
    scheduleRefresh();
  },
});
const watcher = new Watcher({ store, send, defaultRelays });

// 登録が続けて変わっても、購読し直すのは少し待ってから 1 回にする
let timer = null;
function scheduleRefresh() {
  clearTimeout(timer);
  timer = setTimeout(() => watcher.refresh().catch((e) => console.error("[watch]", e)), 1000);
}

const api = createApi({ store, apiKey: process.env.API_KEY || undefined, onChange: scheduleRefresh });
api.listen(PORT, () => {
  console.log(`[notify] http://localhost:${PORT} で待ち受け中（登録 ${store.registrations.size} 台）`);
  if (!process.env.API_KEY) console.log("[notify] API_KEY が空です。誰でも登録できる状態です");
  scheduleRefresh();
});

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    watcher.stop();
    api.close(() => process.exit(0));
  });
}
