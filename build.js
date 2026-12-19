'use strict';

const esbuild = require('esbuild');
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const https = require('https');
const crypto = require('crypto');

const STATIC_DOWNLOADS = [
  {
    url: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
    out: 'static/js/pdf.min.js',
    sha256: '5b5799e6f8c680663207ac5b42ee14eed2a406fa7af48f50c154f0c0b1566946',
  },
  {
    url: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js',
    out: 'static/js/pdf.worker.min.js',
    sha256: 'feabdf309770ed24bba31a5467836cdc8cf639c705af27d52b585b041bb8527b',
  },
];

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    fs.createReadStream(filePath)
      .on('data', chunk => hash.update(chunk))
      .on('end', () => resolve(hash.digest('hex')))
      .on('error', reject);
  });
}

function cleanStaleChunks() {
  const jsDir = 'static/js';
  if (!fs.existsSync(jsDir)) return;
  let removed = 0;
  for (const file of fs.readdirSync(jsDir)) {
    if (/^chunk-.+\.min\.js$/.test(file)) {
      fs.unlinkSync(path.join(jsDir, file));
      removed++;
    }
  }
  if (removed > 0) console.log(`  clean  removed ${removed} stale chunk(s)`);
}

async function download(url, dest, expectedSha256) {
  if (expectedSha256 && fs.existsSync(dest)) {
    const actual = await sha256File(dest);
    if (actual === expectedSha256) {
      return; // cached locally and verified
    }
  }

  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const tmpPath = `${dest}.tmp`;

  await new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const file = fs.createWriteStream(tmpPath);
    const cleanup = err => {
      file.close(() => {
        fs.unlink(tmpPath, () => {});
        reject(err);
      });
    };

    https.get(url, res => {
      if (res.statusCode !== 200) {
        return cleanup(new Error(`HTTP ${res.statusCode} for ${url}`));
      }
      res.on('data', chunk => hash.update(chunk));
      res.pipe(file);
      file.on('finish', () => {
        file.close(() => {
          const actual = hash.digest('hex');
          if (expectedSha256 && actual !== expectedSha256) {
            fs.unlink(tmpPath, () => {});
            return reject(new Error(`SHA-256 mismatch for ${url}: expected ${expectedSha256}, got ${actual}`));
          }
          fs.rename(tmpPath, dest, err => (err ? reject(err) : resolve()));
        });
      });
    }).on('error', cleanup);
  });
}

function syncAndMinifyLocales() {
  const localesDir = './static/locales';
  const sourceFile = 'en.json';
  const sourcePath = path.join(localesDir, sourceFile);
  
  if (!fs.existsSync(sourcePath)) return;
  let sourceData = JSON.parse(fs.readFileSync(sourcePath, 'utf8'));

  // Sort en.json itself first
  const sortedSource = {};
  Object.keys(sourceData).sort().forEach(k => { sortedSource[k] = sourceData[k]; });
  if (JSON.stringify(sourceData) !== JSON.stringify(sortedSource)) {
    fs.writeFileSync(sourcePath, JSON.stringify(sortedSource, null, 4), 'utf8');
    sourceData = sortedSource;
    console.log(`  sync  ${sourceFile}: sorted keys A-Z`);
  }

  const files = fs.readdirSync(localesDir);
  for (const file of files) {
    if (file.endsWith('.json') && !file.endsWith('.min.json')) {
      const filePath = path.join(localesDir, file);
      let content = JSON.parse(fs.readFileSync(filePath, 'utf8'));

      // Sync if not the source file
      if (file !== sourceFile) {
        let addedKeys = [];
        let removedKeys = [];
        
        const syncObjects = (src, tgt, prefix = '') => {
          const res = {};
          
          // Add/Update keys from source
          Object.keys(src).forEach(k => {
            const fullKey = prefix ? `${prefix}.${k}` : k;
            if (tgt[k] === undefined) {
              res[k] = src[k];
              addedKeys.push(fullKey);
            } else if (typeof src[k] === 'object' && src[k] !== null && !Array.isArray(src[k])) {
              res[k] = syncObjects(src[k], tgt[k] || {}, fullKey);
            } else {
              res[k] = tgt[k];
            }
          });

          // Check for keys to remove (present in tgt but not in src)
          Object.keys(tgt).forEach(k => {
            const fullKey = prefix ? `${prefix}.${k}` : k;
            if (src[k] === undefined) {
              removedKeys.push(fullKey);
            }
          });

          return res;
        };

        const syncedContent = syncObjects(sourceData, content);
        if (addedKeys.length > 0 || removedKeys.length > 0) {
          if (addedKeys.length > 0) console.log(`  sync  ${file}: added ${addedKeys.length} keys (${addedKeys.slice(0, 5).join(', ')}${addedKeys.length > 5 ? '...' : ''})`);
          if (removedKeys.length > 0) console.log(`  sync  ${file}: removed ${removedKeys.length} keys (${removedKeys.slice(0, 5).join(', ')}${removedKeys.length > 5 ? '...' : ''})`);
          
          // Sort keys
          const sorted = {};
          Object.keys(syncedContent).sort().forEach(k => { sorted[k] = syncedContent[k]; });
          content = sorted;
          fs.writeFileSync(filePath, JSON.stringify(content, null, 4), 'utf8');
        }
      }

      // Minify
      const minPath = path.join(localesDir, file.replace('.json', '.min.json'));
      fs.writeFileSync(minPath, JSON.stringify(content));
    }
  }
}

