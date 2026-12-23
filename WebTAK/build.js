#!/usr/bin/env node
// WebTAK loads a plugin as one classic script, so this joins the modules into one file.
// They end up in one scope: no two modules may declare the same top-level name, and
// `import { a as b }` is not supported. Run: node build.js   (--check only compares)
const fs = require('node:fs');
const path = require('node:path');

const MODULES = ['src/config.js', 'src/arcgis.js', 'src/auth.js', 'src/draw.js', 'src/styles.js',
  'src/webtak.js', 'src/panel.js', 'index.js'];
const OUT = path.join(__dirname, 'dist', 'featurelink-webtak.plugin.js');
const version = fs.readFileSync(path.join(__dirname, '..', 'versions', 'webtak'), 'utf8').trim();

const body = MODULES.map((file) => {
  const code = fs.readFileSync(path.join(__dirname, 'plugin', file), 'utf8')
    .replace(/^import [^;]*;\n/gm, '')
    .replace(/^export (?=(async )?(function|const|class) )/gm, '');
  if (/^\s*(import|export)\b/m.test(code)) throw new Error(`${file}: an import or export is left over`);
  return `// ${file}\n${code}`;
}).join('\n');
const bundle = '/* FeatureLink viewer for WebTAK. Made by WebTAK/build.js: edit plugin/ instead. */\n'
  + `(function () {\n'use strict';\nwindow.__FEATURELINK_VERSION__ = '${version}';\n${body}})();\n`;
new Function(bundle); // stops the build on a syntax error or a name declared twice

if (process.argv.includes('--check')) {
  if (!fs.existsSync(OUT) || fs.readFileSync(OUT, 'utf8') !== bundle) {
    console.error('dist/ is out of date. Run: node build.js');
    process.exit(1);
  }
  console.log('dist/ is up to date.');
} else {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, bundle);
  console.log(`Built ${path.relative(process.cwd(), OUT)}`);
}
