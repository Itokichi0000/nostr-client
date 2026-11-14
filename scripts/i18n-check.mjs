#!/usr/bin/env node
// 画面の言葉（src/i18n）の確かめ。
//   1. t()・say() に渡していない日本語の文が src に残っていないか（英語の画面で日本語が出てしまう）
//   2. t("…")・say("…") の鍵に、英語の訳があるか
//   3. 訳の {name} が、鍵の {name} と同じか
//   4. 同じ鍵が 2 つの辞書のファイルにないか
// 使い方：node scripts/i18n-check.mjs [--list] [--only=パスの一部] [--max=件数]
//   --list：残っている文を全部出す（なしは、ファイルごとの数だけ）
// 日本語のまま残してよいもの：
//   - そのファイルのいちばん上に「i18n-ignore-file」と書いたコメント（日本語の言葉の表・正規表現など、画面に出さない日本語）
//   - その行か 1 つ上の行に「i18n-ignore」と書いたコメント（日本語の投稿を見分ける言葉など）
//   - コメント・import・型・console・テストのための id（testID）・正規表現
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const SRC = path.join(ROOT, "src");
const args = process.argv.slice(2);
const LIST = args.includes("--list");
const ONLY = args.find((a) => a.startsWith("--only="))?.slice(7);
const MAX = Number(args.find((a) => a.startsWith("--max="))?.slice(6) ?? "0");
const JP = /[぀-ヿ㐀-鿿！-｠]/;
/** 文を渡してよい関数（日本語の文を鍵にする） */
const CALLEES = new Set(["t", "say", "sayIn", "s", "tr"]);
/** 1 つ目に場面、2 つ目に日本語の文を渡す関数（tc("dm", "取り消す")） */
const CONTEXT_CALLEES = new Set(["tc"]);

function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.d\.ts$/.test(name)) out.push(p);
  }
  return out;
}

const files = walk(SRC).filter((f) => !f.startsWith(path.join(SRC, "i18n")));

