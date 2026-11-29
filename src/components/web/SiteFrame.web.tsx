// Web 版：サイトを iframe で開く。サイトはゲートウェイの別のドメインなので、こちらのログイン・保存したものには触れない。
// 開けるドメインは vercel.json の CSP（frame-src）で、ゲートウェイだけに絞っている。
// サイトが開くポップアップにも同じ制限（sandbox）を残す（allow-popups-to-escape-sandbox は付けない）。
// 開くのは、押してから（app/site/[id].tsx）
import { createElement } from "react";

export const canEmbedSite = true;

export function SiteFrame({ url, title }: { url: string; title: string }) {
  return createElement("iframe", {
    src: url,
    title,
    sandbox: "allow-scripts allow-same-origin allow-forms allow-popups",
    referrerPolicy: "no-referrer",
    style: { border: 0, width: "100%", height: "100%", flex: 1, background: "#fff" },
  });
}
