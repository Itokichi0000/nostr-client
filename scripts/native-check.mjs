// iPhone・Android でだけ違う動きをするところを、Node で確かめる（npm run check:native）。iPhone で確かめられない作業環境のためのもの。
//
// 1. NativeWind（react-native-css-interop の native の作り）で、Pressable の関数の style が消えずに届くか。
//    あわせて、長押しが決まった瞬間に震わせる手直し（setLongPressFeel・quietLongPress）が効いているか。
//    native の部品の代わりに react-native-web を読み込ませ、NativeWind の native の包み（native/api）と
//    src/lib/pressableStyleFix.native.ts を、アプリと同じ順で読む。NativeWind を上げたら通す。
//    `--without-fix` を付けると直しを読まずに確かめる（直す前の形で失敗することを見る）
// 2. iPhone・Android の JavaScript にない・違う動きをするもの（new URL・AbortSignal.timeout・redirect: "error"）を src で使っていないか。
//    一覧の行の押す動き（pressFx.tsx）・1 回きりの演出（Flair.tsx・Enter.tsx）が、部品ごとの Reanimated になっていないか。
//    URL を読むところ（urlParts.ts・relayUrl.ts）は、React Native の URL のまねを置いた上で、ブラウザの URL と同じ答えになるかを見る
import assert from "assert";
import fs from "fs";
import Module, { createRequire } from "module";
import path from "path";
import { fileURLToPath } from "url";

const require = createRequire(import.meta.url);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nm = path.join(repo, "node_modules") + "/";
const interop = nm + "react-native-css-interop/dist/";
const withFix = !process.argv.includes("--without-fix");
/** 直し（pressableStyleFix.native.ts）が書き出したもの */
let fix = null;

// 端末の置き場（@/lib/kv が読む expo-sqlite/kv-store）は、ネイティブの部品なので Node ではメモリーの中でまねる。
// sigQueue.ts などが読むので、端末のキャッシュの確かめでも要る（あとの確かめが自分のまねを置けば、そちらが先）
const kvStubKey = path.join(repo, ".native-check-kv-store-base.js");
{
  const mem = new Map();
  require.cache[kvStubKey] = {
    id: kvStubKey,
    filename: kvStubKey,
    loaded: true,
    exports: { __esModule: true, default: { getItemSync: (k) => mem.get(k) ?? null, setItemSync: (k, v) => void mem.set(k, String(v)), removeItemSync: (k) => void mem.delete(k) } },
  };
}

const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, ...rest) {
  if (request === "expo-sqlite/kv-store") return kvStubKey;
  if (request === "react-native") return resolve.call(this, nm + "react-native-web", parent, ...rest);
  if (request === "react-native-css-interop/dist/runtime/native/api") return interop + "runtime/native/api.js";
  if (request === "react-native-css-interop/dist/runtime/components") return interop + "runtime/components.js";
  // native では "./api" は api.native.js を読む
  if (request === "./api" && parent?.filename?.startsWith(interop + "runtime/")) return interop + "runtime/api.native.js";
  return resolve.call(this, request, parent, ...rest);
};
global.__DEV__ = false;

if (withFix) {
  // NativeWind の babel の手直しと同じく、アプリのコードの react の createElement を、NativeWind の包みを通るものにする
  const React = require(nm + "react");
  const wrapped = { ...React, createElement: require(interop + "runtime/wrap-jsx.js").default(React.createElement) };
  const load = Module._load;
  Module._load = function (request, parent, ...rest) {
    if (request === "react" && parent?.filename?.endsWith("pressableStyleFix.native.ts")) return wrapped;
    return load.call(this, request, parent, ...rest);
  };
  const ts = require(nm + "typescript");
  const file = path.join(repo, "src/lib/pressableStyleFix.native.ts");
  const { outputText } = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  });
  const m = new Module(file);
  m.filename = file;
  m.paths = Module._nodeModulePaths(repo);
  m._compile(outputText, file);
  fix = m.exports;
}

const React = require(nm + "react");
const RN = require(nm + "react-native-web");
const { renderToStaticMarkup } = require(nm + "react-dom/server");
const jsx = require(interop + "runtime/wrap-jsx.js").default(React.createElement);
const { cssToReactNativeRuntime } = require(interop + "css-to-rn");
const { injectData } = require(interop + "runtime/native/styles");
injectData(cssToReactNativeRuntime(".flex-row{flex-direction:row}.p-4{padding:16px}"));

// Pressable に届いた props を覚える
let seen;
const target = RN.Pressable.render ? RN.Pressable : RN.Pressable.type;
target.render = (props) => {
  seen = props;
  return null;
};
function render(props) {
  seen = undefined;
  renderToStaticMarkup(jsx(RN.Pressable, props));
  return seen;
}
const flat = (style, state) => RN.StyleSheet.flatten(typeof style === "function" ? style(state) : style) ?? {};

let failed = 0;
function check(name, fn) {
  try {
    fn();
    console.log(`○ ${name}`);
  } catch (e) {
    failed++;
    console.log(`× ${name}\n  ${e.message}`);
  }
}

check("関数の style が、押した状態ごとに届く", () => {
  const { style } = render({ style: ({ pressed }) => ({ width: 56, flexDirection: "row", opacity: pressed ? 0.5 : 1 }) });
  assert.deepStrictEqual(flat(style, { pressed: false }), { width: 56, flexDirection: "row", opacity: 1 });
  assert.deepStrictEqual(flat(style, { pressed: true }), { width: 56, flexDirection: "row", opacity: 0.5 });
});
check("className と関数の style を重ねる", () => {
  const { style } = render({ className: "flex-row p-4", style: ({ pressed }) => ({ backgroundColor: pressed ? "red" : "blue" }) });
  assert.deepStrictEqual(flat(style, { pressed: true }), { flexDirection: "row", padding: 16, backgroundColor: "red" });
});
check("ふつうの style・className はいままでどおり", () => {
  assert.deepStrictEqual(flat(render({ style: { width: 10 } }).style), { width: 10 });
  assert.deepStrictEqual(flat(render({ className: "flex-row p-4" }).style), { flexDirection: "row", padding: 16 });
});

check("長押しが決まった瞬間に震わせる（quietLongPress で包んだものは震わせない）", () => {
  assert.ok(fix, "直しを読んでいない");
  let felt = 0;
  let ran = 0;
  fix.setLongPressFeel(() => felt++);
  render({ onLongPress: () => ran++ }).onLongPress({});
  assert.deepStrictEqual([felt, ran], [1, 1]);
  render({ style: ({ pressed }) => ({ opacity: pressed ? 0.5 : 1 }), onLongPress: () => ran++ }).onLongPress({});
  assert.deepStrictEqual([felt, ran], [2, 2]);
  render({ onLongPress: fix.quietLongPress(() => ran++) }).onLongPress({});
  assert.deepStrictEqual([felt, ran], [2, 3]);
  assert.strictEqual(render({}).onLongPress, undefined);
});

// ─── 2. iPhone・Android の JavaScript で違う動きをするもの ───────────────

/** src の .ts / .tsx（Web だけの .web.ts(x) を除く）。コメントは消して返す */
function sourceFiles() {
  const out = [];
  (function walk(d) {
    for (const f of fs.readdirSync(d)) {
      const p = path.join(d, f);
      if (fs.statSync(p).isDirectory()) walk(p);
      else if (/\.tsx?$/.test(f) && !/\.web\.tsx?$/.test(f)) out.push(p);
    }
  })(path.join(repo, "src"));
  return out.map((file) => ({
    file: path.relative(repo, file),
    code: fs.readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1"),
  }));
}
const FORBIDDEN = [
  { re: /new URL\(/, why: "iPhone・Android の URL は http(s) のホスト名しか読めず、正しくない URL でも例外を出さない。lib/urlParts.ts の parseUrl・resolveUrl を使う" },
  { re: /AbortSignal\.(timeout|any|abort)\b|throwIfAborted/, why: "iPhone・Android の AbortSignal（abort-controller）にない。lib/safeFetch.ts の timeoutSignal を使う", except: ["src/nostr/marmot/nativeGlobals.ts"] },
  { re: /redirect:\s*"error"/, why: "iPhone・Android の fetch は redirect の指定を読まずに転送をたどる。lib/safeFetch.ts の fetchNoRedirect を使う", except: ["src/lib/safeFetch.ts"] },
];
check("iPhone・Android で違う動きをするもの（new URL・AbortSignal.timeout・redirect）を src で使っていない", () => {
  const hits = [];
  for (const { file, code } of sourceFiles())
    for (const f of FORBIDDEN) if (!f.except?.includes(file) && f.re.test(code)) hits.push(`${file}：${f.why}`);
  assert.deepStrictEqual(hits, []);
});

// Marmot（marmot-ts）は写真の受け渡し・招待の配達で AbortSignal.timeout・any・throwIfAborted・reason を使う。
// iPhone・Android の abort-controller にはないので、Marmot を使いはじめたときに足す（nativeGlobals.ts）
const marmotGlobalsCheck = (async () => {
  const name = "Marmot の準備：iPhone・Android の AbortSignal に timeout・any・throwIfAborted・reason を足し、ちゃんと止まる";
  try {
    const ts = require(nm + "typescript");
    const file = path.join(repo, "src/nostr/marmot/nativeGlobals.ts");
    const { outputText } = ts.transpileModule(fs.readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } });
    const m = new Module(file);
    m.filename = file;
    m._compile(outputText, file);
    const { AbortController: AC, AbortSignal: AS } = require(nm + "abort-controller");
    const g = { AbortController: AC, AbortSignal: AS, URL, URLSearchParams, structuredClone };
    const added = m.exports.installMarmotGlobals(g, { URL, URLSearchParams, structuredClone });
    for (const n of ["AbortSignal.timeout", "AbortSignal.any", "AbortSignal.throwIfAborted", "AbortSignal.reason"]) assert.ok(added.includes(n), `${n} を足していない`);
    const c = new AC();
    const any = AS.any([c.signal, AS.timeout(10_000)]);
    assert.equal(any.aborted, false);
    any.throwIfAborted();
    c.abort(new Error("やめた"));
    assert.equal(any.aborted, true);
    assert.throws(() => any.throwIfAborted(), /やめた/);
    const tm = AS.timeout(5);
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(tm.aborted, true);
    assert.equal(tm.reason?.name, "TimeoutError");
    console.log(`○ ${name}`);
  } catch (e) {
    failed++;
    console.log(`× ${name}\n  ${e.message}`);
  }
})();

