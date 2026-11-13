// Marmot の置き場の形（marmot-ts の GenericKeyValueStore と同じ）
export type KeyValueStore<T> = {
  getItem(key: string): Promise<T | null>;
  setItem(key: string, value: T): Promise<T>;
  removeItem(key: string): Promise<void>;
  clear(): Promise<void>;
  keys(): Promise<string[]>;
};

export type MarmotStores = {
  /** 名前ごとの置き場（グループの状態・鍵パッケージ・グループごとの履歴など） */
  store<T>(name: string): KeyValueStore<T>;
};
