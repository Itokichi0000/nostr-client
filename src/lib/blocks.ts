// 新しいブロックの流れ星。ホームが見えていて、アプリが前にあり、設定（遊び機能の「新しいブロックで流れ星」）がオンのあいだだけ、
// ブロック高を見張る（lib/chain.ts）。高さが上がったら流れ星を順番待ちに入れる。最初に読んだ高さでは流さない
import { useChainWatch, onNewBlock } from "./chain";
import { isPlayOn, usePlay } from "./play/flags";
import { enqueueSkyShow } from "./skyShows";

onNewBlock((height) => {
  if (isPlayOn("blockMeteors")) enqueueSkyShow({ id: `block:${height}`, kind: "meteor", height });
});

/** 画面が見えていて、アプリが前にあり、設定がオンのあいだだけ見張る */
export function useBlockWatcher() {
  useChainWatch("tip", usePlay("blockMeteors"));
}
