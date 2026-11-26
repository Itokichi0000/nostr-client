// つなぐときに名前を引き直して、行き先を確かめる（DNS リバインディング対策）。
//
// 登録の API（http.js）と LNURL（lnurl.js）は、名前を引いて「公開のアドレスだけ」を確かめてから受け付ける。
// ただ、つなぐときには名前をもう一度引くので、そのあいだに名前の行き先を家の中のアドレスに変えられると、
// 確かめた先と違う所につながってしまう。ここでは、つなぐときに使う名前引き（lookup）そのものを差し替えて、
// 実際につなぐアドレスが家の中・このパソコンのものなら、つながずにエラーにする（確かめた答えでつなぐのと同じ）。
//
// Node の fetch と WebSocket（undici）は、dispatcher（つなぎ方）を渡せる。undici の Agent は Node の中にしかないので、
// Node が作った既定の dispatcher から作り方を借りる。借りられないとき（別の Node など）は null を返し、
// 呼ぶ側は前の確かめ（受け付けるときの名前引き）だけで続ける（ログに残る）
import { lookup as dnsLookup } from "node:dns";

import { isPrivateAddress } from "./http.js";

/**
 * net.connect に渡す名前引き。答えに家の中・このパソコンのアドレスが 1 つでもあれば、つながずにエラーにする。
 * allowHosts の名前（サーバーの持ち主が .env に書いたリレー・開発用の localhost）だけは、家の中でもつなぐ
 * @param {{ allowHosts?: Iterable<string>, resolve?: Function }} [opts]
 */
export function publicOnlyLookup({ allowHosts = [], resolve = dnsLookup } = {}) {
  const allowed = new Set([...allowHosts].map((h) => String(h).toLowerCase()));
  return (hostname, options, callback) => {
    const cb = typeof options === "function" ? options : callback;
    const opts = typeof options === "object" && options !== null ? options : {};
    resolve(hostname, { ...opts, all: true }, (err, addrs) => {
      if (err) return cb(err);
      const list = Array.isArray(addrs) ? addrs : [];
      const host = String(hostname).toLowerCase();
      if (list.length === 0 || (!allowed.has(host) && list.some((a) => isPrivateAddress(a.address)))) {
        const e = new Error(`${hostname} は家の中・このパソコンのアドレスに向いているので、つなぎません`);
        e.code = "ENOTPUBLIC";
        return cb(e);
      }
      if (opts.all) return cb(null, list);
      return cb(null, list[0].address, list[0].family);
    });
  };
}

/** Node の中の undici の Agent の作り方（なければ null） */
function agentClass() {
  try {
    // 既定の dispatcher は、fetch か WebSocket をはじめて使うときに作られる
    void globalThis.WebSocket;
    void globalThis.fetch;
    // Node 22・24 は .1、Node 26 からは .2 に Agent がある（.1 は古い形に合わせる包み）
    for (const name of ["undici.globalDispatcher.2", "undici.globalDispatcher.1"]) {
      const Agent = globalThis[Symbol.for(name)]?.constructor;
      if (typeof Agent === "function" && Agent.name === "Agent") return Agent;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * つなぐときに行き先を確かめる dispatcher（fetch・WebSocket に渡す）。作れなければ null
 * @param {{ allowHosts?: Iterable<string>, resolve?: Function }} [opts]
 */
export function publicOnlyDispatcher(opts) {
  const Agent = agentClass();
  if (!Agent) return null;
  try {
    return new Agent({ connect: { lookup: publicOnlyLookup(opts) } });
  } catch {
    return null;
  }
}

/**
 * NDK が使う WebSocket（globalThis.WebSocket）を、つなぐときに行き先を確かめるものに差し替える。
 * NDK（3.0.3）は new WebSocket(url) とだけ書くので、つなぎ方を外から渡せない。そのため入れ物ごと差し替える。
 * 差し替えたら true（できなければ false。そのときは受け付けるときの確かめだけになる）
 * @param {{ allowHosts?: Iterable<string>, log?: (...a: unknown[]) => void }} [opts]
 */
export function installPinnedWebSocket({ allowHosts = [], log = console.error } = {}) {
  const Native = globalThis.WebSocket;
  if (typeof Native === "function" && Native.pinned) return true;
  const dispatcher = publicOnlyDispatcher({ allowHosts });
  if (typeof Native !== "function" || !dispatcher) {
    log("[notify] つなぐときに行き先を確かめる仕組みが使えません（受け付けるときの確かめだけで続けます）");
    return false;
  }
  class PinnedWebSocket extends Native {
    constructor(url, protocols) {
      super(url, protocols === undefined ? { dispatcher } : { protocols, dispatcher });
    }
  }
  PinnedWebSocket.pinned = true;
  globalThis.WebSocket = PinnedWebSocket;
  return true;
}
