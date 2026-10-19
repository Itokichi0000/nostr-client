// Web 版（画面確認用）はメモリにだけ置き、保存しない
const mem = new Map<string, string>();

export const secrets = {
  get: async (key: string) => mem.get(key) ?? null,
  set: async (key: string, value: string) => {
    mem.set(key, value);
  },
  remove: async (key: string) => {
    mem.delete(key);
  },
};