// 一覧の行に何十と並ぶ押す動き（沈む・塗る）を、iPhone・Android で Reanimated にしない（10-63 章）。
// useAnimatedStyle は部品ごとに UI のスレッドへ見張り役を置くので、行が出るたびに重くなっていた
check("一覧の行の押す動き（pressFx.tsx）は Reanimated の部品ごとの動きを使わない", () => {
  const { code } = sourceFiles().find((f) => f.file === "src/components/pressFx.tsx");
  assert.ok(!/useAnimatedStyle|useSharedValue|Animated\.View[^]*from "react-native-reanimated"/.test(code), "pressFx.tsx が Reanimated の動きを使っている");
  assert.ok(/useNativeDriver: true/.test(code), "pressFx.tsx が画面の側で動かしていない（useNativeDriver）");
});

// 一覧の行・いつも見えている部品に置く 1 回きりの演出（Flair・Enter）も、iPhone・Android は React Native の Animated で動かす。
// useNativeDriver の interpolate は easing を受け付けない（iPhone で「native animated module では使えない」と落ちる）
check("演出レイヤー（components/fx/FxLayer.tsx）は、1 つの値で全部の粒を画面の側で動かす（Reanimated の部品・easing つきの interpolate を使わない）", () => {
  const { code } = sourceFiles().find((f) => f.file === "src/components/fx/FxLayer.tsx");
  assert.ok(!/useAnimatedStyle|useSharedValue|withTiming|withSpring/.test(code), "FxLayer.tsx が Reanimated の動きを使っている（粒ごとに重い部品ができる）");
  assert.ok(/useNativeDriver: true/.test(code), "FxLayer.tsx が画面の側で動かしていない（useNativeDriver）");
  assert.ok(!/interpolate\(\{[^}]*easing/.test(code), "FxLayer.tsx が interpolate に easing を渡している（native driver では使えない）");
  // 何も動いていないあいだは、層ごと置かない
  assert.ok(/runs\.length === 0\) return null/.test(code), "FxLayer.tsx が、動いていないあいだも層を置いている");
});

