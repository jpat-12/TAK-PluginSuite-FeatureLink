#!/usr/bin/env node
// WebTAK loads a plugin as one classic script, so this joins the modules into one file.
//
//   node build.js           write dist/
//   node build.js --check   only compare
//
// The ArcGIS code is CloudTAK's own (../CloudTAK/plugin/lib), so both plugins read layers, configs
// and packages by the same rules. Rebuild after a change there too: a test fails until you do.
// Each module becomes a function that returns its exports. Supported: `import { a, b as c } from`
// and `export` in front of a function, const or class.
const fs = require('node:fs');
const path = require('node:path');

const CLOUDTAK = '../../CloudTAK/plugin/lib/';
// In order: a module may only import from the ones above it.
const MODULES = [
  `${CLOUDTAK}config.ts`, `${CLOUDTAK}types.ts`, `${CLOUDTAK}arcgisUrl.ts`, `${CLOUDTAK}oauth.ts`,
  'src/config.js', 'src/auth.js', `${CLOUDTAK}arcgisHttp.ts`, `${CLOUDTAK}arcgisRest.ts`,
  `${CLOUDTAK}displayConfig.ts`, `${CLOUDTAK}zipReader.ts`, 'src/png.js', `${CLOUDTAK}packageContents.ts`,
  'src/geo.js', 'src/style.js', 'src/arcgis.js', 'src/edits.js', 'src/tak.js', 'src/webtak.js',
  'src/overlay.js', 'src/app.js', 'src/position.js', 'src/styles.js', 'src/update.js', 'src/dom.js', 'src/card.js',
  'src/panel.js',
];
// These CloudTAK modules need CloudTAK itself, so WebTAK has its own version of what is used from them.
const REPLACED = { arcgisAuth: 'auth', autoIconset: 'png', cloudtakInternals: 'auth' };
const OUT = path.join(__dirname, 'dist', 'featurelink-webtak.plugin.js');

/** `src/config.js` -> `$config`, `…/lib/config.ts` -> `$lib_config`. */
function moduleName(file) {
  const base = path.basename(file).replace(/\.\w+$/, '');
  return file.endsWith('.ts') ? (REPLACED[base] ? `$${REPLACED[base]}` : `$lib_${base}`) : `$${base}`;
}

function readSource(file) {
  const code = fs.readFileSync(path.join(__dirname, 'plugin', file), 'utf8');
  if (!file.endsWith('.ts')) return code;
  // Needs Node 22.13 or later. It blanks the types out and leaves the rest as written.
  return require('node:module').stripTypeScriptTypes(code).replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n');
}

function wrap(file) {
  const names = [];
  const code = readSource(file)
    .replace(/^import\s*\{([^}]*)\}\s*from\s*'([^']+)';?$/gm, (_, list, from) => (
      `const {${list.replace(/\s+as\s+/g, ': ')}} = ${moduleName(from)};`))
    .replace(/^export (?=(?:async )?(?:function|const|class) (\w+))/gm, (_, name) => { names.push(name); return ''; });
  if (/^\s*(import|export)\b/m.test(code)) throw new Error(`${file}: an import or export is left over`);
  return `// ${file.replace(CLOUDTAK, 'CloudTAK/plugin/lib/')}\n`
    + `const ${moduleName(file)} = (() => {\n${code.trim()}\nreturn { ${names.join(', ')} };\n})();\n`;
}

/** The modules without the part that adds itself to WebTAK, for the tests. */
function loadModules() {
  const result = MODULES.map((file) => `${moduleName(file).slice(1)}: ${moduleName(file)}`);
  return new Function(`'use strict';\n${MODULES.map(wrap).join('\n')}\nreturn { ${result.join(', ')} };`)();
}

function build() {
  const version = fs.readFileSync(path.join(__dirname, '..', 'versions', 'webtak'), 'utf8').trim();
  const bundle = '/* FeatureLink for WebTAK. Made by WebTAK/build.js: edit plugin/ instead. */\n'
    + `(function () {\n'use strict';\nwindow.__FEATURELINK_VERSION__ = '${version}';\n`
    + `${[...MODULES, 'index.js'].map(wrap).join('\n')}})();\n`;
  new Function(bundle); // stops the build on a syntax error
  return bundle;
}

module.exports = { loadModules };

if (require.main === module) {
  const bundle = build();
  if (process.argv.includes('--check')) {
    if (!fs.existsSync(OUT) || fs.readFileSync(OUT, 'utf8') !== bundle) {
      console.error('dist/ is out of date. In WebTAK/, run: node build.js');
      process.exit(1);
    }
    console.log('dist/ is up to date.');
  } else {
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, bundle);
    console.log(`Built ${path.relative(process.cwd(), OUT)}`);
  }
}
