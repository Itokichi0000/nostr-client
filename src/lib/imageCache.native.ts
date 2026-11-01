// iPhone・Android：画像のメモリのキャッシュに上限を付ける（expo-image の既定は上限なし）。
// 写真を元の大きさで展開したものがたまると、iOS がメモリの使いすぎでアプリを落とす
import { Image } from "expo-image";

try {
  Image.configureCache({ maxMemoryCost: 96 * 1024 * 1024, maxMemoryCount: 300 });
} catch {
  // 古いビルドで使えなくても落とさない
}