check("1 回きりの演出（Flair.tsx・Enter.tsx）は Reanimated を使わず、画面の側で動かす（interpolate に easing を渡さない）", () => {
  for (const name of ["src/components/Flair.tsx", "src/components/Enter.tsx"]) {
    const { code } = sourceFiles().find((f) => f.file === name);
    assert.ok(!/useAnimatedStyle|useSharedValue|withSpring|withTiming/.test(code), `${name} が Reanimated の動きを使っている`);
    assert.ok(/useNativeDriver: true/.test(code), `${name} が画面の側で動かしていない（useNativeDriver）`);
    assert.ok(!/interpolate\(\{[^}]*easing/.test(code), `${name} が interpolate に easing を渡している`);
  }
});

// src の .ts を読めるようにする（@/ は src/。React Native の URL のまねを置いてから読む）
{
  const ts = require(nm + "typescript");
  const base = Module._resolveFilename;
  Module._resolveFilename = function (request, parent, ...rest) {
    if (request.startsWith("@/")) return base.call(this, path.join(repo, "src", request.slice(2)), parent, ...rest);
    return base.call(this, request, parent, ...rest);
  };
  Module._extensions[".ts"] = (m, filename) => {
    const { outputText } = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    });
    m._compile(outputText, filename);
  };
}
const BrowserURL = globalThis.URL;
/** React Native の URL（Libraries/Blob/URL.js）のまね：ホスト名は http(s) だけ、正しくなくても例外を出さない */
class NativeURL {
  constructor(url) {
    this._url = String(url);
  }
  get hostname() {
    return this._url.match(/^https?:\/\/(?:[^@]+@)?([^:/?#]+)/)?.[1] ?? "";
  }
  get host() {
    return this.hostname;
  }
  get protocol() {
    return this._url.match(/^([a-zA-Z][a-zA-Z\d+\-.]*):/)?.[1].concat(":") ?? "";
  }
  get username() {
    return "";
  }
  get password() {
    return "";
  }
  toString() {
    return this._url;
  }
}
globalThis.URL = NativeURL;
const { parseUrl, resolveUrl } = require(path.join(repo, "src/lib/urlParts.ts"));
const { isSafeRelayUrl } = require(path.join(repo, "src/lib/relayUrl.ts"));

check("URL の部分の読み方が、ブラウザの URL と同じ（iPhone の URL を使わない）", () => {
  const cases = [
    "wss://relay.damus.io",
    "wss://relay.damus.io/",
    "wss://Relay.Example.COM:4433/path?x=1#y",
    "https://user:pw@example.com/a/b",
    "https://[::1]:8080/x",
    "http://192.168.1.1/",
    "ws://localhost:7777",
    "https://example.com/a%20b?q=%E3%81%82",
  ];
  for (const c of cases) {
    const want = new BrowserURL(c);
    const got = parseUrl(c);
    assert.ok(got, `${c} を読めない`);
    assert.strictEqual(got.protocol, want.protocol, c);
    assert.strictEqual(got.hostname, want.hostname, c);
    assert.strictEqual(got.username, want.username, c);
    assert.strictEqual(got.pathname, want.pathname, c);
    assert.strictEqual(got.search, want.search, c);
  }
  for (const bad of ["あいう", "relay.damus.io", "wss://", "https://exa mple.com", "https://evil.com\\@127.0.0.1/", "javascript:alert(1)"]) assert.strictEqual(parseUrl(bad), null, `${bad} を読んでしまう`);
});

check("相対 URL の解決が、ブラウザの new URL(ref, base) と同じ", () => {
  const base = "https://example.com/blog/post/index.html?x=1#top";
  for (const ref of ["img/a.png", "/img/a.png", "../a.png", "./a.png", "//cdn.example.net/a.png", "?q=2", "#h", "../../../a.png", "a.png?w=1#z", "https://other.com/b.png"])
    assert.strictEqual(resolveUrl(ref, base), new BrowserURL(ref, base).href, ref);
  assert.strictEqual(resolveUrl("index.html", "https://npub1abc.nsite.lol"), "https://npub1abc.nsite.lol/index.html");
});

check("公開のリレーかどうかを、iPhone の URL でも正しく決める（前は wss:// が全部「家の中」になっていた）", () => {
  for (const ok of ["wss://relay.damus.io", "wss://nos.lol/", "wss://auth.nostr1.com", "wss://inbox.nostr.wine", "wss://relay-jp.nostr.wirednet.jp"]) assert.ok(isSafeRelayUrl(ok), `${ok} につながない`);
  for (const ng of ["ws://relay.damus.io", "wss://localhost:7777", "wss://192.168.1.10", "wss://10.0.0.1", "wss://[::1]", "wss://router", "wss://user@relay.damus.io", "https://relay.damus.io", "wss://2130706433"]) assert.ok(!isSafeRelayUrl(ng), `${ng} につないでしまう`);
  assert.ok(isSafeRelayUrl("ws://192.168.1.10:7777", ["ws://192.168.1.10:7777"]), "自分で入れたリレーにつながない");
  // IPv6 は書き方がいろいろあるので、8 つの組に直してから決める（前は [0:0:0:0:0:0:0:1] などが公開のリレーとして通っていた）
  for (const ok of ["wss://[2001:4860:4860::8888]", "wss://[2606:4700:4700::1111]/", "wss://[::ffff:8.8.8.8]"]) assert.ok(isSafeRelayUrl(ok), `${ok} につながない`);
  for (const ng of [
    "wss://[::]",
    "wss://[0:0:0:0:0:0:0:1]",
    "wss://[0::1]",
    "wss://[0:0::1]",
    "wss://[::0:1]",
    "wss://[::127.0.0.1]",
    "wss://[::ffff:127.0.0.1]",
    "wss://[::ffff:7f00:1]",
    "wss://[0:0:0:0:0:ffff:7f00:1]",
    "wss://[0:0:0:0:0:ffff:192.168.1.1]",
    "wss://[64:ff9b::7f00:1]",
    "wss://[64:ff9b::10.0.0.1]",
    "wss://[64:ff9b:1::1]",
    "wss://[2002:c0a8:101::1]",
    "wss://[fd00::1]",
    "wss://[FC00::1]",
    "wss://[fe80::1]",
    "wss://[ff02::1]",
    "wss://[2001:db8::1]",
    "wss://[1:2:3:4:5:6:7:8:9]",
    "wss://[1::2::3]",
  ])
    assert.ok(!isSafeRelayUrl(ng), `${ng} につないでしまう`);
});
globalThis.URL = BrowserURL;

// iPhone・Android の端末のキャッシュ（NDK Mobile の SQLite）は、読み込みが JS のスレッドで同期に走る。
// NDK の query はタグ（#e・#p）があると kind も上限も見ずにそのタグの行を全部読んでいたので、src/nostr/cache.ts が
// 上限を付けて読む形に差し替えている。NDK Mobile を上げたら、差し替えがまだ効くか（query を書き換えられるか）を見る
check("端末のキャッシュ（SQLite）の読み込みに上限があり、kind・書いた人・時刻で絞る", () => {
  let sqlite;
  try {
    sqlite = require("node:sqlite");
  } catch {
    console.log("  （この Node には node:sqlite がないので飛ばします）");
    return;
  }
  const db = new sqlite.DatabaseSync(":memory:");
  db.exec("CREATE TABLE events (id TEXT PRIMARY KEY, created_at INTEGER, pubkey TEXT, event TEXT, kind INTEGER, relay TEXT); CREATE TABLE event_tags (event_id TEXT, tag TEXT, value TEXT);");
  const hex = (n) => n.toString(16).padStart(64, "0");
  let n = 0;
  const add = (kind, pubkey, created_at, tags) => {
    const id = hex(++n);
    db.prepare("INSERT INTO events VALUES (?,?,?,?,?,?)").run(id, created_at, pubkey, JSON.stringify({ id, kind, pubkey, created_at, tags, content: "", sig: "" }), kind, "wss://r");
    for (const t of tags) db.prepare("INSERT INTO event_tags VALUES (?,?,?)").run(id, t[0], t[1]);
  };
  const A = hex(1000);
  const target = hex(5000);
  for (let i = 0; i < 2000; i++) add(7, A, 1000 + i, [["e", target]]);
  for (let i = 0; i < 30; i++) add(1010, A, 5000 + i, [["e", target]]);
  let rowsRead = 0;
  const fakeDb = {
    getAllSync: (sql, params) => {
      const rows = db.prepare(sql).all(...params);
      rowsRead += rows.length;
      return rows;
    },
    execAsync: async (sql) => db.exec(sql),
  };
  const { matchFilter } = require(nm + "nostr-tools");
  const stub = {
    NDKCacheAdapterSqlite: class {
      constructor() {
        this.db = fakeDb;
      }
      initialize() {}
      // NDK Mobile のもとの読み方（タグがあると、kind も上限も見ずにそのタグの行を全部読む）
      query(sub) {
        const out = [];
        for (const f of sub.filters) {
          const k = Object.keys(f).find((x) => x.startsWith("#"));
          if (!k) continue;
          const rows = this.db.getAllSync(`SELECT * FROM events INNER JOIN event_tags ON events.id = event_tags.event_id WHERE event_tags.tag = ? AND event_tags.value IN (${f[k].map(() => "?").join(",")})`, [k[1], ...f[k]]);
          out.push(...rows.map((r) => JSON.parse(r.event)).filter((e) => matchFilter(f, e)));
        }
        return out;
      }
    },
    foundEvents: (_sub, rows, filter) => rows.map((r) => JSON.parse(r.event)).filter((e) => !filter || matchFilter(filter, e)),
  };
  const key = path.join(repo, ".native-check-mobile-stub.js");
  require.cache[key] = { id: key, filename: key, loaded: true, exports: stub };
  const base = Module._resolveFilename;
  Module._resolveFilename = function (request, parent, ...rest) {
    if (request === "@nostr-dev-kit/mobile") return key;
    return base.call(this, request, parent, ...rest);
  };
  const { createCacheAdapter } = require(path.join(repo, "src/nostr/cache.ts"));
  const cache = createCacheAdapter({});
  rowsRead = 0;
  const edits = cache.query({ filters: [{ kinds: [1010], "#e": [target] }] });
  assert.strictEqual(edits.length, 30, "書き直し（1010）を全部読めない");
  assert.ok(rowsRead <= 30, `kind を SQL で絞っていない（${rowsRead} 行を読んだ）`);
  rowsRead = 0;
  const reactions = cache.query({ filters: [{ kinds: [7], "#e": [target] }] });
  assert.ok(reactions.length > 0 && rowsRead <= 300, `タグで読む行に上限がない（${rowsRead} 行を読んだ）`);
});

// 一覧（FlashList）が隠れているあいだに測ると、一覧も行も高さ 0 になる。そのまま覚えると、全部の行が 0 の位置に重なっているとして、
// 全部の行を一度に描いていた（投稿を開いて戻るたびに数秒止まる。2026-11-03）。src/lib/flashListFix.ts が 0 の大きさを覚え直さない
check("一覧（FlashList）が隠れているあいだに高さ 0 と測っても、全部の行を描く対象にしない", () => {
  const { RecyclerViewManager } = require(nm + "@shopify/flash-list/dist/recyclerview/RecyclerViewManager");
  require(path.join(repo, "src/lib/flashListFix.ts"));
  const data = Array.from({ length: 120 }, (_, i) => ({ id: String(i) }));
  const m = new RecyclerViewManager({ data, renderItem: () => null, keyExtractor: (x) => x.id });
  m.updateLayoutParams({ width: 390, height: 800 }, 0);
  const measure = (h) => m.modifyChildrenLayout(data.map((_, i) => ({ index: i, dimensions: { width: 390, height: h } })), data.length);
  for (let i = 0; i < 10; i++) measure(100);
  const before = m.getEngagedIndices().toArray().length;
  assert.ok(before > 0 && before < 40, `見えている行を数えられない（${before}）`);
  // 隠れているあいだの測り直し（一覧の大きさも行の大きさも 0）
  m.updateLayoutParams({ width: 0, height: 0 }, 0);
  measure(0);
  m.recomputeEngagedIndices();
  const after = m.getEngagedIndices().toArray().length;
  assert.ok(after < 40, `高さ 0 を覚えて、${after} 行を描く対象にした（全部で 120 行）`);
  // 隠れているあいだに一覧が減っても（ミュート・通知の入れ替え）、もうない行を描く対象にしない（10-42 章の reading 'key'）
  const fewer = data.slice(0, 3);
  m.updateProps({ data: fewer, renderItem: () => null, keyExtractor: (x) => x.id });
  m.processDataUpdate();
  const stale = m.getEngagedIndices().toArray().filter((i) => i >= fewer.length);
  assert.strictEqual(stale.length, 0, `隠れているあいだに減った一覧で、もうない行（${stale.slice(0, 5).join("・")}）を描く対象にした`);
  m.updateProps({ data, renderItem: () => null, keyExtractor: (x) => x.id });
  m.processDataUpdate();
  // 見えるようになって測り直したら、いつもどおり
  m.updateLayoutParams({ width: 390, height: 800 }, 0);
  measure(100);
  m.recomputeEngagedIndices();
  const shown = m.getEngagedIndices().toArray().length;
  assert.ok(shown > 0 && shown < 40, `見えるようになったあと、描く行がおかしい（${shown}）`);
});

// 端末のキャッシュを開くとき（最初の画面が出る前・同期）に、保存してある全部のイベントの id と時刻を読まない（置き換え型だけ）。
// 読まなかったものは、書くときに重なりを無視する（INSERT OR IGNORE）
check("端末のキャッシュを開くとき、全部のイベントを読まない（置き換え型の時刻だけ。重なりは書くときに無視）", () => {
  let sqlite;
  try {
    sqlite = require("node:sqlite");
  } catch {
    console.log("  （この Node には node:sqlite がないので飛ばします）");
    return;
  }
  const db = new sqlite.DatabaseSync(":memory:");
  db.exec("CREATE TABLE events (id TEXT PRIMARY KEY, created_at INTEGER, pubkey TEXT, event TEXT, kind INTEGER, relay TEXT); CREATE TABLE event_tags (event_id TEXT, tag TEXT, value TEXT, PRIMARY KEY (event_id, tag, value));");
  const hex = (n) => n.toString(16).padStart(64, "0");
  for (let i = 0; i < 500; i++) db.prepare("INSERT INTO events VALUES (?,?,?,?,?,?)").run(hex(i), 1000 + i, hex(9), "{}", 1, "");
  for (let i = 0; i < 5; i++) db.prepare("INSERT INTO events VALUES (?,?,?,?,?,?)").run(`10002:${hex(i)}:`, 2000 + i, hex(i), "{}", 10002, "");
  let warmRows = 0;
  const writes = [];
  const key = path.join(repo, ".native-check-mobile-stub.js");
  const stub = require.cache[key]?.exports;
  assert.ok(stub, "上の確かめで NDK Mobile のまねを読み込んでいない");
  const before = stub.NDKCacheAdapterSqlite;
  stub.NDKCacheAdapterSqlite = class {
    constructor() {
      this.knownEventTimestamps = new Map();
      this.db = {
        getAllSync: (sql, ...params) => db.prepare(sql).all(...params.flat()),
        execAsync: async (sql) => db.exec(sql),
        execSync: (sql) => db.exec(sql),
      };
    }
    // NDK Mobile と同じ読み方（全部の id と時刻）
    initialize() {
      const rows = this.db.getAllSync("SELECT id, created_at FROM events");
      warmRows = rows.length;
      for (const r of rows) this.knownEventTimestamps.set(r.id, r.created_at);
    }
    bufferWrite(query, params) {
      writes.push(query);
      db.prepare(query).run(...params);
    }
    query() {
      return [];
    }
  };
  try {
    const { createCacheAdapter } = require(path.join(repo, "src/nostr/cache.ts"));
    const cache = createCacheAdapter({});
    assert.strictEqual(warmRows, 5, `起動のときに置き換え型のほかも読んだ（${warmRows} 行）`);
    // もうある投稿を書き直しても投げない（重なりを無視）
    cache.bufferWrite("INSERT INTO events (id, created_at, pubkey, event, kind, relay) VALUES (?, ?, ?, ?, ?, ?);", [hex(1), 1001, hex(9), "{}", 1, ""]);
    cache.bufferWrite("INSERT INTO event_tags (event_id, tag, value) VALUES (?, ?, ?);", [hex(1), "p", hex(9)]);
    cache.bufferWrite("INSERT INTO event_tags (event_id, tag, value) VALUES (?, ?, ?);", [hex(1), "p", hex(9)]);
    assert.ok(writes.every((q) => q.startsWith("INSERT OR IGNORE")), "書くときに重なりを無視していない");
  } finally {
    stub.NDKCacheAdapterSqlite = before;
  }
});

// ─── 鍵・本人の確かめ・記録（iPhone・Android のもの） ─────────────────
// expo-secure-store（Keychain・Keystore）と端末の小さな保存場所をまねて、iPhone・Android の作りのファイルを読む
async function checkAsync(name, fn) {
  try {
    await fn();
    console.log(`○ ${name}`);
  } catch (e) {
    failed++;
    console.log(`× ${name}\n  ${e.message}`);
  }
}

// 端末のキャッシュ（NDK Mobile の SQLite）に偽の署名のイベントを書かない・前の版で入った偽物を消す・
// 起動のときに読むプロフィール（profiles 表）は確かめた本物から写した行だけ（src/nostr/cache.ts）。
// NDK は確かめる前にキャッシュへ書き、置き換え型は 1 行に上書きし、kind 0 は profiles 表にも写すので、
// 偽の新しいプロフィール 1 つで本物の行が消え、起動のたびに偽の名前・Lightning アドレスを出していた
await checkAsync("端末のキャッシュには署名を確かめた本物だけを書き、偽のプロフィールの行は消して、起動のときに読まない", async () => {
  let sqlite;
  try {
    sqlite = require("node:sqlite");
  } catch {
    console.log("  （この Node には node:sqlite がないので飛ばします）");
    return;
  }
  // NDK Mobile のもとの作り（cache.ts が手直しするところ）が変わっていないか
  const mobileSrc = fs.readFileSync(nm + "@nostr-dev-kit/mobile/dist/module/cache-adapter/sqlite/index.js", "utf8");
  for (const shape of [
    "const referenceId = event.isReplaceable() ? event.tagAddress() : event.id;",
    "this.knownEventTimestamps.set(referenceId, event.created_at);",
    "this.saveProfile(event.pubkey, profile);",
    "getAllProfilesSync = getAllProfilesSync.bind(this);",
    "async setEvent(event, _filters, relay) {",
    "bufferWrite(query, params) {",
    // 起動のときに読むもの・書き方（cache.ts の lightInitialize が置き換える）
    'this.db.getAllSync("SELECT id, created_at FROM events")',
    'this.bufferWrite("INSERT INTO events (id, created_at, pubkey, event, kind, relay)',
    'this.bufferWrite("INSERT INTO event_tags (event_id, tag, value)',
  ])
    assert.ok(mobileSrc.includes(shape), `NDK Mobile の形が変わった（${shape}）。cache.ts の手直しを見直す`);
  const reactSrc = fs.readFileSync(nm + "@nostr-dev-kit/react/dist/index.js", "utf8");
  assert.ok(reactSrc.includes("cacheAdapter.getAllProfilesSync()"), "起動のときのプロフィールの読み方（useNDKInit）が変わった");

  const key = path.join(repo, ".native-check-mobile-stub.js");
  const stub = require.cache[key]?.exports;
  assert.ok(stub, "上の確かめで NDK Mobile のまねを読み込んでいない");
  const { NDKEvent, profileFromEvent } = require(nm + "@nostr-dev-kit/ndk");
  const { finalizeEvent, generateSecretKey, getEventHash, getPublicKey } = require(nm + "nostr-tools");

  const db = new sqlite.DatabaseSync(":memory:");
  db.exec(`CREATE TABLE events (id TEXT PRIMARY KEY, created_at INTEGER, pubkey TEXT, event TEXT, kind INTEGER, relay TEXT);
    CREATE TABLE event_tags (event_id TEXT, tag TEXT, value TEXT);
    CREATE TABLE profiles (pubkey TEXT PRIMARY KEY, profile TEXT, catched_at INTEGER, created_at INTEGER, name TEXT, about TEXT, picture TEXT, banner TEXT, nip05 TEXT, lud16 TEXT, lud06 TEXT, display_name TEXT, website TEXT);`);
  const wrapDb = {
    getAllSync: (sql, params = []) => db.prepare(sql).all(...params),
    getFirstSync: (sql, params = []) => db.prepare(sql).get(...params) ?? null,
    runSync: (sql, params = []) => db.prepare(sql).run(...params),
    execSync: (sql) => db.exec(sql),
    execAsync: async (sql) => db.exec(sql),
  };
  const PROFILE_SQL = "SELECT name, about, picture, banner, nip05, lud16, lud06, display_name, website, catched_at, created_at FROM profiles";
  /** NDK Mobile の NDKCacheAdapterSqlite と同じ書き方（書きためずにすぐ書く） */
  class FakeSqlite {
    constructor() {
      this.db = wrapDb;
      this.knownEventTimestamps = new Map();
      this.getAllProfilesSync = () => new Map(wrapDb.getAllSync(`SELECT pubkey, lud16, created_at FROM profiles`).map((r) => [r.pubkey, r]));
    }
    initialize() {}
    bufferWrite(query, params) {
      wrapDb.runSync(query, params);
    }
    query() {
      return [];
    }
    async setEvent(event, _filters, relay) {
      const referenceId = event.isReplaceable() ? event.tagAddress() : event.id;
      const existingEvent = this.knownEventTimestamps.get(referenceId);
      if (existingEvent && existingEvent >= event.created_at) return;
      this.knownEventTimestamps.set(referenceId, event.created_at);
      if (event.isReplaceable()) {
        this.bufferWrite("DELETE FROM events WHERE id = ?;", [referenceId]);
        this.bufferWrite("DELETE FROM event_tags WHERE event_id = ?;", [referenceId]);
      }
      this.bufferWrite("INSERT INTO events (id, created_at, pubkey, event, kind, relay) VALUES (?, ?, ?, ?, ?, ?);", [referenceId, event.created_at, event.pubkey, event.serialize(true, true), event.kind, relay?.url || ""]);
      if (event.kind === 0) await this.saveProfile(event.pubkey, profileFromEvent(event));
    }
    fetchProfileSync(pubkey) {
      return wrapDb.getFirstSync(`${PROFILE_SQL} WHERE pubkey = ?;`, [pubkey]);
    }
    async saveProfile(pubkey, profile) {
      const existing = wrapDb.getFirstSync(`${PROFILE_SQL} WHERE pubkey = ?;`, [pubkey]);
      if (existing?.created_at && profile.created_at && existing.created_at >= profile.created_at) return;
      this.bufferWrite("INSERT OR REPLACE INTO profiles (pubkey, name, lud16, catched_at, created_at) VALUES (?, ?, ?, ?, ?);", [pubkey, profile.name, profile.lud16, 1, profile.created_at]);
    }
  }
  stub.NDKCacheAdapterSqlite = FakeSqlite;
  stub.foundEvents = (_sub, rows) => rows.map((r) => {
    const a = JSON.parse(r.event);
    return new NDKEvent(undefined, { pubkey: a[1], created_at: a[2], kind: a[3], tags: a[4], content: a[5], sig: a[6], id: a[7] });
  });
  const reported = [];
  const fakeNdk = { reportInvalidSignature: (e) => (reported.push(e.id), cache.forgetForged(e)) };
  const { createCacheAdapter, noteVerdict } = require(path.join(repo, "src/nostr/cache.ts"));
  const cache = createCacheAdapter(fakeNdk);

  const sk = generateSecretKey();
  const pk = getPublicKey(sk);
  const kind0 = (created_at, lud16, key = sk) => new NDKEvent(undefined, finalizeEvent({ kind: 0, created_at, tags: [], content: JSON.stringify({ name: lud16, lud16 }) }, key));
  /** 中身は pk のものに見えるが、署名は別人のもの（id は中身に合わせる） */
  const forged = (created_at, lud16) => {
    const e = { kind: 0, pubkey: pk, created_at, tags: [], content: JSON.stringify({ name: lud16, lud16 }) };
    e.id = getEventHash(e);
    e.sig = finalizeEvent({ kind: 1, created_at, tags: [], content: "x" }, generateSecretKey()).sig;
    return new NDKEvent(undefined, e);
  };
  const stored = () => wrapDb.getFirstSync("SELECT event FROM events WHERE id = ?;", [`0:${pk}:`]);
  const startupLud16 = () => cache.getAllProfilesSync().get(pk)?.lud16;

  // 1. 偽の新しいプロフィールと本物が届く：偽物は書かず、本物が残る
  const genuine = kind0(100, "real@example.com");
  const fake = forged(200, "thief@example.com");
  await Promise.all([cache.setEvent(fake, [], { url: "wss://bad" }), cache.setEvent(genuine, [], { url: "wss://good" })]);
  assert.ok(stored()?.event.includes(genuine.id), "本物のプロフィールの行がない（偽物が本物を消した）");
  assert.strictEqual(startupLud16(), "real@example.com", `起動のときに読むプロフィールが本物でない（${startupLud16()}）`);
  assert.strictEqual(cache.fetchProfileSync(pk)?.lud16, "real@example.com", "NDK の fetchProfile が本物を読まない");
  // 本物の署名だけ壊した写し（同じ id）も書かない・本物の行を消させない
  const copy = new NDKEvent(undefined, { ...genuine.rawEvent(), sig: fake.sig });
  await cache.setEvent(copy, [], { url: "wss://bad" });
  cache.forgetForged(copy);
  assert.ok(stored()?.event.includes(genuine.sig), "署名だけ壊した写しで、本物の行が消えた・書き換わった");
  assert.strictEqual(startupLud16(), "real@example.com", "署名だけ壊した写しで、本物のプロフィールの行が消えた");
  // NDK が確かめている途中の答え（ndk.ts が noteVerdict で渡す）を待って書く（もう一度は確かめない）
  const other = new NDKEvent(undefined, finalizeEvent({ kind: 1, created_at: 50, tags: [], content: "x" }, sk));
  noteVerdict(other, Promise.resolve(false));
  await cache.setEvent(other, [], { url: "wss://good" });
  assert.strictEqual(wrapDb.getFirstSync("SELECT 1 AS x FROM events WHERE id = ?", [other.id]), null, "NDK の確かめの答えを待たずに書いた");

  // 2. 前の版で入った偽物（行が偽物・profiles 表も偽物・書いた時刻を覚えている）
  db.exec("DELETE FROM events; DELETE FROM profiles; DELETE FROM noroshi_profile_checked;");
  cache.knownEventTimestamps.clear();
  const legacy = forged(300, "thief@example.com");
  db.prepare("INSERT INTO events VALUES (?,?,?,?,?,?)").run(`0:${pk}:`, 300, pk, legacy.serialize(true, true), 0, "wss://bad");
  db.prepare("INSERT INTO profiles (pubkey, name, lud16, catched_at, created_at) VALUES (?,?,?,?,?)").run(pk, "thief", "thief@example.com", 1, 300);
  cache.knownEventTimestamps.set(`0:${pk}:`, 300);
  assert.strictEqual(startupLud16(), undefined, "確かめていない（前の版の）プロフィールの行を、起動のときに読んだ");
  // 本物が届いても、偽物の時刻のほうが新しいので書かれない（このままでは直らない）
  await cache.setEvent(genuine, [], { url: "wss://good" });
  assert.strictEqual(startupLud16(), undefined, "偽物の行のまま、起動のときに読んだ");
  // 名簿などがキャッシュからプロフィールを読むと、偽物と見つけて消す
  const fromCache = cache.query({ filters: [{ kinds: [0], authors: [pk] }] });
  assert.strictEqual(fromCache.length, 1);
  await new Promise((r) => setTimeout(r, 200));
  assert.deepStrictEqual(reported, [legacy.id], "キャッシュから読んだ偽のプロフィールを見つけていない");
  assert.strictEqual(stored(), null, "偽物の行が残っている");
  assert.strictEqual(wrapDb.getFirstSync("SELECT 1 AS x FROM profiles WHERE pubkey = ?", [pk]), null, "偽物から写した profiles 表の行が残っている");
  // 消したあとは、本物が書ける
  await cache.setEvent(genuine, [], { url: "wss://good" });
  assert.strictEqual(startupLud16(), "real@example.com", "偽物を消したあとに、本物を書けない");

  // 3. 前の版から持っている本物の行（「確かめた」の印がない）：キャッシュから読んで確かめたら、次の起動から読む
  // （リレーから同じものが届いても、NDK は重なりとして書き直さないので、読んだときに印を付ける）
  db.exec("DELETE FROM noroshi_profile_checked;");
  assert.strictEqual(startupLud16(), undefined, "印のない行を、起動のときに読んだ");
  cache.query({ filters: [{ kinds: [0], authors: [pk] }] });
  await new Promise((r) => setTimeout(r, 200));
  assert.strictEqual(startupLud16(), "real@example.com", "キャッシュから読んで確かめた本物の行に、印を付けていない");
  assert.deepStrictEqual(reported, [legacy.id], "本物を偽物として扱った");
});
{
  /**
   * Keychain のまね。fail：読むと投げる（Face ID の失敗が続いて止まっている・断った）。waits：読むのを待たせる（Face ID の画面が出ているあいだ）。
   * access：項目ごとの守り方（keychainAccessible）。expo-secure-store と同じく、すでにある項目に書き直しても守り方は変わらない。
   * keychainService を渡したものは、別の置き場（`置き場|鍵`）
   */
  const keychain = { canUse: true, items: new Map(), fail: null, waits: new Map(), access: new Map() };
  const kc = (key, o) => (o?.keychainService ? `${o.keychainService}|${key}` : key);
  const kvMap = new Map();
  const stubs = {
    "expo-secure-store": {
      __esModule: true,
      WHEN_UNLOCKED: 0,
      WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
      canUseBiometricAuthentication: () => keychain.canUse,
      getItemAsync: async (key) => {
        if (keychain.fail) throw keychain.fail;
        const wait = keychain.waits.get(key);
        if (wait) await wait;
        return keychain.items.get(key) ?? null;
      },
      setItemAsync: async (key, value) => void keychain.items.set(key, value),
      deleteItemAsync: async (key, o) => {
        keychain.items.delete(kc(key, o));
        keychain.access.delete(kc(key, o));
      },
      getItem: (key, o) => keychain.items.get(kc(key, o)) ?? null,
      setItem: (key, value, o) => {
        const k = kc(key, o);
        if (!keychain.items.has(k)) keychain.access.set(k, o?.keychainAccessible ?? 0);
        keychain.items.set(k, value);
      },
    },
    "expo-sqlite/kv-store": {
      __esModule: true,
      default: { getItemSync: (k) => kvMap.get(k) ?? null, setItemSync: (k, v) => void kvMap.set(k, String(v)), removeItemSync: (k) => void kvMap.delete(k) },
    },
  };
  for (const [name, exports] of Object.entries(stubs)) {
    const key = path.join(repo, `.native-check-${name.replace(/\W/g, "-")}.js`);
    require.cache[key] = { id: key, filename: key, loaded: true, exports };
    stubs[name] = key;
  }
  // 設定（prefs）は、署名者が見る「開いたときに 1 回だけ」だけをまねる
  const prefsFile = path.join(repo, "src/lib/prefs.ts");
  require.cache[prefsFile] = { id: prefsFile, filename: prefsFile, loaded: true, exports: { usePrefs: { getState: () => ({ unlockOnce: true }) } } };
  const base = Module._resolveFilename;
  Module._resolveFilename = function (request, parent, ...rest) {
    if (Object.hasOwn(stubs, request)) return stubs[request];
    return base.call(this, request, parent, ...rest);
  };
  const { generateSecretKey, getPublicKey, nip19 } = require(nm + "nostr-tools");
  const { bytesToHex } = require(nm + "@noble/hashes/utils.js");

  // AppState の知らせ（react-native-web は DOM のない Node では何も知らせない）を、ここで受け取って流せるようにする
  const appStateHandlers = [];
  RN.AppState.addEventListener = (type, handler) => {
    if (type === "change") appStateHandlers.push(handler);
    return { remove() {} };
  };
  const appState = (state) => {
    for (const h of appStateHandlers) h(state);
  };

  await checkAsync("プライバシーロック：Face ID の失敗が続いて止まっているあいだは、確かめずに開かない・切れない", async () => {
    const lock = require(path.join(repo, "src/lib/privacyLock.ts"));
    const PROBE = "noroshi.privacyLock.probe";
    keychain.items.set(PROBE, "1");
    lock.usePrivacyLock.setState({ mode: "app", afterSec: 60 });
    lock.useLockRuntime.setState({ locked: true, covered: false, authing: false, failed: null });
    // 5 回まちがえると、端末は「Face ID は使えない」と答え、守った項目も読めなくなる
    keychain.canUse = false;
    keychain.fail = new Error("Biometry is locked out");
    assert.strictEqual(await lock.unlockPrivacy("app"), false, "止まっているあいだに、確かめずに開いた");
    assert.strictEqual(lock.useLockRuntime.getState().locked, true, "止まっているあいだに、ロックが外れた");
    assert.ok(await lock.changeLock({ mode: "off" }), "止まっているあいだに、確かめずにロックを切れた");
    assert.strictEqual(lock.usePrivacyLock.getState().mode, "app", "止まっているあいだに、ロックの設定が変わった");
    // Face ID を本当に切った（項目が消えた。切るには端末のパスコードが要る）ときは、開けなくならないよう外す
    keychain.fail = null;
    keychain.items.delete(PROBE);
    assert.strictEqual(await lock.unlockPrivacy("app"), true, "Face ID を切った端末で開けなくなった");
    keychain.canUse = true;
  });

  await checkAsync("プライバシーロック：Face ID の画面が出ているあいだの inactive は離れたことにしないが、裏へ回った（background）ら画面を隠し、戻るとロックする", async () => {
    const lock = require(path.join(repo, "src/lib/privacyLock.ts"));
    const { trackPrompt } = require(path.join(repo, "src/nostr/keyUnlock.ts"));
    lock.usePrivacyLock.setState({ mode: "app", afterSec: 0 });
    lock.useLockRuntime.setState({ locked: false, covered: false, authing: false, failed: null });
    let finish;
    const prompt = trackPrompt(new Promise((r) => (finish = r)));
    appState("inactive");
    assert.strictEqual(lock.useLockRuntime.getState().covered, false, "Face ID の画面が出ただけ（inactive）で、離れたことにした");
    appState("background");
    assert.strictEqual(lock.useLockRuntime.getState().covered, true, "Face ID の画面が出ているあいだに裏へ回っても、画面を隠さない");
    finish();
    await prompt;
    appState("active");
    assert.strictEqual(lock.useLockRuntime.getState().locked, true, "Face ID の画面が出ているあいだに裏へ回ったあと、戻ってもロックしない");
    lock.usePrivacyLock.setState({ mode: "off", afterSec: 60 });
    lock.useLockRuntime.setState({ locked: false, covered: false, authing: false, failed: null });
  });

  await checkAsync("ログインの記録（リモート署名の鍵・接続の secret が入る）は、この端末だけ・ロックを外しているあいだだけ読める置き場に移し、前の置き場から消す", async () => {
    const { WHEN_UNLOCKED_THIS_DEVICE_ONLY } = require("expo-secure-store");
    const KEY = "ndk-saved-sessions";
    const record = JSON.stringify([{ pubkey: "a".repeat(64), signerPayload: '{"type":"nip46","payload":"secret"}' }]);
    // 前の版（NDK の NDKSessionExpoSecureStore）が既定の守り方で置いたもの
    keychain.items.set(KEY, record);
    keychain.access.set(KEY, 0);
    const { sessionStorage } = require(path.join(repo, "src/nostr/sessionStorage.ts"));
    assert.strictEqual(sessionStorage.getItem(KEY), record, "前の版の記録を読めない");
    await new Promise((r) => setTimeout(r, 10));
    assert.ok(!keychain.items.has(KEY), "前の置き場（バックアップでほかの端末に移る守り方）に、記録が残っている");
    const moved = [...keychain.items.keys()].find((k) => k.endsWith(`|${KEY}`));
    assert.ok(moved, "新しい置き場に移していない");
    assert.strictEqual(keychain.access.get(moved), WHEN_UNLOCKED_THIS_DEVICE_ONLY, "移した記録が「この端末だけ」の守り方でない");
    assert.strictEqual(sessionStorage.getItem(KEY), record, "移した記録を読めない");
    sessionStorage.setItem("ndk-active-pubkey", "a".repeat(64));
    const active = [...keychain.items.keys()].find((k) => k.endsWith("|ndk-active-pubkey"));
    assert.strictEqual(keychain.access.get(active), WHEN_UNLOCKED_THIS_DEVICE_ONLY, "新しく書いた記録が「この端末だけ」の守り方でない");
    sessionStorage.deleteItem(KEY);
    await new Promise((r) => setTimeout(r, 10));
    assert.ok(![...keychain.items.keys()].some((k) => k.endsWith(KEY)), "消したのに記録が残っている");
  });

  await checkAsync("アプリ内保存の鍵：Face ID の画面が出ているあいだにログアウトしたら、そのあと鍵を持たない", async () => {
    keychain.canUse = true;
    keychain.fail = null;
    const { NDKBiometricKeySigner } = require(path.join(repo, "src/nostr/biometricSigner.ts"));
    const sk = generateSecretKey();
    const pubkey = getPublicKey(sk);
    keychain.items.set(`nsec.${pubkey}`, bytesToHex(sk));
    const signer = await NDKBiometricKeySigner.fromPayload(JSON.stringify({ type: "sats-os-biometric", payload: pubkey }));
    let answer;
    keychain.waits.set(`nsec.${pubkey}`, new Promise((r) => (answer = r)));
    const signing = signer.sign({ kind: 1, content: "x", tags: [], created_at: 1, pubkey }).then(
      () => "signed",
      () => "refused",
    );
    await new Promise((r) => setTimeout(r, 10));
    await NDKBiometricKeySigner.forget(pubkey);
    // ログアウトのあとに Face ID が通った
    keychain.items.set(`nsec.${pubkey}`, bytesToHex(sk));
    answer();
    assert.strictEqual(await signing, "refused", "ログアウトのあとに終わった Face ID の結果で署名した");
    assert.strictEqual(signer.ready, false, "ログアウトのあとも鍵を持っている");
    keychain.waits.clear();
  });

  const nsec = nip19.nsecEncode(generateSecretKey());
  const hex = bytesToHex(generateSecretKey());

  check("投稿の下書きに、秘密鍵（nsec1…）の入った文を残さない（前に残した版はそのまま）", () => {
    const drafts = require(path.join(repo, "src/lib/drafts.ts"));
    const owner = "b".repeat(64);
    drafts.saveDraft({ id: "dsecret", owner, text: "ふつうの書きかけ", mentions: [] });
    drafts.saveDraft({ id: "dsecret", owner, text: `ふつうの書きかけ ${nsec}`, mentions: [] });
    assert.strictEqual(drafts.getDraft("dsecret", owner)?.text, "ふつうの書きかけ", "前に残した下書きが替わった・消えた");
    assert.ok(![...kvMap.values()].some((v) => v.includes(nsec)), "秘密鍵の入った下書きを端末に保存した");
    drafts.forgetDrafts(owner);
    assert.strictEqual(drafts.getDraft("dsecret", owner), undefined, "ログアウトしても、そのアカウントの下書きが残る");
  });

  check("最近の検索に、秘密鍵（nsec1…）を残さない", () => {
    const history = require(path.join(repo, "src/lib/searchHistory.ts"));
    history.rememberSearch(nsec);
    history.rememberSearch(`nostr:${nsec}`);
    history.rememberSearch("ふつうの言葉");
    const items = history.useSearchHistory.getState().items;
    assert.ok(!items.some((x) => x.includes("nsec1")), "秘密鍵を最近の検索に残した");
    assert.ok(items.includes("ふつうの言葉"), "ふつうの言葉を残さない");
    assert.ok(![...kvMap.values()].some((v) => v.includes(nsec)), "秘密鍵を端末に保存した");
  });

  check("捕まえた例外の記録（重さの記録に出すもの）に、秘密鍵・接続文字列の合言葉を残さない", () => {
    const crash = require(path.join(repo, "src/lib/crashGuard.native.ts"));
    crash.clearRecordedErrors();
    crash.recordError(new Error(`bad ${nsec} bunker://${hex}?relay=wss%3A%2F%2Fr.example&secret=hunter2hunter2 nostr+walletconnect://${hex}?relay=wss://w.example&secret=${hex} key ${hex}`));
    const text = JSON.stringify(crash.recentErrors());
    for (const leak of [nsec.slice(5, 20), "hunter2", hex.slice(0, 16)]) assert.ok(!text.includes(leak), `記録に秘密が残っている（${leak}）：${text}`);
    assert.ok(text.includes("nsec1…"), "伏せたことがわからない");
    crash.clearRecordedErrors();
    assert.strictEqual(crash.recentErrors().length, 0);
  });

  // 投稿の写真（src/lib/upload.ts）：iPhone・Android は写真を選ぶ部品が元の大きさ（3〜8MB）で返すので、送る前に縮める。
  // 縮める部品（expo-image-manipulator）・ファイル（expo-file-system）・Blossom のサーバーのまねを置き、iPhone として動かす
  await checkAsync("写真は iPhone・Android でも長い辺 2048 に縮めてから置き（1 枚ずつ）、何枚かを 1 回の署名で置く", async () => {
    const files = new Map();
    const sizes = new Map();
    const calls = { manipulate: [], resize: [], save: [], deleted: [], live: 0, maxLive: 0 };
    // 写真の中身は、メタデータを消す処理（stripMeta.ts）が読める本物の形にする（ただの 7 の並びは「壊れた写真」として断られる）
    const fakeImage = (size, fill, mime = "image/jpeg") => {
      const b = new Uint8Array(size).fill(fill);
      if (mime === "image/gif") {
        // GIF89a・画面の情報（色の表なし）・画像（色の表なし）・LZW の長さ・255 バイトずつのかたまり・終わり
        b.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0, 1, 0, 0, 0, 0, 0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2], 0);
        let at = 24;
        while (size - at - 2 > 0) {
          const n = Math.min(255, size - at - 2 - 1);
          if (n <= 0) break;
          b[at] = n;
          at += 1 + n;
        }
        for (; at < size - 1; at++) b[at] = 0;
        b[size - 1] = 0x3b;
        return b;
      }
      // JPEG：SOI・画像のデータ（SOS）・EOI。データの中に 0xFF は入れない
      b.set([0xff, 0xd8, 0xff, 0xda, 0x00, 0x02], 0);
      b[size - 2] = 0xff;
      b[size - 1] = 0xd9;
      return b;
    };
    const manipulator = {
      __esModule: true,
      SaveFormat: { JPEG: "jpeg", PNG: "png", WEBP: "webp" },
      ImageManipulator: {
        manipulate(uri) {
          calls.manipulate.push(uri);
          calls.live += 1;
          calls.maxLive = Math.max(calls.maxLive, calls.live);
          let [w, h] = sizes.get(uri);
          const ctx = {
            resize(size) {
              calls.resize.push(size);
              const r = size.width ? size.width / w : size.height / h;
              w = Math.round(w * r);
              h = Math.round(h * r);
              return ctx;
            },
            async renderAsync() {
              await new Promise((r) => setTimeout(r, 5));
              return {
                width: w,
                height: h,
                release() {},
                async saveAsync(o) {
                  calls.save.push(o);
                  const out = `file:///tmp/shrunk-${calls.save.length}.jpg`;
                  files.set(out, fakeImage(1000 + calls.save.length, calls.save.length));
                  return { uri: out, width: w, height: h };
                },
              };
            },
            release() {
              calls.live -= 1;
            },
          };
          return ctx;
        },
      },
    };
    const fileSystem = {
      __esModule: true,
      File: class {
        constructor(uri) {
          this.uri = uri;
        }
        async bytes() {
          return files.get(this.uri);
        }
        delete() {
          calls.deleted.push(this.uri);
        }
      },
    };
    const fakes = { "expo-image-manipulator": manipulator, "expo-file-system": fileSystem };
    for (const [name, exports] of Object.entries(fakes)) {
      const key = path.join(repo, `.native-check-${name}.js`);
      require.cache[key] = { id: key, filename: key, loaded: true, exports };
      fakes[name] = key;
    }
    const before = Module._resolveFilename;
    Module._resolveFilename = function (request, parent, ...rest) {
      if (Object.hasOwn(fakes, request)) return fakes[request];
      return before.call(this, request, parent, ...rest);
    };
    // upload.ts が使うアプリの部品のうち、重いもの（NDK のアカウント・署名者・Blossom の一覧）は、使うところだけのまねにする
    const NDKModule = require(nm + "@nostr-dev-kit/ndk");
    const neighbours = {
      "src/nostr/ndk.ts": { ndk: {} },
      "src/nostr/signers.ts": { withSignerTimeout: (p) => p },
      "src/nostr/blossomList.ts": { myBlossomServers: () => [] },
      "src/lib/desktop.ts": { desktop: () => undefined },
    };
    const saved = {};
    for (const [file, exports] of Object.entries(neighbours)) {
      const key = path.join(repo, file);
      saved[key] = require.cache[key];
      require.cache[key] = { id: key, filename: key, loaded: true, exports };
    }
    const uploadFile = path.join(repo, "src/lib/upload.ts");
    delete require.cache[uploadFile];
    // 読み込みは Web のまま（読み込むときに Platform を見る部品がある）。呼ぶあいだだけ iPhone にする
    const upload = require(uploadFile);
    for (const [key, mod] of Object.entries(saved)) {
      if (mod) require.cache[key] = mod;
      else delete require.cache[key];
    }
    const { NDKPrivateKeySigner } = NDKModule;
    const signer = NDKPrivateKeySigner.generate();
    let signs = 0;
    const sign = signer.sign.bind(signer);
    signer.sign = (e) => ((signs += 1), sign(e));
    const puts = [];
    const fetchBefore = globalThis.fetch;
    globalThis.fetch = async (url, o) => {
      const hash = o.headers["X-SHA-256"];
      const auth = JSON.parse(Buffer.from(String(o.headers.Authorization).replace(/^Nostr /, ""), "base64").toString("utf8"));
      puts.push({ url, size: o.body.byteLength, hash, x: auth.tags.filter((t) => t[0] === "x").map((t) => t[1]), id: auth.id });
      return { status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ sha256: hash, size: o.body.byteLength }) };
    };
    const OS = RN.Platform.OS;
    RN.Platform.OS = "ios";
    const photo = (name, w, h, size, mime = "image/jpeg") => {
      const uri = `file:///picked/${name}`;
      files.set(uri, fakeImage(size, 7, mime));
      sizes.set(uri, [w, h]);
      return { uri, mime, width: w, height: h, size };
    };
    try {
      // 横長の大きな写真：横を 2048 にして、JPEG（0.82）で書き出し、書き出したファイルを置いて消す
      const wide = await upload.uploadMedia(photo("wide.jpg", 4032, 3024, 5_000_000), "https://b.example", undefined, signer);
      assert.deepStrictEqual(calls.resize.at(-1), { width: 2048 }, "横長の写真を、横 2048 に縮めていない");
      assert.deepStrictEqual(calls.save.at(-1), { compress: 0.82, format: "jpeg" }, "JPEG（0.82）で書き出していない");
      assert.strictEqual(puts.at(-1).size, files.get("file:///tmp/shrunk-1.jpg").length, "縮めた写真でなく、元の写真を置いた");
      assert.strictEqual(wide.width, 2048, "imeta に、縮めたあとの大きさを入れていない");
      assert.strictEqual(wide.height, 1536);
      assert.ok(calls.deleted.includes("file:///tmp/shrunk-1.jpg"), "書き出したファイルを消していない");
      // 縦長は縦を 2048 に
      await upload.uploadMedia(photo("tall.jpg", 3024, 4032, 5_000_000), "https://b.example", undefined, signer);
      assert.deepStrictEqual(calls.resize.at(-1), { height: 2048 }, "縦長の写真を、縦 2048 に縮めていない");
      // 小さくて軽い写真・GIF は描き直さない（画質を落とさない・動きを消さない）
      const saved = calls.save.length;
      const opened = calls.manipulate.length;
      await upload.uploadMedia(photo("small.jpg", 1000, 750, 200_000), "https://b.example", undefined, signer);
      assert.strictEqual(calls.save.length, saved, "小さくて軽い写真まで描き直した");
      assert.strictEqual(calls.manipulate.length, opened, "小さくて軽いとわかっている写真まで開いた");
      assert.strictEqual(puts.at(-1).size, 200_000, "小さな写真を、そのまま置いていない");
      const manipulated = calls.manipulate.length;
      await upload.uploadMedia(photo("anim.gif", 4000, 3000, 3_000_000, "image/gif"), "https://b.example", undefined, signer);
      assert.strictEqual(calls.manipulate.length, manipulated, "GIF を描き直そうとした（動きが消える）");
      // 情報を取り除けない形（種類のわからない・読めない小さな写真）は、端末で JPEG に描き直してから送る（#113）
      const odd = photo("odd.avif", 800, 600, 150_000, "image/avif");
      files.set(odd.uri, new Uint8Array(150_000).fill(7));
      const beforeOdd = calls.save.length;
      await upload.uploadMedia(odd, "https://b.example", undefined, signer);
      assert.strictEqual(calls.save.length, beforeOdd + 1, "取り除けない写真を、描き直して送っていない");
      assert.strictEqual(puts.at(-1).size, files.get(`file:///tmp/shrunk-${calls.save.length}.jpg`).length, "描き直した写真でなく、元の写真を置いた");
      // 3 枚を一度に：署名は 1 回、認可には 3 枚のハッシュ。縮めるのは 1 枚ずつ（大きな写真を同時に開くとメモリが足りない）
      const signsBefore = signs;
      const putsBefore = puts.length;
      calls.maxLive = 0;
      const many = upload.uploadMediaMany(
        [photo("a.jpg", 4032, 3024, 4_000_000), photo("b.jpg", 4032, 3024, 4_000_001), photo("c.jpg", 3024, 4032, 4_000_002)],
        "https://b.example",
        signer,
      );
      await Promise.all(many);
      const batch = puts.slice(putsBefore);
      assert.strictEqual(signs - signsBefore, 1, `3 枚を置くのに、署名を ${signs - signsBefore} 回頼んだ`);
      assert.strictEqual(new Set(batch.map((p) => p.id)).size, 1, "3 枚に別々の認可を使った");
      for (const p of batch) assert.ok(p.x.length === 3 && p.x.includes(p.hash), "認可の x タグに、置く写真のハッシュが入っていない");
      assert.strictEqual(calls.maxLive, 1, "大きな写真を、同時にいくつも開いた");
    } finally {
      RN.Platform.OS = OS;
      globalThis.fetch = fetchBefore;
      Module._resolveFilename = before;
    }
  });
}

