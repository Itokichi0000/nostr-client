// Marmot のグループごとの関所：「送る・グループを変える」と「届いたものを処理する」を、同じグループで重ねない。
//
// marmot-ts（0.9.0）は、ほかの人の commit（鍵の更新・人の出入り）を処理している最中に、こちらがひとことを送りはじめると、
// 送ったあとにグループの状態が 1 つ前のエポックへ戻ってしまい、そのあとに届くひとことを読めなくなることがある
// （2026-11-13、自動の確認で 15 回に 1 回ほど起きて見つけた。ライブラリどうしでも、届いた 10〜30 ミリ秒あとに送ると再現する）。
// アプリの側で順番に並べれば起きないので、リレーの窓口（network.ts）と送る側（engine.ts）のあいだにこれを置く：
//   ・届いたグループのイベントは、ライブラリが処理し終える（結果が出る）までを「処理中」として覚える
//   ・送る・変えるときは、そのグループの「処理中」がなくなるのを待ってから始める（同じグループの送る・変えるは 1 つずつ）
//   ・送る・変えるあいだに届いたものは、終わるまで待たせてから渡す
// グループは、リレーの上の番号（kind 445 の h タグ）で見分ける。
// このファイルは Node のスクリプトからも読むので、"@/…" の import を使わない

export type GateOptions = {
  /** 渡したイベントの結果を待つ上限（結果の出ないイベント＝重なって捨てられたものなどで、送るのを止め続けない） */
  ingestTimeoutMs?: number;
  /** 送る・変えるあいだ、届いたものを待たせる上限（署名アプリの返事を待って長引いても、届いたものを止め続けない） */
  holdTimeoutMs?: number;
};

type Room = {
  /** ライブラリに渡して、まだ結果が出ていないイベント（id → 忘れるためのタイマー） */
  inflight: Map<string, ReturnType<typeof setTimeout>>;
  /** 「処理中」がなくなるのを待っている人 */
  idleWaiters: (() => void)[];
  /** 送る・変える仕事の列の最後 */
  tail: Promise<unknown>;
  /** 送る・変える仕事が動いている */
  active: boolean;
  /** 動いているあいだ、届いたものを待たせている（長引いたら、待たせるのをやめる） */
  holding: boolean;
  /** 送る・変えるあいだに届いて、待たせているもの */
  held: (() => void)[];
};

export type Gate = ReturnType<typeof createGate>;

export function createGate({ ingestTimeoutMs = 2500, holdTimeoutMs = 20_000 }: GateOptions = {}) {
  const rooms = new Map<string, Room>();
  /** イベントの id → グループ（結果が出たときに探す） */
  const roomOf = new Map<string, string>();

  const room = (h: string): Room => {
    let r = rooms.get(h);
    if (!r) {
      r = { inflight: new Map(), idleWaiters: [], tail: Promise.resolve(), active: false, holding: false, held: [] };
      rooms.set(h, r);
    }
    return r;
  };

  const settle = (h: string, id: string) => {
    const r = rooms.get(h);
    const timer = r?.inflight.get(id);
    if (!r || timer === undefined) return;
    clearTimeout(timer);
    r.inflight.delete(id);
    roomOf.delete(id);
    if (r.inflight.size === 0) for (const wake of r.idleWaiters.splice(0)) wake();
  };

  /** ライブラリに渡したことを覚える */
  const track = (h: string, id: string, waitMs = ingestTimeoutMs) => {
    const r = room(h);
    if (r.inflight.has(id)) return;
    roomOf.set(id, h);
    r.inflight.set(
      id,
      setTimeout(() => settle(h, id), waitMs),
    );
  };

  /** 「処理中」がなくなるまで待つ（待っているあいだに次が届いたら、それも待つ） */
  const idle = async (r: Room): Promise<void> => {
    while (r.inflight.size > 0) await new Promise<void>((resolve) => r.idleWaiters.push(resolve));
  };

  const flush = (r: Room) => {
    for (const deliver of r.held.splice(0)) deliver();
  };

  return {
    /**
     * 届いたグループのイベントを、ライブラリに渡す。送る・変える仕事が動いているあいだは、終わるまで待たせる。
     * deliver はライブラリに渡す関数（observer.next など）
     */
    incoming(h: string, id: string, deliver: () => void) {
      const r = room(h);
      const pass = () => {
        track(h, id);
        deliver();
      };
      if (r.holding) r.held.push(pass);
      else pass();
    },

    /** まとめて読んだ分（たまっていた分の読み込み）を、これからライブラリが処理することを覚える */
    batch(h: string, ids: string[]) {
      // たくさんあるときは、順に処理するぶん長く待つ（上限 30 秒）
      const waitMs = Math.min(30_000, ingestTimeoutMs + ids.length * 40);
      for (const id of ids) track(h, id, waitMs);
    },

    /** そのグループの送る・変える仕事が終わるのを待つ（たまっていた分を、仕事の途中でライブラリに渡さないように） */
    async quiet(h: string): Promise<void> {
      const r = rooms.get(h);
      if (r?.active) await r.tail.catch(() => undefined);
    },

    /** ライブラリが、そのイベントの処理を終えた（結果が出た） */
    settled(id: string) {
      const h = roomOf.get(id);
      if (h !== undefined) settle(h, id);
    },

    /** 送る・変える仕事を、そのグループの「処理中」がなくなってから、1 つずつ行う */
    outbound<T>(h: string, fn: () => Promise<T>): Promise<T> {
      const r = room(h);
      const run = async () => {
        await idle(r);
        // ここから下は、待たずに続けて印を付ける（あいだに届いたものを通さない）
        r.active = true;
        r.holding = true;
        // 長引いたら、届いたものを待たせるのをやめる
        const release = setTimeout(() => {
          r.holding = false;
          flush(r);
        }, holdTimeoutMs);
        try {
          return await fn();
        } finally {
          clearTimeout(release);
          r.active = false;
          r.holding = false;
          flush(r);
        }
      };
      const next = r.tail.then(run, run);
      r.tail = next.catch(() => undefined);
      return next;
    },

    /** 片づける（止めるとき） */
    clear() {
      for (const r of rooms.values()) {
        for (const timer of r.inflight.values()) clearTimeout(timer);
        r.inflight.clear();
        r.holding = false;
        for (const wake of r.idleWaiters.splice(0)) wake();
        flush(r);
      }
      rooms.clear();
      roomOf.clear();
    },
  };
}
