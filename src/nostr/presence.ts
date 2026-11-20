// オンラインの見張り：設定「オンラインを出す」がオンのあいだ、アプリが前にあれば ONLINE_REFRESH_MS ごとに
// NIP-38 の noroshi-online を出し直す（10 分で消える）。裏に回ったら下ろす。
// - 出すのは署名の確認が出ないとき（秘密鍵がアプリの中にあり、取り出してある）だけ。署名アプリ・ブラウザ拡張で
//   5 分ごとに確認を出さない（足あとと同じ signsWithoutAsking）
// - 1 分ごとに「出す時刻か」を見る（Face ID の鍵が開いたら、1 分以内に出しはじめる）
import { useEffect } from "react";
import { AppState } from "react-native";

import { usePrefs } from "@/lib/prefs";
import { signsWithoutAsking } from "./footprints";
import { ONLINE_REFRESH_MS } from "./presenceMath";
import { setOnline } from "./status";

const TICK_MS = 60_000;

/** Services から。me：いまのアカウント */
export function useOnlineHeartbeat(me: string | undefined) {
  const on = usePrefs((s) => s.showOnline);
  useEffect(() => {
    if (!me || !on) return;
    let last = 0;
    let busy = false;
    let front = AppState.currentState !== "background";
    const send = (online: boolean) => {
      if (busy || !signsWithoutAsking()) return;
      busy = true;
      setOnline(me, online)
        .then(() => {
          last = online ? Date.now() : 0;
        })
        .catch(() => {})
        .finally(() => {
          busy = false;
        });
    };
    const tick = () => {
      if (front && Date.now() - last >= ONLINE_REFRESH_MS) send(true);
    };
    tick();
    const id = setInterval(tick, TICK_MS);
    const appSub = AppState.addEventListener("change", (state) => {
      // inactive（Face ID の確認・通知センター）では下ろさない。background だけ
      if (state === "background") {
        if (front && last) send(false);
        front = false;
      } else if (state === "active") {
        front = true;
        tick();
      }
    });
    return () => {
      clearInterval(id);
      appSub.remove();
      // 設定をオフにした・アカウントを替えたときは下ろす（出していたときだけ）
      if (last && signsWithoutAsking()) void setOnline(me, false).catch(() => {});
    };
  }, [me, on]);
}