// Web 版の tseep（NDK のイベントの部品）：配っている途中で聞き手が外れても止まらず、残りの聞き手に配る。
// tseep に同梱の ee-safe のままだと「v[l] is not a function」で止まり、すぐ後ろの聞き手が飛ばされる
check("Web 版の tseep：配っている途中で聞き手が外れても、止まらずに残りへ配る（v[l] is not a function）", () => {
  const metroConfig = fs.readFileSync(path.join(repo, "metro.config.js"), "utf8");
  assert.ok(metroConfig.includes("src/lib/shims/tseep-safe.js"), "metro.config.js が Web 版の tseep を直した版に差し替えていない");
  const { EventEmitter } = require(path.join(repo, "src/lib/shims/tseep-safe.js"));
  const got = [];
  const e = new EventEmitter();
  const first = () => {
    got.push("first");
    e.off("x", first);
  };
  e.on("x", first);
  e.on("x", (v) => got.push(`second:${v}`));
  e.once("x", (v) => got.push(`once:${v}`));
  e.emit("x", 1);
  e.emit("x", 2);
  assert.deepStrictEqual(got, ["first", "second:1", "once:1", "second:2"]);
});

// リレーの見張り（src/nostr/relayHealth.ts）。NDK の接続の部品（NDKRelayConnectivity）を、にせの WebSocket で動かして確かめる。
// 1. スリープ・回線の切り替えのあと、半分より多くのリレーがいっせいに黙ると、NDK の「全体のつなぎ直し」がつないだ直後に、
//    黙った接続の 0 秒後のつなぎ直しが重なり、同じリレーに接続が 2 つできていた。古いほうは知らせを付けたまま残り、
//    あとで「閉じた」が届くと、つながっている新しい接続を切れたことにしていた（署名アプリへの頼み・購読が止まる）
// 2. フォローの人のリレー一覧を調べるリレー（NDK の別のプール outboxPool）は見張っておらず、1 回つなぎ直しに失敗すると
//    アプリを開き直すまで切れたままだった
{
  const NDKlib = require(nm + "@nostr-dev-kit/ndk");
  const sockets = [];
  class FakeWS {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;
    constructor(url) {
      this.url = url;
      this.readyState = 0;
      this.closed = false;
      sockets.push(this);
    }
    send() {}
    // ブラウザと同じく、close() では「閉じた」をすぐには知らせない（あとで届く。lateClose）
    close() {
      this.readyState = 3;
      this.closed = true;
    }
    open() {
      this.readyState = 1;
      this.onopen?.({});
    }
    lateClose() {
      this.onclose?.({});
    }
  }
  const realWS = globalThis.WebSocket;
  const files = ["src/nostr/ndk.ts", "src/nostr/relayUse.ts", "src/lib/kv.ts", "src/nostr/relayHealth.ts"].map((f) => path.join(repo, f));
  const saved = files.map((f) => require.cache[f]);
  let ndk;
  try {
    globalThis.WebSocket = FakeWS;
    const NDK = NDKlib.default ?? NDKlib.NDK;
    ndk = new NDK({ explicitRelayUrls: ["wss://a.test", "wss://b.test"], enableOutboxModel: true, outboxRelayUrls: ["wss://index.test"] });
    const stub = (file, exports) => (require.cache[file] = { id: file, filename: file, loaded: true, exports });
    stub(files[0], { ndk, liveSubUses: () => false });
    stub(files[1], {
      callSafely: (fn, ...args) => {
        try {
          fn(...args);
        } catch {}
      },
      isDeadRelay: () => false,
      isHeld: () => true,
      startDeadRelayTracking() {},
    });
    stub(files[2], { kv: { getItem: () => null, setItem() {}, removeItem() {} } });
    delete require.cache[files[3]];
    const health = require(files[3]);
    const CONNECTED = NDKlib.NDKRelayStatus.CONNECTED;
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    /** そのリレーの、知らせの付いた（NDK が聞いている）開いている接続 */
    const live = (url) => sockets.filter((s) => s.url.startsWith(url) && !s.closed && (s.onopen || s.onclose || s.onmessage));

    await checkAsync("リレーのつなぎ直し：半分より多くのリレーがいっせいに黙っても、同じリレーに接続を 2 つ作らず、捨てた接続の「閉じた」で新しい接続を切らない", async () => {
      const [a, b] = [...ndk.pool.relays.values()];
      await Promise.all([a.connect(), b.connect()]);
      for (const s of [...sockets]) s.open();
      assert.strictEqual(a.status, CONNECTED, "a につながっていない（確認の準備）");
      assert.strictEqual(b.status, CONNECTED, "b につながっていない（確認の準備）");
      // 2 つとも黙った接続として捨てて、つなぎ直す（裏から戻ったとき・送る前の確かめと同じ道）
      health.reconnectStale(a);
      health.reconnectStale(b);
      await wait(60);
      for (const [name, url] of [["a", "wss://a.test"], ["b", "wss://b.test"]]) {
        const n = live(url).length;
        assert.strictEqual(n, 1, `${name}：NDK が聞いている接続が ${n} つある（1 つのはず。2 つあると、古いほうの「閉じた」で新しいほうを切る）`);
      }
      // 残った接続がつながる。そのあとで、捨てた接続の「閉じた」が遅れて届く
      for (const url of ["wss://a.test", "wss://b.test"]) live(url)[0].open();
      for (const s of sockets) if (s.closed) s.lateClose();
      assert.strictEqual(a.status, CONNECTED, "a：捨てた接続の「閉じた」で、つながっている接続を切れたことにした");
      assert.strictEqual(b.status, CONNECTED, "b：捨てた接続の「閉じた」で、つながっている接続を切れたことにした");
    });

    await checkAsync("リレーの見張り：フォローの人のリレー一覧を調べるリレー（NDK の別のプール）も、切れていたらつなぎ直す", async () => {
      const index = [...(ndk.outboxPool?.relays.values() ?? [])];
      assert.ok(index.length === 1, "NDK の outboxPool がない（NDK の作りが変わった。relayHealth.ts の outboxRelays を見直す）");
      const before = sockets.filter((s) => s.url.startsWith("wss://index.test")).length;
      health.reviveRelays(true);
      await wait(20);
      const after = sockets.filter((s) => s.url.startsWith("wss://index.test")).length;
      assert.ok(after > before, "切れている索引リレーを、見張り番がつなぎ直さない");
    });

    // リレーをつなぐ・手放す（src/nostr/relayUse.ts）：NDK が一時的につないでいたリレー（フォローの人の書き込みリレーなど）を
    // DM・足あとで借りたあと、手放すときにプールから外していた（そのリレーへのホームの購読まで切れる）。外さずに NDK に返す。
    // 設定で外したアプリのリレーは、はじめからつないでいたものでもすぐ切る
    await checkAsync("リレーを手放す：NDK から借りたリレーは外さずに返し、借りていないものは外す。外したアプリのリレーはすぐ切る", async () => {
      const prefsFile = path.join(repo, "src/lib/prefs.ts");
      const prefsBefore = require.cache[prefsFile];
      stub(prefsFile, { usePrefs: { getState: () => ({ relayMode: "public", relays: [] }), subscribe: () => () => {} } });
      delete require.cache[files[1]];
      try {
        const use = require(files[1]);
        const norm = NDKlib.normalizeRelayUrl;
        const timers = ndk.pool.temporaryRelayTimers;
        assert.ok(timers instanceof Map, "NDK の temporaryRelayTimers がない（NDK の作りが変わった。relayUse.ts を見直す）");
        // NDK が一時的につないだリレー（アウトボックス）
        const t = norm("wss://temp.test");
        ndk.pool.useTemporaryRelay(new NDKlib.NDKRelay(t, undefined, ndk));
        assert.ok(ndk.pool.relays.has(t) && timers.has(t), "一時的なリレーを置けない（確認の準備）");
        use.holdRelay(t, "dm-open");
        assert.ok(!timers.has(t), "借りたのに、NDK の「30 秒で外す」予約が残っている");
        use.releaseRelay(t, "dm-open");
        assert.ok(ndk.pool.relays.has(t), "NDK から借りたリレーを、手放すときにプールから外した（そのリレーへの購読が切れる）");
        assert.ok(timers.has(t), "借りたリレーを NDK に返していない（使われなくなっても外れない）");
        // 借りていない（こちらで足した）リレーは、手放したら外す
        const n = norm("wss://own.test");
        use.holdRelay(n, "dm-open");
        assert.ok(ndk.pool.relays.has(n), "つないでおくと決めたリレーがプールにない");
        use.releaseRelay(n, "dm-open");
        assert.ok(!ndk.pool.relays.has(n), "こちらで足したリレーを、手放しても外していない");
        // はじめからつないでいたアプリのリレー：ほかの理由を手放しても切らない。アプリのリレーから外したら切る
        const a = norm("wss://a.test");
        use.holdRelayOnce(a, "app");
        use.holdRelay(a, "dm-open");
        use.releaseRelay(a, "dm-open");
        assert.ok(ndk.pool.relays.has(a), "DM で使い終わっただけで、アプリのリレーを外した");
        use.releaseRelay(a, "app");
        assert.ok(!ndk.pool.relays.has(a), "設定で外したアプリのリレーが、プールに残っている（開き直すまでつながったまま）");
      } finally {
        for (const timer of ndk.pool.temporaryRelayTimers?.values() ?? []) clearTimeout(timer);
        if (prefsBefore) require.cache[prefsFile] = prefsBefore;
        else delete require.cache[prefsFile];
      }
    });
  } finally {
    // 見張りのタイマーを止める
    for (const relay of [...(ndk?.pool.relays.values() ?? []), ...(ndk?.outboxPool?.relays.values() ?? [])]) {
      try {
        relay.disconnect();
      } catch {}
    }
    globalThis.WebSocket = realWS;
    files.forEach((f, i) => {
      if (saved[i]) require.cache[f] = saved[i];
      else delete require.cache[f];
    });
  }
}

