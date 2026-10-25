// decode-uri-component（expo-router が URL の ? の後ろを読むのに使う query-string の部品）の代わり。
// もとの 0.2.2 は、壊れた %XX が長く続く URL を読むと時間が指数的に増えて画面が固まる（GHSA-vcc3-ghjq-m6fr）。
// 直った版は ESM だけで query-string 7 から require できないので、同じ働きをするものを置く（metro.config.js で差し替え）。
// 壊れていない URL は decodeURIComponent そのまま。壊れた %XX は 1 バイトずつ読み、読めないところは � にする（長さに比例する時間で終わる）
"use strict";

const RUN = /(%[a-f0-9]{2})+/gi;

function decodeRun(run) {
  try {
    return decodeURIComponent(run);
  } catch {
    // %XX の並びを、読めるところ（UTF-8 で 1〜4 バイト）だけ読む
    const parts = run.match(/%[a-f0-9]{2}/gi) || [];
    let out = "";
    for (let i = 0; i < parts.length; ) {
      let done = false;
      for (let len = Math.min(4, parts.length - i); len > 0; len--) {
        try {
          out += decodeURIComponent(parts.slice(i, i + len).join(""));
          i += len;
          done = true;
          break;
        } catch {
          // 短くしてもう一度
        }
      }
      if (!done) {
        out += "�";
        i += 1;
      }
    }
    return out;
  }
}

module.exports = function decodeUriComponent(encodedURI) {
  if (typeof encodedURI !== "string") {
    throw new TypeError("Expected `encodedURI` to be of type `string`, got `" + typeof encodedURI + "`");
  }
  const input = encodedURI.replace(/\+/g, " ");
  try {
    return decodeURIComponent(input);
  } catch {
    return input.replace(RUN, decodeRun);
  }
};
