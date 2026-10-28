// iPhone・Android の NativeWind（react-native-css-interop の native の作り）で、Pressable の関数の style が
// 消えずに届くかを Node で確かめる（npm run check:native）。iPhone で確かめられない作業環境のためのもの。
//
// native の部品の代わりに react-native-web を読み込ませ、NativeWind の native の包み（native/api）と
// src/lib/pressableStyleFix.native.ts を、アプリと同じ順で読む。NativeWind を上げたら通す。
// `--without-fix` を付けると直しを読まずに確かめる（直す前の形で失敗することを見る）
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

if (failed) {
  console.log(`\n${failed} 件が失敗しました`);
  process.exit(1);
}
