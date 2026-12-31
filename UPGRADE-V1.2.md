# SPM-9 阶段零与阶段一交付

> 历史阶段记录：以下环境、数据结构、测试数量和界面描述仅对应当时版本。当前行为见 [README](README.md)、[当前变更](UPGRADE-CURRENT.md) 和 [测试说明](docs/TESTING.md)。

## 升级和回退

工作副本没有 Git 元数据。原数据库保留在 `backend/data/`；本轮只在隔离副本与测试库验证迁移。变更前的两份备份位于 `backend/artifacts/baseline-20261214-140956/`，保管时应按教学数据设定访问权限。课件、头像和作业附件均为 SQLite BLOB，随数据库一并备份。

按 [README](README.md) 备份和执行前后端构建。启动 API 时迁移在单个事务内执行。迁移 008 为历史试卷补充默认分值和练习模式，并增加考试会话和交卷周期唯一索引。迁移 009 增加作业状态和公布记录、课程成员身份、审核名单、密码重置状态、审计和公告已读记录。旧作业仍可在批改后立即显示成绩，旧成员保留入课状态。回退应用时如需回退数据结构，启动上一版配合升级前的独立备份，并单独处理升级后新增的教学记录。

本机 Node.js 24.14.1 内置 SQLite 3.51.2。受影响的 SQLite 使用回滚日志模式；包含 WAL-reset 修复的版本启用 WAL。以单一应用进程服务同一个课程数据库。旧库若仍处于 WAL 模式，升级前先停止使用该库的进程，完成备份后再启动。 [SQLite WAL 版本说明](https://sqlite.org/wal.html#the_wal_reset_bug)

## 业务规则与 API

| 模块 | 行为 | API 和主要源码 |
| --- | --- | --- |
| 考试 | 每题 0.01–1000 分，最多两位小数。客观题使用原有全对判分，简答题按各题分值封顶。每次作答的截止时间取个人时限与全场截止的较早值。后台定期结算，读写入口也会处理过期会话。正式考试须设置全场截止，截止后可独立开放成绩和解析，重考机会随全场截止结束。最高分按已批阅成绩排序，最新一次待批阅时显示待批阅。 | `/exams`、`/exams/:id/start`、`/exams/:id/draft`、`/exams/:id/attempts`、`/exams/:id/release` · `backend/src/learning/exams.js`、`exam-clock.js`、`frontend/src/learning/Exam*` |
| 答卷 | 输入停止后约 2.3 秒同步，持续输入约 5.5 秒同步一次，跳题时尝试立即保存。短暂失败会退避重试。本机副本按账号、课程、试卷和作答轮次隔离，服务端版本冲突会阻止旧答卷覆盖新答卷。到期结算会记录审计信息；存在本机未同步副本时，学生可查看并复制给教师核查。 | `frontend/src/learning/useExamDraft.js`、`ExamCenter.vue` |
| 作业 | 未有提交可编辑核心字段或撤回。已有提交可延期、补充说明、取消及调整公布。退回给出单独的修改期限并保留前次分数审计。教师浏览器提交评分时携带所见版本。旧客户端省略版本时只能批改从未重交的初版。 | `/assignments/:id`、`/assignments/:id/submissions/:submissionId/grade` 和 `/return` · `assignments.js`、`Assignments.vue` |
| 入课与成员 | 学号课程内唯一，昵称与实名分开。正式环境注册须提供邀请码和身份资料；有导入名单时先匹配名单，且由教师开通。教师可搜索、筛选、人工绑定旧账号、停用课程访问、签发一次性临时密码和查看操作结果。凭证有效期 30 分钟，已登录会话失效，首次登录必须换密。 | `/register`、`/session`、`/profile/password`、`/members`、`/members/roster`、`/members/:memberId` 和 `/reset-password` · `app.js`、`profile.js`、`members.js`、`Members.vue` |
| 导出 | 教师按课程或单项导出 UTF-8 BOM CSV。文字字段处理分隔符、换行、引号及公式前缀。保留得分 0，并通过状态列区分未提交、待批改及未公布。 | `/grades/assignments.csv`、`/grades/exams.csv`、`/grades/course.csv` · `course-work.js`、`Stats.vue` |
| 待办 | 从课程数据生成章节、作业、考试、成绩、公告、错题链接。作业临期和考试即将开始采用 24 小时窗口；近期成绩采用 7 天窗口。 | `/todos`、`/announcements/:id/read` · `course-work.js`、`community.js`、`StudentTodos.vue` |

课程业务 API 统一挂载在 `/api/courses/:courseId/learning`。备份、初始化和独立 API 服务的变更位于 `backend/src/backup.js`、`db.js`、`init.js`、`server.js`、`local.js`。审计记录保存有限的动作、对象及分数或状态信息。

## 验收

- 基线后端 6 组通过，前端构建通过，Chrome 桌面和手机师生流程通过。
- 本轮后端执行 `npm --prefix backend test`。新增正式考试时间和分值、自动结算幂等及公示边界、作业流程和待办、CSV、名单和密码重置验证，共 10 组，含重启后的到期结算和错题保密。
- 构建执行 `npm --prefix frontend run build` 与 `npm --prefix backend run build`。
- 浏览器执行 `python test/browser.py`，使用独立数据库、1440×1000 和 390×844 视口。覆盖原五大模块、交卷和草稿断网恢复、待办跳转、成绩下载、成员身份编辑及两个实例的故障隔离。
- 用两份旧库隔离副本升级至版本 9，来源版本分别为 2 和 7。校验旧表记录数、课件字节、外键检查与数据库完整性。

## 后续任务

阶段二先使用包含 SQLite 修复的运行时验证 WAL 和备份，并对 10、30、60、80 人场景执行独立压测，检查操作时延、持久化结果以及高峰期结算。随后完成生产独立环境的恢复演练和小范围真实师生试用。正式域名、证书、真实课程内容和上线验收依赖部署环境及教师确认。
