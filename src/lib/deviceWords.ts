// 画面に出す端末まわりの呼び方。iPhone と Android で言葉を分ける（Web 版・Mac 版はそれぞれの画面で別に書いている）。
// Android の秘密鍵・接続文字列は、expo-secure-store が Android Keystore で暗号化して保存し、指紋・顔の認証で取り出す
import { Platform } from "react-native";

export const isAndroid = Platform.OS === "android";

/** 署名のときの本人確認の呼び方（短いラベル用）。出すところで t(bioName) する（英語の辞書に訳あり） */
export const bioName = isAndroid ? "指紋・顔の認証" : "Face ID"; // i18n-ignore

/** リモート署名（NIP-46）の署名アプリの例。iPhone は Clave、Android は Amber */
export const signerAppName = isAndroid ? "Amber" : "Clave";
