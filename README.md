# 《项目过程管理》课程学习网站

面向教师和学生的课程教学网站，使用 Vue 3、Vite、Express 和 SQLite。覆盖章节学习、课件预览、作业、在线考试、错题复习、课程讨论、公告和成绩统计。

## 本地启动

需要 Node.js 24.12 或更高版本、npm。以下命令在项目根目录执行；Windows PowerShell 可使用 `npm.cmd`。

```powershell
npm.cmd --prefix backend ci
npm.cmd --prefix frontend ci
npm.cmd --prefix frontend run build
```

安装并构建后，Windows 双击 [start-demo.cmd](start-demo.cmd)，打开 [本地网站](http://127.0.0.1:5173)。关闭启动窗口可停止服务。脚本使用 `backend/data/local-demo.sqlite`；以后修改前端时，需要重新执行前端构建。

也可手动启动，并显式选择同一数据库：

```powershell
$env:COURSE_DB = Join-Path (Get-Location) 'backend/data/local-demo.sqlite'
npm.cmd --prefix backend run local
```

**数据库路径必须保持一致。** 不设置 `COURSE_DB` 时，`local`、`init`、`enrich`、`showcase` 和备份命令默认使用 `backend/data/course.sqlite`，与双击脚本使用的数据库不同。`COURSE_LOCAL_PORT` 可修改本地端口，默认 5173。

首次运行 `local` 自动迁移数据库并导入 14 章、14 份 PPT 及 PDF 预览、20 个学生账号。**新库不自动生成题库、作业、考试或学生答题记录。** 教师可以直接出题，或按下节显式导入演示活动。已有账号密码和已完成的导入不会因重启而重置。

| 角色 | 新库账号 | 初始密码 |
| --- | --- | --- |
| 教师 | `teacher` | `12345678` |
| 学生 | `student01`–`student20` | `123456` |

这些是本地演示凭证；正式部署应使用独立数据库和自定义初始化密码。详见 [课程使用说明](COURSE-PACK.md)。

## 导入可选演示活动

在已运行过 `local` 或 `enrich` 的数据库中执行：

```powershell
$env:COURSE_DB = Join-Path (Get-Location) 'backend/data/local-demo.sqlite'
npm.cmd --prefix backend run showcase
```

导入 6 项作业、5 场考试、32 道原创试题、30 份作业提交和 33 份考试答卷。包含草稿、未提交、退回修改、已批改、待批阅、重考历史、成绩公布及错题状态，便于查看多数功能。记录为虚构演示数据，不是实际学生成绩或教材原题；相同教学包重复执行不会追加数据。日期按首次导入时间设置，之后不会随重启滚动更新。

`student01` 可查看补交和重考历史；`student03` 有待批阅答卷；`student02` 有已掌握错题；`student20` 没有预置答题记录，可完整体验提交流程。导入前建议按 [备份恢复说明](BACKUP-RESTORE.md) 备份。

## 当前功能

| 模块 | 教师端 | 学生端 |
| --- | --- | --- |
| 课程资料 | 维护章节与课件 | 独立“课程资料”导航，目录、搜索、学习状态筛选、完成进度 |
| 课件 | 上传 PDF、PPT、PPTX、DOC、DOCX，单文件最多 50 MiB | PDF 及已关联预览的 PPT 连续滚动阅读，缩放、下载原文件 |
| 作业 | 发布或存草稿、延期、退回、评分、公布成绩，按全部／未批改／已批改筛选提交 | 文字及附件提交、按业务规则重交或补交、查看评语和成绩 |
| 考试 | 直接添加单选、多选、判断、填空、简答；每题自定义分值、时间、重考及计分规则 | 自动保存草稿、限时交卷、历史答卷与已公布解析 |
| 统计 | 单场考试最高／最低／平均分、及格率、分数段图、每人成绩与状态；作业和考试 CSV 导出 | 查看本人已公布成绩 |
| 错题 | — | 分类、累计错误次数、详情、重练与掌握状态 |
| 互动 | 公告发布／编辑／删除、讨论内容管理 | 查看公告、发帖、评论、回复、点赞和取消点赞 |
| 账号与成员 | 名单导入、成员搜索和分页、课程访问开关、密码重置 | 注册、个人资料、头像和密码修改 |

- 作业附件支持 PDF、DOC、DOCX、TXT，最多 10 MiB。普通重交需在截止前且未批改；退回修改按单独补交期限执行。
- 每题 0.01–1000 分，最多两位小数。客观题自动评分，简答题由教师批阅；填空题支持多空、可接受答案及部分得分。
- 正式考试到期自动结算，教师独立公布成绩和解析。学生开始作答后，试卷内容锁定。
- 学习待办仅显示未完成且尚未截止的作业、考试，以及有效补交期内的退回作业。已交卷考试即使允许重考也不再列入；成绩通知、章节、公告和错题不进入待办。
- 考试统计按最高分或最新一次规则采用成绩，区分缺考、待批阅与真实零分。缺考、待批阅不按零分计算平均分。

课程资料依据提供的 14 份 PPT 编排，与《软件项目管理案例教程》第 5 版的课程主题配套。仓库包含原始课件及 PDF 预览，启动不依赖某台电脑的下载目录。后续上传 PPT 不会自动转换，需要提供关联 PDF；其余 Office 文件可下载。

## 开发与验收

开发时在两个终端分别启动 API 和 Vite。`init` 只创建最小课程和教师；需要章节、课件及学生账号时再执行 `enrich`。

```powershell
npm.cmd --prefix backend run init
npm.cmd --prefix backend run enrich
npm.cmd --prefix backend start
# 另一个终端
npm.cmd --prefix frontend run dev
```

API 默认监听 `127.0.0.1:3100`，Vite 将 `/api/` 代理至 API。环境变量示例见 [backend/.env.example](backend/.env.example)。请确保各终端使用同一 `COURSE_DB`。

```powershell
npm.cmd --prefix backend test
npm.cmd --prefix backend run build
npm.cmd --prefix frontend run build
```

当前后端 26 项测试覆盖角色和课程权限、上传、迁移、五种题型、草稿、批阅、自动交卷、错题、待办、统计与备份恢复。最新浏览器验收步骤见 [测试说明](docs/TESTING.md)，使用隔离数据库，不修改本地教学数据。

## 项目结构

```text
backend/src/                 API、初始化、业务规则和数据导入
backend/migrations/          SQLite 迁移，当前至 013
backend/fixtures/course-slides/  14 份 PPT 与 previews/*.pdf
backend/test/                API 和业务回归测试
frontend/src/               Vue 页面与组件
frontend/dist/              前端构建产物，不提交
backend/data/               本地数据库，不提交
test/course-pack-browser.cjs 当前界面的浏览器验收
deploy/Caddyfile            HTTPS 反向代理配置示例
```

密码以带随机盐的 scrypt 摘要保存；会话使用 HttpOnly Cookie。SQLite 同时保存课件、附件和头像。数据库、备份、日志、依赖、构建产物和 IDE 配置不进入版本库。

## 部署与其他文档

生产环境使用独立服务账号、持久化数据库目录和 HTTPS 反向代理。构建 API 与前端后，分别部署 `backend/dist/` 和 `frontend/dist/`；API 产物目录执行 `npm ci --omit=dev`。配置 `NODE_ENV=production`、`COURSE_ORIGIN=https://实际域名`、绝对路径 `COURSE_DB` 以及 API 的 `COURSE_HOST`、`COURSE_PORT`。首次初始化设置自定义 `COURSE_TEACHER_PASSWORD` 和 `COURSE_INVITE`（均至少 12 字符），执行 `init` 后移除初始化凭证。正式初始化不自动导入演示学生和活动。

网关示例见 [Caddyfile](deploy/Caddyfile)。正式 HTTPS、代理配置、真实师生试用和完整考试时长下的容量仍需在目标环境验收。

- [课程资料与教师使用说明](COURSE-PACK.md)
- [当前版本变更说明](UPGRADE-CURRENT.md)
- [备份与恢复](BACKUP-RESTORE.md)
- [测试与验收](docs/TESTING.md)
- [项目进展与后续工作](ROADMAP.md)
- 历史记录：[V1.2](UPGRADE-V1.2.md)、[V1.3](UPGRADE-V1.3.md)、[权限检查](SECURITY-AUDIT.md)、[压测记录](LOAD-TEST.md)
