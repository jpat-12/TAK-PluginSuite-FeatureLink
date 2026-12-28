/**
 * Pulls individual top-level declarations out of the configurator's single inline <script> so
 * the pure output builders can be run in node:vm without a browser.
 *
 * The configurator is a 4,000-line page script with no module system and top-level code that
 * touches the DOM, so it cannot be evaluated whole. Its OUTPUT builders (buildUrlConfigExport and
 * friends) are pure functions of `state` and `iconManifest`, though, and those are what every
 * client consumes. This scanner finds a declaration and returns its exact source text, tracking
 * strings, template literals (including nested ${...}), comments and regex literals so a brace
 * inside any of them does not end the declaration early.
 */

const fs = require("node:fs");

function mainScript(htmlFile) {
  let html = fs.readFileSync(htmlFile, "utf-8");
  // Strip HTML comments until none are left (one pass can join two halves into a new "<!--").
  for (let prev = ""; prev !== html; ) {
    prev = html;
    html = html.replace(/<!--[\s\S]*?-->/g, "");
  }
  const bodies = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  // The page logic is the longest inline script.
  return bodies.sort((a, b) => b.length - a.length)[0];
}

const REGEX_PREV = /[(,=:[!&|?{};+\-*%<>~^]$|^$|\breturn$|\btypeof$/;

/** Index just past the end of the balanced {...} block starting at `open` (which is a "{"). */
function matchBlock(src, open) {
  let depth = 0;
  const tmplStack = []; // depth at which each open ${ of a template literal started
  let i = open;
  let lastSignificant = "";
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (c === "/" && n === "/") { i = src.indexOf("\n", i); if (i < 0) return -1; continue; }
    if (c === "/" && n === "*") { i = src.indexOf("*/", i + 2) + 2; if (i < 2) return -1; continue; }
    if (c === '"' || c === "'") {
      i++;
      while (i < src.length && src[i] !== c) { if (src[i] === "\\") i++; i++; }
      i++; lastSignificant = c; continue;
    }
    if (c === "`") { i = skipTemplate(src, i + 1, tmplStack, depth); if (i < 0) return -1; lastSignificant = "`"; continue; }
    if (c === "/" && REGEX_PREV.test(lastSignificant.trim())) {
      i++;
      let inClass = false;
      while (i < src.length) {
        const r = src[i];
        if (r === "\\") { i += 2; continue; }
        if (r === "[") inClass = true;
        else if (r === "]") inClass = false;
        else if (r === "/" && !inClass) break;
        i++;
      }
      i++;
      while (/[a-z]/i.test(src[i] || "")) i++;
      lastSignificant = "/"; continue;
    }
    if (c === "{") depth++;
    if (c === "}") {
      depth--;
      if (tmplStack.length && tmplStack[tmplStack.length - 1] === depth) {
        // closes a ${ ... } inside a template literal: resume scanning the template
        tmplStack.pop();
        i = skipTemplate(src, i + 1, tmplStack, depth);
        if (i < 0) return -1;
        lastSignificant = "`";
        continue;
      }
      if (depth === 0) return i + 1;
    }
    if (!/\s/.test(c)) {
      // Track the previous token well enough for the regex heuristic (word or punctuation).
      if (/[A-Za-z0-9_$]/.test(c)) {
        let j = i;
        while (j < src.length && /[A-Za-z0-9_$]/.test(src[j])) j++;
        lastSignificant = src.slice(i, j);
        i = j; continue;
      }
      lastSignificant = c;
    }
    i++;
  }
  return -1;
}

/** Scans a template literal body from `i`; returns the index after its closing backtick, or the
 * index just after a "${" (pushing the brace depth so matchBlock knows when it closes). */
function skipTemplate(src, i, tmplStack, depth) {
  while (i < src.length) {
    const c = src[i];
    if (c === "\\") { i += 2; continue; }
    if (c === "`") return i + 1;
    if (c === "$" && src[i + 1] === "{") {
      tmplStack.push(depth);
      // matchBlock will see this "{" next and count it.
      return i + 1;
    }
    i++;
  }
  return -1;
}

/** Source of `function name(...) {...}` (or `async function`). Throws if absent. */
function extractFunction(src, name) {
  const re = new RegExp(`^(async\\s+)?function\\s+${name}\\s*\\(`, "m");
  const m = re.exec(src);
  if (!m) throw new Error(`function ${name} not found`);
  // The body is the first "{" after the parameter list's closing ")".
  let i = m.index + m[0].length;
  let parens = 1;
  while (parens > 0 && i < src.length) {
    if (src[i] === "(") parens++;
    else if (src[i] === ")") parens--;
    i++;
  }
  const open = src.indexOf("{", i);
  const end = matchBlock(src, open);
  if (end < 0) throw new Error(`could not find the end of function ${name}`);
  return src.slice(m.index, end);
}

/** Source of a top-level `const name = ...;` whose value is a literal or object/array literal. */
function extractConst(src, name) {
  const re = new RegExp(`^(const|let)\\s+${name}\\s*=\\s*`, "m");
  const m = re.exec(src);
  if (!m) throw new Error(`const ${name} not found`);
  const start = m.index;
  const valueStart = m.index + m[0].length;
  if (src[valueStart] === "{" || src[valueStart] === "[") {
    const closer = src[valueStart] === "{" ? "}" : "]";
    if (closer === "}") {
      const end = matchBlock(src, valueStart);
      return src.slice(start, end) + ";";
    }
    // arrays: find the matching "]" with a simple depth count (arrays here hold only literals)
    let depth = 0;
    for (let i = valueStart; i < src.length; i++) {
      if (src[i] === "[") depth++;
      if (src[i] === "]" && --depth === 0) return src.slice(start, i + 1) + ";";
    }
    throw new Error(`could not find the end of ${name}`);
  }
  const end = src.indexOf(";", valueStart);
  return src.slice(start, end + 1);
}

module.exports = { mainScript, extractFunction, extractConst, matchBlock };
