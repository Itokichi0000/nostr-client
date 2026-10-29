// はじめて開いたときの使い方ガイド（components/onboarding/Onboarding.tsx）を見終わったか。
// 前の版から使っている人（利用規約に同意済み）は見終わったものとする（使い方は左上の Noroshi・メニューからいつでも見られる）
import { create } from "zustand";

import { kv } from "./kv";

const KEY = "noroshi.onboarded";

function readDone(): boolean {
  try {
    return kv.getItem(KEY) === "1" || kv.getItem("noroshi.terms") !== null;
  } catch {
    return true;
  }
}

export const useOnboarding = create<{ done: boolean }>(() => ({ done: readDone() }));

export function finishOnboarding() {
  try {
    kv.setItem(KEY, "1");
  } catch {}
  useOnboarding.setState({ done: true });
}
