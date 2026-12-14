import { copyFileSync, mkdirSync, readdirSync, statSync } from 'node:fs';

function copy(source, destination) {
  const info = statSync(source);
  if (info.isDirectory()) {
    mkdirSync(destination, { recursive: true });
    for (const child of readdirSync(source)) {
      copy(new URL(child, new URL(source.href + '/')), new URL(child, new URL(destination.href + '/')));
    }
  } else {
    copyFileSync(source, destination);
  }
}

const output = new URL('./dist/', import.meta.url);
mkdirSync(output, { recursive: true });
for (const entry of ['src', 'migrations', 'fixtures', 'package.json', 'package-lock.json', 'build.js']) {
  copy(new URL('./' + entry, import.meta.url), new URL(entry, output));
}
console.log('API 构建产物位于 dist/');
