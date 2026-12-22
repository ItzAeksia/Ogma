// Bundles the interface into the Android app's assets folder.
import { build } from 'esbuild';
import { cp, mkdir, rm, readFile, writeFile, readdir } from 'node:fs/promises';

const out = process.env.OUT || '../app/src/main/assets/www';
await rm(out, { recursive: true, force: true });
await mkdir(`${out}/fonts`, { recursive: true });

await build({
  entryPoints: { app: 'src/main.js' },
  bundle: true, splitting: true, format: 'esm', target: 'chrome108', minify: true, legalComments: 'none',
  outdir: out, chunkNames: 'chunks/[name]-[hash]', logLevel: 'warning',
});
const F = 'node_modules/@fontsource';
const fonts = {
  'heading.woff2': `${F}-variable/bricolage-grotesque/files/bricolage-grotesque-latin-wght-normal.woff2`,
  'serif.woff2': `${F}-variable/literata/files/literata-latin-wght-normal.woff2`,
  'serif-italic.woff2': `${F}-variable/literata/files/literata-latin-wght-italic.woff2`,
  'mono.woff2': `${F}-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2`,
  'legible.woff2': `${F}/atkinson-hyperlegible/files/atkinson-hyperlegible-latin-400-normal.woff2`,
  'legible-bold.woff2': `${F}/atkinson-hyperlegible/files/atkinson-hyperlegible-latin-700-normal.woff2`,
  'legible-italic.woff2': `${F}/atkinson-hyperlegible/files/atkinson-hyperlegible-latin-400-italic.woff2`,
};
for (const [to, from] of Object.entries(fonts)) await cp(from, `${out}/fonts/${to}`);

const katex = (await readFile('node_modules/katex/dist/katex.min.css', 'utf8')).replace(/,url\([^)]*\.(?:woff|ttf)\) format\("(?:woff|truetype)"\)/g, '').replaceAll('fonts/KaTeX', 'fonts/katex/KaTeX');
await writeFile(`${out}/katex.css`, katex);
await mkdir(`${out}/fonts/katex`);
for (const f of await readdir('node_modules/katex/dist/fonts')) if (f.endsWith('.woff2')) await cp(`node_modules/katex/dist/fonts/${f}`, `${out}/fonts/katex/${f}`);

for (const f of ['page.css', 'app.css']) {
  const r = await build({ entryPoints: [`src/${f}`], bundle: true, minify: true, write: false, external: ['*.woff2'], target: 'chrome108' });
  await writeFile(`${out}/${f}`, r.outputFiles[0].text);
}
await cp('src/index.html', `${out}/index.html`);

// Licences of everything bundled, shown on the About screen.
const pkg = JSON.parse(await readFile('package-lock.json', 'utf8'));
let text = '';
for (const [path, info] of Object.entries(pkg.packages)) {
  if (!path || info.dev || info.optional) continue;
  const files = await readdir(path).catch(() => []);
  const lic = files.find((f) => /^(licen[cs]e|copying|ofl)/i.test(f));
  const body = lic ? await readFile(`${path}/${lic}`, 'utf8').catch(() => '') : '';
  text += `${path.replace(/^.*node_modules\//, '')} ${info.version} (${info.license || 'see licence'})\n\n${body.trim()}\n\n${'-'.repeat(40)}\n\n`;
}
await writeFile(`${out}/licences.txt`, text);
