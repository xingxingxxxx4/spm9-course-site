import CFB from 'cfb';
import { readFileSync } from 'node:fs';
import { enrichCourse } from '../src/course-pack.js';

// Small office/PDF fixtures keep unit tests independent of the 114 MB user-supplied decks.
// Real files and PDF page counts are checked by the import and browser acceptance runs.
const container = CFB.utils.cfb_new();
CFB.utils.cfb_add(container, 'PowerPoint Document', Buffer.from('test slide content'));
const data = CFB.write(container, { type: 'buffer', fileType: 'cfb' });
const preview = readFileSync(new URL('../fixtures/项目过程管理-示例讲义.pdf', import.meta.url));
export const enrichTestCourse = (db, options = {}) => enrichCourse(db, { ...options, assetLoader: async () => ({ data, preview }) });
