// 遊び機能の「細かい設定」の登録。設定 →「遊び機能」で、その機能がオンのあいだ、スイッチの下に出す部品。
// （時間帯を選ぶ・音を選ぶ・壁紙を選ぶ、など。値は lib/play/opts.ts の usePlayOpt・setPlayOpt で読み書きする）
//
// 足すとき：このフォルダに 1 機能 1 ファイルを作り、registerPlayDetail("機能の id", 部品) を呼ぶ。index.ts に import を 1 行足す。
// 部品は components/settings/parts.tsx の ChoiceRow・SwitchRow・Row・Block で組む（1 つの設定は 1 行。CLAUDE.md 10-82 章）
import { createElement, type ComponentType, type ReactElement } from "react";

const DETAILS = new Map<string, ComponentType>();

export function registerPlayDetail(id: string, Detail: ComponentType) {
  if (!DETAILS.has(id)) DETAILS.set(id, Detail);
}

export const hasPlayDetail = (id: string): boolean => DETAILS.has(id);

/** その機能の細かい設定（登録がなければ何も出さない） */
export function PlayDetailSlot({ id }: { id: string }): ReactElement | null {
  const Detail = DETAILS.get(id);
  return Detail ? createElement(Detail) : null;
}