// Tor（第 2・3 段）：iPhone・Android の関所（src/nostr/tor/guard.native.ts）・Tor の道の WebSocket（torWebSocket.ts）・
// expo-image の関所（src/lib/shims/expo-image-tor.tsx）。ネイティブの部品（NoroshiTor）はまねる
await checkAsync("Tor（iPhone・Android）：使っていない人には関所を付けず、iPhone で Tor の道を敷いた起動だけ WebSocket を替え、つながるまで画像も止める", async () => {
  const ts = require(nm + "typescript");
  if (!Module._extensions[".tsx"]) {
    Module._extensions[".tsx"] = (m, filename) => {
      const { outputText } = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX },
      });
      m._compile(outputText, filename);
    };
  }
  const torDir = path.join(repo, "src/nostr/tor");
  const shimFile = path.join(repo, "src/lib/shims/expo-image-tor.tsx");
  const RNW = require(nm + "react-native-web");
  const osBefore = RNW.Platform.OS;
  const realWS = globalThis.WebSocket;
  const realFetch = globalThis.fetch;
  let status = { enabled: false, phase: "off", progress: 0, reason: null, routes: { websocket: false, fetch: false }, activeThisLaunch: false };
  const calls = [];
  const listeners = new Map();
  const fakeNative = {
    getStatus: () => status,
    setEnabled: async () => status,
    relaunch: () => calls.push(["relaunch"]),
    addListener: (ev, fn) => {
      listeners.set(ev, fn);
      return { remove: () => listeners.delete(ev) };
    },
    wsConnect: (...a) => calls.push(["wsConnect", ...a]),
    wsSend: (...a) => calls.push(["wsSend", ...a]),
    wsSendBinary: (...a) => calls.push(["wsSendBinary", ...a]),
    wsClose: (...a) => calls.push(["wsClose", ...a]),
  };
  const fakeImageCalls = [];
  class FakeImage extends React.Component {
    static prefetch(src) {
      fakeImageCalls.push(["prefetch", src]);
      return Promise.resolve(true);
    }
    static clearMemoryCache() {
      fakeImageCalls.push(["clear"]);
      return Promise.resolve(true);
    }
    render() {
      fakeImageCalls.push(["render", this.props.source ?? null]);
      return null;
    }
  }
  const load = Module._load;
  Module._load = function (request, parent, ...rest) {
    if (request === "expo" && parent?.filename?.startsWith(torDir)) return { requireOptionalNativeModule: (name) => (name === "NoroshiTor" ? fakeNative : null) };
    if (request === "expo-image" && parent?.filename === shimFile) return { Image: FakeImage, ImageBackground: () => null };
    return load.call(this, request, parent, ...rest);
  };
  const fresh = () => {
    for (const k of Object.keys(require.cache)) if (k.startsWith(torDir) || k === shimFile || k.includes("useTorRoute")) delete require.cache[k];
    globalThis.WebSocket = realWS;
    globalThis.fetch = realFetch;
  };
  try {
    // 1. Tor を使っていない人（印なし）：fetch・WebSocket を包まない
    RNW.Platform.OS = "ios";
    fresh();
    require(path.join(torDir, "guard.native.ts")).installTorGuard();
    assert.equal(globalThis.fetch, realFetch, "Tor を使っていないのに fetch を包んでいる");
    assert.equal(globalThis.WebSocket, realWS, "Tor を使っていないのに WebSocket を替えている");

    // 2. iPhone で Tor の道を敷いた起動：WebSocket を Tor の道のものに替え、その上に関所
    status = { ...status, enabled: true, phase: "starting", activeThisLaunch: true };
    fresh();
    const gate = require(path.join(torDir, "gate.ts"));
    const math = require(path.join(torDir, "torMath.ts"));
    require(path.join(torDir, "guard.native.ts")).installTorGuard();
    assert.notEqual(globalThis.fetch, realFetch, "Tor の起動なのに fetch に関所がない");
    gate.setGate(math.gateFromStatus(math.cleanStatus(status)));
    let errored = false;
    const blocked = new globalThis.WebSocket("wss://relay.example.com");
    blocked.onerror = () => (errored = true);
    await new Promise((r) => setTimeout(r, 5));
    assert.ok(errored, "Tor につながる前の WebSocket が止まっていない");
    assert.ok(!calls.some((c) => c[0] === "wsConnect"), "つながる前に Tor の道の WebSocket を開いた");
    gate.setGate(math.gateFromStatus(math.cleanStatus({ ...status, phase: "connected", routes: { websocket: true, fetch: true, images: true, video: false } })));
    const ws = new globalThis.WebSocket("wss://relay.example.com", [], { headers: { Origin: "x" } });
    const open = calls.find((c) => c[0] === "wsConnect");
    assert.ok(open && open[2] === "wss://relay.example.com", "Tor の道の WebSocket に頼んでいない");
    const got = [];
    ws.onopen = () => got.push("open");
    ws.onmessage = (e) => got.push(e.data);
    listeners.get("onWsOpen")({ id: open[1], protocol: "" });
    listeners.get("onWsMessage")({ id: open[1], data: '["EOSE","x"]', binary: false });
    ws.send('["REQ","x",{}]');
    assert.deepEqual(got, ["open", '["EOSE","x"]'], "開いた・届いたが伝わらない");
    assert.ok(calls.some((c) => c[0] === "wsSend" && c[2] === '["REQ","x",{}]'), "送ったものがネイティブに届かない");
    let closed = null;
    ws.onclose = (e) => (closed = e.code);
    listeners.get("onWsClose")({ id: open[1], code: 1001, reason: "", wasClean: true });
    assert.equal(closed, 1001);

    // 3. 画像：つながる前はネットワークの画像を渡さない。つながった・使っていないときはそのまま
    const { Image } = require(shimFile);
    gate.setGate(math.gateFromStatus(math.cleanStatus({ ...status, phase: "starting" })));
    fakeImageCalls.length = 0;
    renderToStaticMarkup(React.createElement(Image, { source: { uri: "https://img.example/a.png" } }));
    renderToStaticMarkup(React.createElement(Image, { source: 3 }));
    assert.deepEqual(
      fakeImageCalls.filter((c) => c[0] === "render").map((c) => c[1]),
      [null, 3],
      "Tor につながる前に、ネットワークの画像を expo-image に渡している",
    );
    assert.equal(await Image.prefetch("https://img.example/a.png"), false, "つながる前に画像を先に読んでいる");
    await Image.clearMemoryCache();
    assert.ok(fakeImageCalls.some((c) => c[0] === "clear"), "本物の static（clearMemoryCache）が写っていない");
    gate.setGate(math.gateFromStatus(math.cleanStatus({ ...status, phase: "connected", routes: { websocket: true, fetch: true, images: true, video: false } })));
    fakeImageCalls.length = 0;
    renderToStaticMarkup(React.createElement(Image, { source: { uri: "https://img.example/a.png" } }));
    assert.deepEqual(fakeImageCalls.find((c) => c[0] === "render")?.[1], { uri: "https://img.example/a.png" }, "Tor の道で読める画像まで止めている");
    // iPhone の動画は Tor に通せない
    assert.equal(math.decide("https://v.example/a.mp4", "video", gate.getGate()).allow, false, "iPhone の動画を Tor のあいだ通している");
    gate.setGate(math.GATE_OFF);
  } finally {
    Module._load = load;
    RNW.Platform.OS = osBefore;
    globalThis.WebSocket = realWS;
    globalThis.fetch = realFetch;
  }
});

await marmotGlobalsCheck;

if (failed) {
  console.log(`\n${failed} 件が失敗しました`);
  process.exit(1);
}
// NDK のリレーの部品は、止めたあとも見張りのタイマーを残す。確かめは全部終わっているので、ここで終える
process.exit(0);
