// iPhone・Android でだけ違う動きをするところを、Node で確かめる（npm run check:native）。iPhone で確かめられない作業環境のためのもの。
//
// 1. NativeWind（react-native-css-interop の native の作り）で、Pressable の関数の style が消えずに届くか。
//    あわせて、長押しが決まった瞬間に震わせる手直し（setLongPressFeel・quietLongPress）が効いているか。
//    native の部品の代わりに react-native-web を読み込ませ、NativeWind の native の包み（native/api）と
//    src/lib/pressableStyleFix.native.ts を、アプリと同じ順で読む。NativeWind を上げたら通す。
//    `--without-fix` を付けると直しを読まずに確かめる（直す前の形で失敗することを見る）
// 2. iPhone・Android の JavaScript にない・違う動きをするもの（new URL・AbortSignal.timeout・redirect: "error"）を src で使っていないか。
//    一覧の行の押す動き（pressFx.tsx）が、部品ごとの Reanimated になっていないか。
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

const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, ...rest) {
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
  { re: /AbortSignal\.(timeout|any|abort)\b|throwIfAborted/, why: "iPhone・Android の AbortSignal（abort-controller）にない。lib/safeFetch.ts の timeoutSignal を使う" },
  { re: /redirect:\s*"error"/, why: "iPhone・Android の fetch は redirect の指定を読まずに転送をたどる。lib/safeFetch.ts の fetchNoRedirect を使う", except: ["src/lib/safeFetch.ts"] },
];
check("iPhone・Android で違う動きをするもの（new URL・AbortSignal.timeout・redirect）を src で使っていない", () => {
  const hits = [];
  for (const { file, code } of sourceFiles())
    for (const f of FORBIDDEN) if (!f.except?.includes(file) && f.re.test(code)) hits.push(`${file}：${f.why}`);
  assert.deepStrictEqual(hits, []);
});

// 一覧の行に何十と並ぶ押す動き（沈む・塗る）を、iPhone・Android で Reanimated にしない（10-63 章）。
// useAnimatedStyle は部品ごとに UI のスレッドへ見張り役を置くので、行が出るたびに重くなっていた
check("一覧の行の押す動き（pressFx.tsx）は Reanimated の部品ごとの動きを使わない", () => {
  const { code } = sourceFiles().find((f) => f.file === "src/components/pressFx.tsx");
  assert.ok(!/useAnimatedStyle|useSharedValue|Animated\.View[^]*from "react-native-reanimated"/.test(code), "pressFx.tsx が Reanimated の動きを使っている");
  assert.ok(/useNativeDriver: true/.test(code), "pressFx.tsx が画面の側で動かしていない（useNativeDriver）");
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
{
  /** Keychain のまね。fail：読むと投げる（Face ID の失敗が続いて止まっている・断った）。waits：読むのを待たせる（Face ID の画面が出ているあいだ） */
  const keychain = { canUse: true, items: new Map(), fail: null, waits: new Map() };
  const kvMap = new Map();
  const stubs = {
    "expo-secure-store": {
      __esModule: true,
      WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
      canUseBiometricAuthentication: () => keychain.canUse,
      getItemAsync: async (key) => {
        if (keychain.fail) throw keychain.fail;
        const wait = keychain.waits.get(key);
        if (wait) await wait;
        return keychain.items.get(key) ?? null;
      },
      setItemAsync: async (key, value) => void keychain.items.set(key, value),
      deleteItemAsync: async (key) => void keychain.items.delete(key),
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
}

if (failed) {
  console.log(`\n${failed} 件が失敗しました`);
  process.exit(1);
}
