# SPM-9 V1.3 工程加固

> 历史阶段记录：以下环境、数据结构、测试数量和界面描述仅对应当时版本。当前行为见 [README](README.md)、[当前变更](UPGRADE-CURRENT.md) 和 [测试说明](docs/TESTING.md)。

## 本轮变更

| 项目 | 实际交付 |
| --- | --- |
| 版本基线 | 沿用私有远端的 V1.2 提交 9f0c3fe 和 v1.2.0 标签。V1.3 变更留在本地。 |
| SQLite | 验证本机便携入口 Node.js 24.22.3 内置 SQLite 3.54.1，隔离库启用 WAL；全同步写入、外键和 5000 ms busy timeout 保持开启。系统 PATH 的 Node.js 24.14.1 继续走受影响版本的回滚日志。 |
| 认证 | 区分同来源集中登录和单账号高频尝试，增加 Retry-After。校验旧密码摘要格式。主要变更在 app.js 和 security.js。 |
| 文件 | 作业附件在事务间让出事件循环，避开集中上传时持续阻塞实时交卷。保留持久化设置，新增附件 sandbox。主要变更在 assignments.js。 |
| 恢复 | 备份新增完整性校验、SHA-256 和清单，新增只校验及恢复到新路径的命令。实现位于 backup.js、backup-integrity.js、restore.js。 |
| 验证 | 增加角色矩阵、限流、完整恢复、迁移故障回滚和双页面草稿冲突；新增可复跑的历史检查和并发脚本。 |

数据库结构仍为版本 9，V1.3 无新增迁移。旧库备份实际分别由版本 2 和 7 升至 9，逐表比对历史字段、课件字节和原有成员归属，并检查默认每题 1 分、历史练习模式、原成绩可见性及旧成员状态。两份历史库未含学生账号、作业提交或考试答卷，历史成绩和错题语义用合成旧库覆盖。合成测试还验证迁移执行一部分后出错时回滚和修复后重跑。

## 复现和验收

- 后端用 npm --prefix backend test，两套 SQLite 运行时各 14 组测试全部通过。前端用 npm --prefix frontend run build，后端用 npm --prefix backend run build，构建均通过。
- 浏览器用 python test/browser.py。1440×1000 和 390×844 的 Chrome 验收均通过，覆盖待办、成员、CSV、课件、学习进度、作业、草稿断网恢复和双页面版本冲突。
- 历史检查用 node backend/test-tools/check-historical.js 后传入离线备份文件路径。脚本比较包括 BLOB 在内的原列并输出行数。
- 并发测试、性能边界与实际数值见 [压测记录](LOAD-TEST.md)。权限检查和残余边界见 [安全检查](SECURITY-AUDIT.md)。升级备份和恢复步骤见 [备份恢复](BACKUP-RESTORE.md)。

启动前在实际使用的 node 上用 node -p process.versions.sqlite 验证 SQLite 版本。WAL 以含 WAL-reset 修复的运行时为前提，生产部署使用受支持的本地持久化磁盘。升级前保留带清单的备份。切回 v1.2.0 时先停止当前服务，再以独立库检查版本与内容并切换。

本轮的性能结果仅代表本机、短时班级模拟和限定的附件并发。80 人登录 P95 高于 1 秒参考值，完整课时耐久性、生产 TLS 和正式试用仍需现场验证。 [SQLite WAL-reset 说明](https://sqlite.org/wal.html#the_wal_reset_bug) [Node.js 24.22.3 发行说明](https://nodejs.org/en/blog/release/v24.22.3)
