import { router } from "expo-router";

/** 前の画面に戻る。戻れないとき（通知から直接開いたなど）はホームへ */
export function goBack() {
  if (router.canGoBack()) router.back();
  else router.replace("/");
}
