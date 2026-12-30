import { build } from 'esbuild';

build({
  entryPoints: ['src-ui/dbml-editor.js'],
  outfile: 'ui/vendor/dbml-editor.js',
  bundle: true,
  format: 'iife',
  globalName: 'DbmlEditor',
  minify: true,
  target: 'chrome120',
  legalComments: 'eof',
  banner: { js: '/* 由 scripts/build-editor.mjs 產生，請勿直接修改。原始碼：src-ui/dbml-editor.js */' },
  logLevel: 'info',
}).catch(() => process.exit(1));
