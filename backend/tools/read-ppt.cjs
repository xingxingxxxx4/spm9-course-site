const CFB = require('cfb');
const fs = require('node:fs');
const path = require('node:path');
function extract(file) {
  const doc = CFB.read(fs.readFileSync(file), { type: 'buffer' });
  const stream = CFB.find(doc, 'PowerPoint Document');
  if (!stream) throw new Error('No PowerPoint document stream');
  const text = [];
  function walk(data, start, end, depth = 0) {
    if (depth > 40) return;
    for (let offset = start; offset + 8 <= end;) {
      const version = data.readUInt16LE(offset) & 15;
      const type = data.readUInt16LE(offset + 2);
      const length = data.readUInt32LE(offset + 4);
      const next = offset + 8 + length;
      if (next > end || next <= offset) break;
      if ([4000, 4008].includes(type)) {
        const value = data.subarray(offset + 8, next).toString(type === 4000 ? 'utf16le' : 'latin1').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim();
        if (value) text.push(value);
      } else if (version === 15) walk(data, offset + 8, next, depth + 1);
      offset = next;
    }
  }
  walk(stream.content, 0, stream.content.length);
  return { file: path.basename(file), blocks: [...new Set(text)] };
}
const result = process.argv.slice(2).map(extract);
fs.mkdirSync('artifacts/course-sources', { recursive: true });
fs.writeFileSync('artifacts/course-sources/ppt-text.json', JSON.stringify(result, null, 2));
for (const deck of result) console.log('\nFILE ' + deck.file + '\n' + deck.blocks.slice(0, 65).join('\n').slice(0, 3800));
