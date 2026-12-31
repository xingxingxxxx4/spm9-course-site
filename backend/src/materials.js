import CFB from 'cfb';
import yauzl from 'yauzl';
import { extname } from 'node:path';

export const FILE_LIMIT = 50 * 1024 * 1024;
export const ASSIGNMENT_FILE_LIMIT = 10 * 1024 * 1024;
export const mediaTypes = {
  pdf: 'application/pdf',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

function hasOfficePackage(buffer, expected) {
  return new Promise((resolve) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true }, (error, zip) => {
      if (error) return resolve(false);
      const required = new Set(['[Content_Types].xml', '_rels/.rels', expected]);
      zip.on('error', () => { zip.close(); resolve(false); });
      zip.on('entry', (entry) => {
        if (entry.uncompressedSize > 0) required.delete(entry.fileName);
        if (required.size === 0) {
          zip.close();
          resolve(true);
        } else {
          zip.readEntry();
        }
      });
      zip.on('end', () => resolve(false));
      zip.readEntry();
    });
  });
}

export async function validateMaterial(name, buffer) {
  const extension = extname(name).slice(1).toLowerCase();
  if (extension === 'pdf') {
    return /^%PDF-\d\.\d/.test(buffer.subarray(0, 12).toString('ascii')) &&
      /%%EOF\s*$/.test(buffer.subarray(-2048).toString('latin1')) ? extension : null;
  }
  if (extension === 'pptx' || extension === 'docx') {
    const expected = extension === 'pptx' ? 'ppt/presentation.xml' : 'word/document.xml';
    return await hasOfficePackage(buffer, expected) ? extension : null;
  }
  if ((extension === 'ppt' || extension === 'doc') &&
      buffer.subarray(0, 8).toString('hex') === 'd0cf11e0a1b11ae1') {
    try {
      const office = CFB.read(buffer, { type: 'buffer' });
      const entry = CFB.find(office, extension === 'ppt' ? 'PowerPoint Document' : 'WordDocument');
      return entry?.size > 0 ? extension : null;
    } catch {
      return null;
    }
  }
  return null;
}