// ── 辞書を読む（en/*.ts の鍵と訳。訳が関数のものは鍵だけ）
const dictDir = path.join(SRC, "i18n", "en");
const dict = new Map(); // 鍵 → { file, value(string|null) }
const dupes = [];
for (const f of fs.readdirSync(dictDir).filter((n) => n.endsWith(".ts") && n !== "index.ts")) {
  const text = fs.readFileSync(path.join(dictDir, f), "utf8");
  const sf = ts.createSourceFile(f, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const visit = (node) => {
    if (ts.isObjectLiteralExpression(node)) {
      for (const prop of node.properties) {
        if (!ts.isPropertyAssignment(prop)) continue;
        const k = prop.name;
        const key = ts.isStringLiteral(k) || ts.isNoSubstitutionTemplateLiteral(k) ? k.text : ts.isIdentifier(k) ? k.text : null;
        if (key === null) continue;
        const v = prop.initializer;
        const value = ts.isStringLiteral(v) || ts.isNoSubstitutionTemplateLiteral(v) ? v.text : null;
        if (dict.has(key)) dupes.push(`${key}（${dict.get(key).file} と ${f}）`);
        dict.set(key, { file: f, value });
      }
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
}

const placeholders = (s) => [...s.matchAll(/\{(\w{1,40})\}/g)].map((m) => m[1]).sort().join(",");

// ── src を見る
const untranslated = []; // { file, line, text }
const usedKeys = new Map(); // 鍵 → 最初に見た場所
for (const file of files) {
  const rel = path.relative(ROOT, file);
  if (ONLY && !rel.includes(ONLY)) continue;
  const text = fs.readFileSync(file, "utf8");
  if (!JP.test(text)) continue;
  const head = text.slice(0, 600);
  const ignoreFile = head.includes("i18n-ignore-file");
  const lines = text.split("\n");
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line;
  const ignored = (node) => {
    const l = lineOf(node.getStart(sf));
    return (lines[l] ?? "").includes("i18n-ignore") || (lines[l - 1] ?? "").includes("i18n-ignore");
  };
  /** 文を受け取る関数の中か（t("…")・say("…") の 1 つ目） */
  const calleeName = (call) => {
    const e = call.expression;
    if (ts.isIdentifier(e)) return e.text;
    if (ts.isPropertyAccessExpression(e)) return e.name.text;
    return "";
  };
  const insideAllowed = (node) => {
    let cur = node;
    while (cur.parent) {
      const p = cur.parent;
      if (ts.isCallExpression(p)) {
        const name = calleeName(p);
        if (CALLEES.has(name) && p.arguments[0] === cur) return true;
        if (CONTEXT_CALLEES.has(name) && p.arguments[1] === cur) return true;
        // console.* と、テストのための id は日本語のままでよい
        if (ts.isPropertyAccessExpression(p.expression) && ts.isIdentifier(p.expression.expression) && p.expression.expression.text === "console") return true;
        if (name === "RegExp") return true;
      }
      if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || ts.isTypeNode(p) || ts.isLiteralTypeNode(p)) return true;
      if (ts.isPropertyAssignment(p) && p.name === cur) return true; // { "日本語": … } の鍵
      if (ts.isJsxAttribute(p) && ["testID", "nativeID", "key"].includes(p.name.getText(sf))) return true;
      if (ts.isElementAccessExpression(p) && p.argumentExpression === cur) return true;
      if (ts.isCaseClause(p) && p.expression === cur) return true;
      if (ts.isBinaryExpression(p) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken].includes(p.operatorToken.kind)) return true;
      cur = p;
    }
    return false;
  };
  const record = (node, str) => {
    if (!JP.test(str)) return;
    // t("鍵") の鍵として使っているものは、訳があるかを見る
    const parent = node.parent;
    if (parent && ts.isCallExpression(parent) && CALLEES.has(calleeName(parent)) && parent.arguments[0] === node) {
      if (!usedKeys.has(str)) usedKeys.set(str, `${rel}:${lineOf(node.getStart(sf)) + 1}`);
      return;
    }
    if (parent && ts.isCallExpression(parent) && CONTEXT_CALLEES.has(calleeName(parent)) && parent.arguments[1] === node) {
      const ctx = parent.arguments[0];
      const ctxKey = ctx && ts.isStringLiteral(ctx) ? `${ctx.text}|${str}` : str;
      const key = dict.has(ctxKey) ? ctxKey : str;
      if (!usedKeys.has(key)) usedKeys.set(key, `${rel}:${lineOf(node.getStart(sf)) + 1}`);
      return;
    }
    if (ignoreFile || ignored(node) || insideAllowed(node)) return;
    untranslated.push({ file: rel, line: lineOf(node.getStart(sf)) + 1, text: str.replace(/\s+/g, " ").trim().slice(0, 80) });
  };
  const visit = (node) => {
    if (ts.isRegularExpressionLiteral(node)) return;
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) record(node, node.text);
    else if (ts.isTemplateExpression(node)) {
      const parts = [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join("…");
      if (JP.test(parts)) {
        if (ignoreFile || ignored(node) || insideAllowed(node)) {
          // 中の式は見る
        } else untranslated.push({ file: rel, line: lineOf(node.getStart(sf)) + 1, text: parts.replace(/\s+/g, " ").trim().slice(0, 80) });
      }
      node.templateSpans.forEach((s) => visit(s.expression));
      return;
    } else if (ts.isJsxText(node)) {
      const s = node.getText(sf).trim();
      if (s && JP.test(s) && !ignoreFile && !ignored(node)) untranslated.push({ file: rel, line: lineOf(node.getStart(sf)) + 1, text: s.replace(/\s+/g, " ").slice(0, 80) });
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
}

const missing = [...usedKeys].filter(([k]) => !dict.has(k));
const badVars = [...usedKeys]
  .map(([k, at]) => [k, at, dict.get(k)])
  .filter(([k, , d]) => d && d.value !== null && placeholders(k) !== placeholders(d.value));

const byFile = new Map();
for (const u of untranslated) byFile.set(u.file, (byFile.get(u.file) ?? 0) + 1);

console.log(`訳していない日本語の文：${untranslated.length} 件（${byFile.size} ファイル）`);
if (LIST) {
  const shown = MAX ? untranslated.slice(0, MAX) : untranslated;
  for (const u of shown) console.log(`  ${u.file}:${u.line}  ${u.text}`);
} else {
  for (const [f, n] of [...byFile].sort((a, b) => b[1] - a[1]).slice(0, MAX || 40)) console.log(`  ${String(n).padStart(4)}  ${f}`);
}
console.log(`訳のない鍵：${missing.length} 件`);
for (const [k, at] of missing.slice(0, MAX || 60)) console.log(`  ${at}  ${k}`);
if (badVars.length) {
  console.log(`差し込む値の名前が合わない訳：${badVars.length} 件`);
  for (const [k, at] of badVars) console.log(`  ${at}  ${k}`);
}
if (dupes.length) {
  console.log(`2 つの辞書にある鍵：${dupes.length} 件`);
  for (const d of dupes.slice(0, 30)) console.log(`  ${d}`);
}
const failed = untranslated.length > 0 || missing.length > 0 || badVars.length > 0;
if (failed && !ONLY) process.exitCode = 1;
if (!failed) console.log("✓ 画面の言葉はすべて訳されています");
