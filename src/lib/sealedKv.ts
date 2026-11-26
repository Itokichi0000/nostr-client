// 暗号化して置く、すぐ読める（同期の）置き場。NDK のセッションの置き場（getItem・setItem）は同期なので、
// 起動のときに暗号化した記録をまとめて開いてメモリーに持ち（load）、書くときはメモリーを先に変えて、裏で暗号化して置く。
// 前の版が平文で置いた記録は、開いたときに暗号化して置き直す。暗号化できない（鍵が用意できない）ときは平文では書かない
import type { Sealer } from "./atRest";

/** 下の置き場（localStorage）。keys は、いま置いてある名前の一覧 */
export type KvBacking = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  keys(): string[];
};

export type SealedKv = {
  /** 置いてある記録を開いてメモリーに読む（起動のときに 1 回待つ）。何度呼んでも同じ Promise */
  load(): Promise<void>;
  /** load が終わったか */
  readonly loaded: boolean;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  deleteItem(key: string): void;
  /** ほかのタブが書き換えたとき（storage イベント）に読み直す。key が null なら全部 */
  reload(key: string | null): Promise<void>;
  /** 裏の書き込みが終わるのを待つ（テスト用） */
  flush(): Promise<void>;
};

export function createSealedKv(
  sealer: Sealer,
  backing: KvBacking,
  owns: (key: string) => boolean,
  opts: { onWriteError?: (key: string) => void } = {},
): SealedKv {
  const cache = new Map<string, string>();
  /** 書き換えの番号。裏の暗号化が終わるまでに、もっと新しい書き換えがあったら古い方は置かない */
  const version = new Map<string, number>();
  const pending = new Set<Promise<void>>();
  let loadPromise: Promise<void> | null = null;
  let loaded = false;

  const bump = (key: string) => {
    const v = (version.get(key) ?? 0) + 1;
    version.set(key, v);
    return v;
  };
  const safe = (fn: () => void) => {
    try {
      fn();
    } catch {
      // 容量が足りない・使えないときは、このタブの中だけで持つ
    }
  };
  const track = (p: Promise<void>) => {
    pending.add(p);
    void p.finally(() => pending.delete(p));
  };

  /** 暗号化して置く。migrating は前の版の平文を置き直すとき（失敗しても平文を消さない） */
  function write(key: string, value: string, migrating = false) {
    const v = bump(key);
    track(
      sealer.seal(value, key).then(
        (sealed) => {
          if (version.get(key) === v) safe(() => backing.setItem(key, sealed));
        },
        () => {
          if (migrating || version.get(key) !== v) return;
          // 平文では置かない。古い記録も残さない（このタブのメモリーにだけある）
          safe(() => backing.removeItem(key));
          opts.onWriteError?.(key);
        },
      ),
    );
  }

  async function readKey(key: string) {
    const v = version.get(key) ?? 0;
    let raw: string | null = null;
    safe(() => {
      raw = backing.getItem(key);
    });
    const stored = raw as string | null;
    if (stored === null) {
      if ((version.get(key) ?? 0) === v) cache.delete(key);
      return;
    }
    const opened = await sealer.open(stored, key).catch(() => undefined);
    // 開いているあいだに、このタブで書き換えた：そちらが新しい
    if ((version.get(key) ?? 0) !== v) return;
    if (opened === undefined) {
      // 鍵が用意できない（IndexedDB が使えないなど）。暗号化した記録は消さずに次に開いたときにまた試す
      cache.delete(key);
      return;
    }
    if (opened === null) {
      // 鍵が違う・壊れている：もう開けないので捨てる
      cache.delete(key);
      safe(() => backing.removeItem(key));
      return;
    }
    cache.set(key, opened.value);
    if (opened.legacy) write(key, opened.value, true);
  }

  function ownedKeys(): string[] {
    let all: string[] = [];
    safe(() => {
      all = backing.keys();
    });
    return all.filter(owns);
  }

  return {
    load() {
      loadPromise ??= Promise.all(ownedKeys().map(readKey)).then(() => {
        loaded = true;
      });
      return loadPromise;
    },
    get loaded() {
      return loaded;
    },
    getItem(key) {
      return cache.get(key) ?? null;
    },
    setItem(key, value) {
      cache.set(key, value);
      write(key, value);
    },
    deleteItem(key) {
      bump(key);
      cache.delete(key);
      safe(() => backing.removeItem(key));
    },
    async reload(key) {
      if (key === null) {
        const keys = new Set([...ownedKeys(), ...cache.keys()]);
        await Promise.all([...keys].map(readKey));
      } else if (owns(key)) {
        await readKey(key);
      }
    },
    async flush() {
      while (pending.size > 0) await Promise.all([...pending]);
    },
  };
}

/** localStorage を下の置き場にする */
export function localStorageBacking(): KvBacking {
  const ls = () => globalThis.localStorage as Storage | undefined;
  return {
    getItem: (k) => ls()?.getItem(k) ?? null,
    setItem: (k, v) => ls()?.setItem(k, v),
    removeItem: (k) => ls()?.removeItem(k),
    keys: () => {
      const s = ls();
      if (!s) return [];
      const out: string[] = [];
      for (let i = 0; i < s.length; i++) {
        const k = s.key(i);
        if (k !== null) out.push(k);
      }
      return out;
    },
  };
}
