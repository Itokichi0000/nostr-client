// 秘密の値（NWC 接続文字列など）は iOS Keychain（expo-secure-store）にだけ置く。ログにも出さない
import * as SecureStore from "expo-secure-store";

const OPTS = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

export const secrets = {
  get: (key: string) => SecureStore.getItemAsync(key, OPTS),
  set: (key: string, value: string) => SecureStore.setItemAsync(key, value, OPTS),
  remove: (key: string) => SecureStore.deleteItemAsync(key, OPTS),
};
