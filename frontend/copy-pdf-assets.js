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

mkdirSync(new URL('./public/pdfjs/', import.meta.url), { recursive: true });
for (const folder of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  copy(new URL('./node_modules/pdfjs-dist/' + folder, import.meta.url),
    new URL('./public/pdfjs/' + folder, import.meta.url));
}
