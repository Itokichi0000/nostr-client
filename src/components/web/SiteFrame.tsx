// サイトをアプリの中に開く枠。iPhone 版は WebView を入れていない（ネイティブの部品を足さない）ので、ブラウザで開く
export const canEmbedSite = false;

export function SiteFrame(_: { url: string; title: string }) {
  return null;
}
