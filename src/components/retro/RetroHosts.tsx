// Mac 版のレトロ表示で、画面の上に重ねるもの（スタンプ帳・送ったスタンプの演出・ストーリーの窓）と、ストーリーを集める購読
import { useFollows } from "@nostr-dev-kit/react";
import { useEffect } from "react";

import { useAccount } from "@/nostr/account";
import { startStories, stopStories } from "@/nostr/stories";
import { StampBookHost, StampBurstLayer } from "./StampBook";
import { StoryViewerHost } from "./StoryViewer";

function StoryService() {
  const me = useAccount((s) => s.pubkey);
  const follows = useFollows();
  // フォロー一覧は少しずつ届くので、数が変わったら顔ぶれを見直す（同じなら startStories は何もしない）
  const list = [...follows].sort();
  const key = list.join(",");
  useEffect(() => {
    if (!me) return;
    startStories(me, key ? key.split(",") : []);
  }, [me, key]);
  useEffect(() => () => stopStories(), []);
  return null;
}

export function RetroHosts() {
  return (
    <>
      <StoryService />
      <StampBurstLayer />
      <StoryViewerHost />
      <StampBookHost />
    </>
  );
}
