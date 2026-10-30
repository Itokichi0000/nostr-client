// node --experimental-strip-types で src の .ts を直接読むための小さな手助け。
// src は拡張子なし（"./urlParts"）で import するので、見つからなければ .ts を足して探す
import { register } from "node:module";

register(
  "data:text/javascript," +
    encodeURIComponent(`
export async function resolve(specifier, context, next) {
  try {
    return await next(specifier, context);
  } catch (e) {
    if (e?.code !== "ERR_MODULE_NOT_FOUND" || !/^\\.{1,2}\\//.test(specifier) || /\\.[cm]?[jt]s$/.test(specifier)) throw e;
    return next(specifier + ".ts", context);
  }
}`),
);
