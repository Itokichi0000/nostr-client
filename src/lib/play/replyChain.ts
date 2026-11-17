// 返信のつながりを 1 本の列にする（遊び機能 relayNovel・drawShiritori）。画面の部品・@/ の値を import しない（tests/unit/live8.test.ts）。
//
// 根から、いちばん長く続く 1 本（同じ長さなら早く書かれたほう）を本筋にし、本筋から分かれた返信を「ほかの続き」にする。
// through を渡すと、根からその返信までは必ず通り、その先はいちばん長く続く 1 本をたどる（分かれた続きから読み直すとき）
export type ChainNode = { id: string; parent: string | null; at: number };

/** 本筋（根から順の id）と、ほかの続き（本筋の何番目から分かれたか） */
export type ReplyChain = { main: string[]; branches: { from: number; parent: string; id: string }[] };

/** 列にする返信の上限（他人の返信がたくさん付いても重くしない） */
export const MAX_CHAIN_NODES = 600;

export function readChain(rootId: string, nodes: ChainNode[], through?: string): ReplyChain {
  const known = new Map<string, ChainNode>();
  for (const n of nodes.slice(0, MAX_CHAIN_NODES)) if (n.id !== rootId && !known.has(n.id)) known.set(n.id, n);
  const kids = new Map<string, ChainNode[]>();
  for (const n of known.values()) {
    // 親がわからない返信は根に付ける（スレッドの画面と同じ）
    const p = n.parent && (n.parent === rootId || known.has(n.parent)) ? n.parent : rootId;
    const list = kids.get(p) ?? [];
    list.push(n);
    kids.set(p, list);
  }
  for (const list of kids.values()) list.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));

  // 根からたどれるものだけ、深いほうから「下に続く長さ」を数える（くり返しでなく、並びで数える。輪になっていても止まる）
  const order: string[] = [];
  const seen = new Set<string>([rootId]);
  const stack = [rootId];
  while (stack.length > 0) {
    const id = stack.pop()!;
    order.push(id);
    for (const k of kids.get(id) ?? []) {
      if (seen.has(k.id)) continue;
      seen.add(k.id);
      stack.push(k.id);
    }
  }
  const height = new Map<string, number>();
  for (let i = order.length - 1; i >= 0; i--) {
    const id = order[i];
    let h = 0;
    for (const k of kids.get(id) ?? []) h = Math.max(h, (height.get(k.id) ?? 0) + 1);
    height.set(id, h);
  }

  // 必ず通る道（根から through まで。through が根からたどれないときは使わない）
  const forced: string[] = [];
  if (through && through !== rootId && height.has(through)) {
    for (let id: string | undefined = through, guard = 0; id && id !== rootId && guard <= MAX_CHAIN_NODES; guard++) {
      forced.unshift(id);
      const p: string | null | undefined = known.get(id)?.parent;
      id = p && (p === rootId || known.has(p)) ? p : rootId;
    }
  }

  const main = [rootId];
  const branches: ReplyChain["branches"] = [];
  let cur = rootId;
  for (let guard = 0; guard < MAX_CHAIN_NODES + 1; guard++) {
    const list = (kids.get(cur) ?? []).filter((k) => height.has(k.id));
    if (list.length === 0) break;
    const want = forced[main.length - 1];
    let best = list.find((k) => k.id === want) ?? list[0];
    if (!want || best.id !== want) for (const k of list) if ((height.get(k.id) ?? 0) > (height.get(best.id) ?? 0)) best = k;
    for (const k of list) if (k !== best) branches.push({ from: main.length - 1, parent: cur, id: k.id });
    main.push(best.id);
    cur = best.id;
  }
  return { main, branches };
}