async function main() {
  const errors = [];

  function wrap(name, fn) {
    return fn().then(() => {
      console.log(`  ok  ${name}`);
    }).catch(err => {
      console.error(`  FAIL  ${name}: ${err.message}`);
      errors.push(name);
    });
  }

  function buildTailwind() {
    return new Promise((resolve, reject) => {
      // const tailwindBin = path.join('node_modules', '.bin', 'tailwindcss');
      execFile('bun', ['run', 'tailwindcss', '-i', 'static/css/input.css', '-o', 'static/css/tailwind.css', '--minify'],
        { stdio: 'inherit', shell: process.platform === 'win32' },
        (err) => err ? reject(err) : resolve()
      );
    });
  }

  // JS files
  const jsBuilds = [
    { in: 'static/js/common.js',  out: 'static/js/common.min.js',  bundle: true },
  ];

  // CSS files
  const cssBuilds = [
    { in: 'static/css/style.css',                          out: 'static/css/style.min.css', bundle: true },
    { in: 'node_modules/plyr/dist/plyr.css',               out: 'static/css/plyr.min.css',  bundle: true },
    { in: 'node_modules/prismjs/themes/prism-tomorrow.css', out: 'static/css/prism.min.css', bundle: true },
  ];

  // Theme files — discover at runtime, skip already-minified
  const themesDir = 'static/themes';
  let themeBuilds = [];
  try {
    themeBuilds = fs.readdirSync(themesDir)
      .filter(f => f.endsWith('.css') && !f.endsWith('.min.css'))
      .map(f => ({
        in:  path.join(themesDir, f),
        out: path.join(themesDir, f.replace(/\.css$/, '.min.css')),
        bundle: false,
      }));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    console.warn(`  warn  ${themesDir} not found, skipping themes`);
  }

  const allBuilds = [...jsBuilds, ...cssBuilds, ...themeBuilds];

  cleanStaleChunks();

  const tasks = [
    wrap('tailwind', buildTailwind),
    wrap('locales', () => Promise.resolve(syncAndMinifyLocales())),
    ...STATIC_DOWNLOADS.map(({ url, out, sha256 }) => wrap(out, () => download(url, out, sha256))),
    ...allBuilds.map(({ in: entryPoint, out: outfile, bundle }) =>
      wrap(outfile, () => esbuild.build({
        entryPoints: [entryPoint],
        outfile,
        minify: true,
        bundle: !!bundle,
        external: bundle ? ['/static/*'] : [],
        loader: {
          '.woff': 'file',
          '.woff2': 'file',
          '.ttf': 'file',
          '.eot': 'file',
          '.svg': 'file',
        },
        assetNames: '../webfonts/[name]',
        logLevel: 'silent',
      }))
    ),
    // Script splitting build step (3 per-page entries sharing common chunks)
    wrap('static/js/{script,share,auth}.min.js', () => esbuild.build({
      entryPoints: ['static/js/script.js', 'static/js/share.js', 'static/js/auth.js'],
      outdir: 'static/js',
      entryNames: '[name].min',
      chunkNames: 'chunk-[hash].min',
      minify: true,
      bundle: true,
      splitting: true,
      format: 'esm',
      external: ['/static/*'],
      loader: {
        '.woff': 'file',
        '.woff2': 'file',
        '.ttf': 'file',
        '.eot': 'file',
        '.svg': 'file',
      },
      assetNames: '../webfonts/[name]',
      logLevel: 'silent',
    })),
  ];

  await Promise.all(tasks);

  if (errors.length > 0) {
    console.error(`\nBuild failed for: ${errors.join(', ')}`);
    process.exit(1);
  }

  console.log('\nBuild complete.');
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
