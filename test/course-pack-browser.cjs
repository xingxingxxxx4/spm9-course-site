// Run after frontend build. Uses an isolated temporary database and an installed Chrome.
// Optional: set NODE_PATH to the directory containing Playwright, if it is not installed locally.
const assert = require('node:assert/strict');
const { chromium, expect } = require('playwright/test');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { mkdtempSync, mkdirSync, realpathSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const net = require('node:net');

(async () => {
  const root = path.resolve(__dirname, '..');
  const scratch = mkdtempSync(path.join(tmpdir(), 'course-pack-browser-'));
  const output = path.join(root, 'artifacts', 'course-pack');
  mkdirSync(output, { recursive: true });
  const probe = net.createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  const origin = 'http://127.0.0.1:' + port;
  const server = spawn(process.execPath, ['src/local.js'], { cwd: path.join(root, 'backend'), windowsHide: true,
    env: { ...process.env, NODE_ENV: 'development', COURSE_DB: path.join(scratch, 'browser.sqlite'), COURSE_LOCAL_PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  server.stdout.on('data', (chunk) => { logs += chunk; });
  server.stderr.on('data', (chunk) => { logs += chunk; });
  let browser;
  try {
    let ready = false;
    for (let i = 0; i < 300; i++) {
      if (server.exitCode !== null) throw new Error(logs);
      try { if ((await fetch(origin + '/api/health')).ok) { ready = true; break; } } catch {}
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.ok(ready, logs);
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    async function login(username, password) {
      await page.goto(origin);
      await page.getByLabel('账号', { exact: true }).fill(username);
      await page.getByLabel('密码', { exact: true }).fill(password);
      await page.getByRole('button', { name: '登录', exact: true }).click();
      await expect(page.getByRole('button', { name: '退出登录', exact: true })).toBeVisible();
      await expect(page.getByRole('heading', { name: '课程信息', exact: true })).toHaveCount(0);
    }
    await login('teacher', '12345678');
    await expect(page.getByRole('link', { name: '题库', exact: true })).toHaveCount(0);
    await page.screenshot({ path: path.join(output, 'teacher-desktop.png'), fullPage: true });
    await page.getByRole('link', { name: '作业', exact: true }).click();
    await expect(page.getByText('暂无作业', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: '发布作业', exact: true }).click();
    await page.getByLabel('作业标题', { exact: true }).fill('项目章程编写');
    await page.getByLabel('作业要求', { exact: true }).fill('说明项目目标、范围、负责人和验收标准。');
    await page.getByLabel('截止时间（本地时间）', { exact: true }).fill('2030-01-01T18:00');
    await page.locator('.create-panel form').getByRole('button', { name: '发布作业', exact: true }).click();
    await expect(page.getByRole('heading', { name: '项目章程编写', exact: true })).toBeVisible();
    await page.getByRole('link', { name: '在线考试', exact: true }).click();
    await expect(page.getByText('暂无考试', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: '新建考试', exact: true }).click();
    await page.getByLabel('试卷标题', { exact: true }).fill('项目管理单元测试');
    for (const type of ['单选', '多选', '判断', '简答', '填空']) await page.getByRole('button', { name: '添加' + type + '题', exact: true }).click();
    await expect(page.locator('.question-editor')).toHaveCount(5);
    const prompts = ['项目特征单选题', '项目目标多选题', '项目目标应当可验收。', '说明项目验收的三个要素。', '____用于分解项目____。'];
    for (let i = 0; i < 5; i++) {
      const question = page.locator('.question-editor').nth(i);
      await question.getByLabel('题干', { exact: true }).fill(prompts[i]);
      await question.getByLabel('本题分值', { exact: true }).fill(String([10,20,10,60,7.5][i]));
      if (i < 2) {
        for (const [j, text] of ['目标', '期限', '验收', '其他'].entries()) await question.getByLabel('选项' + String.fromCharCode(65 + j) + '内容', { exact: true }).fill(text);
        if (i === 0) await question.getByRole('radio', { name: '选项B为正确答案', exact: true }).check();
        else { await question.getByRole('checkbox', { name: '选项A为正确答案', exact: true }).check(); await question.getByRole('checkbox', { name: '选项C为正确答案', exact: true }).check(); }
      }
      if (i === 4) {
        await question.getByRole('button', { name: '增加填空', exact: true }).click();
        await question.getByLabel(/^第1空标准答案/).fill('WBS | 工作分解结构');
        await question.getByLabel(/^第2空标准答案/).fill('范围');
      }
      if (i === 3) await question.getByLabel('参考答案与评分要点', { exact: true }).fill('目标明确、负责人明确、标准可核验。');
    }
    await page.screenshot({ path: path.join(output, 'manual-exam-editor.png'), fullPage: true });
    await page.getByRole('button', { name: '发布试卷', exact: true }).click();
    await expect(page.getByText('试卷已发布。', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: '项目管理单元测试', exact: true })).toBeVisible();
    await page.getByRole('button', { name: '退出登录', exact: true }).click();
    await login('student01', '123456');
    await expect(page.locator('article.chapter')).toHaveCount(0);
    await expect(page.locator('.course-resources')).toHaveCount(0);
    await expect(page.locator('section[aria-labelledby="student-todos"] .module-list > li')).toHaveCount(2);
    await page.getByRole('link', { name: '课程资料', exact: true }).click();
    await expect(page.getByRole('heading', { name: '课程资料', exact: true })).toBeVisible();
    await expect(page.locator('article.chapter')).toHaveCount(1);
    await expect(page.locator('.chapter-directory li')).toHaveCount(14);
    await page.getByRole('link', { name: '作业', exact: true }).click();
    await page.locator('.module-list > li').first().getByRole('button').click();
    await page.getByLabel('提交内容', { exact: true }).fill('项目目标和范围明确，按工作包交付并核验。');
    await page.getByRole('button', { name: '提交作业', exact: true }).click();
    await expect(page.getByText('作业已提交。', { exact: true })).toBeVisible();
    await page.getByRole('link', { name: '在线考试', exact: true }).click();
    await page.getByRole('button', { name: '开始考试', exact: true }).click();
    await expect(page.locator('.exam-question')).toHaveCount(5);
    await page.locator('.exam-question').nth(0).getByRole('radio').nth(0).check();
    await page.locator('.exam-question').nth(1).getByRole('checkbox').nth(0).check();
    await page.locator('.exam-question').nth(1).getByRole('checkbox').nth(2).check();
    await page.locator('.exam-question').nth(2).getByRole('radio').nth(0).check();
    await page.getByLabel('第 4 题作答', { exact: true }).fill('目标、负责人、验收标准。');
    await page.locator('.exam-question').nth(4).getByLabel('第1空', { exact: true }).fill('wbs');
    await page.locator('.exam-question').nth(4).getByLabel('第2空', { exact: true }).fill('错误答案');
    await page.getByRole('button', { name: '交卷', exact: true }).click();
    await page.getByRole('button', { name: '确认交卷', exact: true }).click();
    await expect(page.getByText('待批阅 · 客观题已得 33.75 分', { exact: true })).toBeVisible();
    const completedTodos = await page.evaluate(async () => (await (await fetch('/api/courses/1/learning/todos')).json()).todos);
    assert.deepEqual(completedTodos, [], 'Submitted assignment and exam must disappear from todos, including pending grading');
    await page.getByRole('link', { name: '错题本', exact: true }).click();
    await expect(page.locator('.mistake-row')).toHaveCount(2);
    await page.getByRole('button', { name: '退出登录', exact: true }).click();
    await login('teacher', '12345678');
    await page.getByRole('link', { name: '在线考试', exact: true }).click();
    await page.getByRole('button', { name: '查看试卷', exact: true }).click();
    await page.getByRole('button', { name: '查看并批阅', exact: true }).click();
    await page.getByRole('button', { name: '批阅主观题', exact: true }).click();
    await page.getByLabel('第 4 题得分（0–60 分）', { exact: true }).fill('55');
    await page.getByRole('button', { name: '保存批阅', exact: true }).click();
    await expect(page.getByText('得分 88.75 / 107.5', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: '统计详情', exact: true }).click();
    await expect(page.getByRole('heading', { name: '学生成绩明细', exact: true })).toBeVisible();
    await expect(page.locator('.score-table-wrap tbody tr')).toHaveCount(20);
    await expect(page.locator('.score-metrics').getByText('88.75', { exact: false }).first()).toBeVisible();
    await page.getByRole('link', { name: '课程成员', exact: true }).click();
    await expect(page.locator('.member-table tbody tr')).toHaveCount(10);
    await expect(page.getByText('演示学生01', { exact: true })).toHaveCount(0);
    await page.screenshot({ path: path.join(output, 'members-desktop.png'), fullPage: true });
    await page.getByLabel('搜索学生', { exact: true }).fill('student01');
    await expect(page.locator('.member-table tbody tr')).toHaveCount(1);
    await page.getByRole('button', { name: '编辑', exact: true }).click();
    await page.getByLabel('姓名', { exact: true }).fill('测试学生姓名');
    await page.getByRole('button', { name: '保存修改', exact: true }).click();
    await expect(page.locator('.member-table')).toContainText('测试学生姓名');
    await page.getByRole('button', { name: '退出登录', exact: true }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await login('student20', '123456');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Mobile page should not overflow');
    await page.screenshot({ path: path.join(output, 'student-mobile.png'), fullPage: true });
    await page.getByRole('link', { name: '课程资料', exact: true }).click();
    await page.getByLabel('搜索章节', { exact: true }).fill('项目管理概述');
    await page.getByRole('button', { name: '预览', exact: true }).last().click();
    await expect(page.locator('dialog .pdf-page')).toHaveCount(60);
    await expect(page.locator('dialog .pdf-page[data-page="1"] canvas')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('dialog').getByRole('button', { name: '上一页', exact: true })).toHaveCount(0);
    await expect(page.locator('dialog').getByRole('button', { name: '下一页', exact: true })).toHaveCount(0);
    await page.locator('dialog .pdf-page[data-page="30"]').scrollIntoViewIfNeeded();
    await expect(page.locator('dialog .pdf-page[data-page="30"] canvas')).toBeVisible({ timeout: 15000 });
    await page.locator('dialog .pdf-page[data-page="60"]').scrollIntoViewIfNeeded();
    await expect(page.locator('dialog .pdf-page[data-page="60"] canvas')).toBeVisible({ timeout: 15000 });
    await page.locator('dialog .pdf-page[data-page="1"]').scrollIntoViewIfNeeded();
    await expect(page.locator('dialog .pdf-page[data-page="1"] canvas')).toBeVisible({ timeout: 15000 });
    await page.locator('dialog').getByRole('button', { name: '放大', exact: true }).click();
    await expect(page.locator('dialog .pdf-page[data-page="1"] canvas')).toBeVisible({ timeout: 15000 });
    await page.screenshot({ path: path.join(output, 'continuous-preview-mobile.png') });
    await page.getByRole('button', { name: '关闭', exact: true }).click();
    await page.getByRole('button', { name: '标记完成', exact: true }).click();
    await expect(page.getByText('已标记章节完成。', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: '重新学习', exact: true }).click();
    await expect(page.getByText('已恢复为未完成，可重新学习本章。', { exact: true })).toBeVisible();
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByLabel('搜索章节', { exact: true }).fill('');
    await page.locator('.chapter-directory').getByRole('button', { name: /软件项目进度计划/ }).click();
    await page.getByRole('button', { name: '预览', exact: true }).click();
    await expect(page.locator('dialog .pdf-page')).toHaveCount(185);
    await page.locator('dialog .pdf-page[data-page="185"]').scrollIntoViewIfNeeded();
    await expect(page.locator('dialog .pdf-page[data-page="185"] canvas')).toBeVisible({ timeout: 15000 });
    await page.screenshot({ path: path.join(output, 'continuous-preview-desktop.png') });
    await page.getByRole('button', { name: '关闭', exact: true }).click();
    assert.deepEqual(errors, []);
    console.log('Browser checks passed: empty initial assessments, manual assignment publishing, five question types including fill-in, student submission, scoring and teacher grading, mistakes, six-character login, mobile layout and PDF.');
  } finally {
    await browser?.close();
    if (server.exitCode === null) { server.kill(); await once(server, 'exit'); }
    const resolvedScratch = realpathSync(scratch);
    const safeRoot = realpathSync(tmpdir()) + path.sep;
    if (!resolvedScratch.startsWith(safeRoot) || !path.basename(resolvedScratch).startsWith('course-pack-browser-')) throw new Error('Unsafe temporary path');
    rmSync(resolvedScratch, { recursive: true, force: true });
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
