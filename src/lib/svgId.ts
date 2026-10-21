// SVG のグラデーションの id。Web では id がページ全体で共通なので、同じ id の SVG が 2 つあると
// 先にある方（裏に隠れた画面のものでも）を使ってしまい、隠れていると色が出ない。部品ごとに別の id にする
import { useId } from "react";

export function useSvgId(prefix: string): string {
  return `${prefix}-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
}
