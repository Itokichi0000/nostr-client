// Web 版で使う tseep（NDK のイベントの部品）。metro.config.js が "tseep" をこれに差し替える。
// 公開している Web 版は CSP で eval を禁じているので、tseep に同梱の eval を使わない版（ee-safe）を使う。
// ただし ee-safe の emit は、聞き手の配列をそのまま回し、はじめに長さを覚えている。知らせを配っている途中で
// 聞き手が自分を外すと、配列が縮んで、もうない聞き手を呼んで「v[l] is not a function」で止まり、
// 外れた聞き手のすぐ後ろの聞き手も飛ばされていた（NDK のリレーの知らせで起きた）。
// iPhone 版の速い版（ee）は、聞き手が変わるたびに呼ぶ関数を作り直すので、配るのはその時の聞き手全員。
// ここでも、配る前に聞き手の写しを取って、同じ動きにする。once の聞き手もこの emit が配る
// （ee-safe の once は emit を自分の emitHasOnce に替えるが、この emit は once の聞き手も配るので、替えなくてよい）
"use strict";

const lib = require("tseep/lib/ee-safe");

function emit(event, a, b, c, d, e) {
  const ev = this.events[event];
  const oev = this.onceEvents[event];
  const has = ev !== undefined && ev.length > 0;
  if (!has && !oev) return false;
  const many = arguments.length >= 6;
  const args = many ? Array.prototype.slice.call(arguments, 1) : undefined;
  if (has) {
    if (ev.length === 1) {
      const fn = ev[0];
      if (many) fn.apply(undefined, args);
      else fn(a, b, c, d, e);
    } else {
      // 配るあいだに聞き手が外れても・足されても、いまの聞き手全員に 1 回ずつ配る
      const list = ev.slice();
      for (let i = 0; i < list.length; ++i) {
        if (many) list[i].apply(undefined, args);
        else list[i](a, b, c, d, e);
      }
    }
  }
  if (oev) {
    // 呼ぶ前に外す（呼ばれた聞き手が once で足し直したものは、次の emit で配る）
    this.onceEvents[event] = undefined;
    if (typeof oev === "function") {
      if (many) oev.apply(undefined, args);
      else oev(a, b, c, d, e);
    } else {
      for (let i = 0; i < oev.length; ++i) {
        if (many) oev[i].apply(undefined, args);
        else oev[i](a, b, c, d, e);
      }
    }
  }
  return true;
}

lib.EventEmitter.prototype.emit = emit;

module.exports = lib;
