// marmot-ts の読み込み口（ここ 1 つだけ）。engine.ts が、使う人だけ・使うときに `await import("./lib")` で読む。
// 読み込み口をいくつにも分けると（marmot-ts と marmot-ts/extra を別々に await import するなど）、Web 版の束ね方が、
// 共通の中身（MLS の実装）を「みんなが起動のときに読むファイル」に入れてしまう（885KB 増えていた）。
// marmot-ts の値が要るものは、ここから出す
export * as lib from "@internet-privacy/marmot-ts";
export { KeyValueRumorHistoryBackend } from "@internet-privacy/marmot-ts/extra";
