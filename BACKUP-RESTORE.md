# 数据备份与恢复

课件、PDF 预览、作业附件和头像与账号、课程、答卷同存 SQLite。Git 不保存运行数据库；若需将当前教学记录带到另一台电脑，应单独备份恢复。

## 选择正在使用的数据库

从项目根目录执行。双击启动使用 `local-demo.sqlite`；不设置环境变量的 npm 命令默认使用 `course.sqlite`。下面显式指定双击启动的数据库，避免备错库：

```powershell
$env:COURSE_DB = Join-Path (Get-Location) 'backend/data/local-demo.sqlite'
$courseBackup = Join-Path (Get-Location) ('backend/backups/course-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.sqlite')
npm.cmd --prefix backend run backup -- $courseBackup
```

备份使用 SQLite 备份 API，校验数据库完整性、外键并生成配套清单，记录版本、字节数和 SHA-256。备份与清单应一起保管。若使用相对路径，经 `npm --prefix backend` 调用时相对 backend 目录解析，因此上述示例均使用绝对路径。

## 校验并恢复到新文件

在同一终端、保留上面的 `$courseBackup` 变量时运行：

```powershell
# 只验证备份和配套清单
npm.cmd --prefix backend run restore -- $courseBackup
# 恢复至尚不存在的新文件
$courseRestored = Join-Path (Get-Location) ('backend/data/restored-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.sqlite')
npm.cmd --prefix backend run restore -- $courseBackup $courseRestored
# 在临时端口检查恢复后的实例
$env:COURSE_DB = $courseRestored
$env:COURSE_LOCAL_PORT = '5174'
npm.cmd --prefix backend run local
```

目标已存在时拒绝覆盖。无清单的旧备份应先在隔离路径使用当前备份工具生成带清单副本。不要直接覆盖正在运行的数据库。

确认登录、成员、章节进度、课件预览、附件、作业批阅及考试成绩后，停止测试服务。在维护窗口停止原服务，切换数据库路径，再启动并检查。保留原库用于回退。双击脚本固定使用 `local-demo.sqlite`；验证恢复库时请使用上述手动命令，避免误回原库。

## 维护与边界

迁移当前至 013。升级前保存已验证备份，回退应用时检查应用和数据库结构兼容性，不能只切换代码。备份时间之后的新增记录需要单独处理。

SQLite 日志模式由内置 SQLite 版本决定，外键、完整同步和等待超时由 `db.js` 配置。受 WAL-reset 缺陷影响的运行时使用回滚日志；旧库仍处于 WAL 时，应停止占用该库的服务后升级或备份。

建议按实际数据丢失容忍度设置定时备份、课堂前后手动备份，并在独立存储中保存数据库及清单。本仓库不自动安装定时任务。后端恢复测试覆盖新文件恢复、附件／头像／答卷保留、错误清单和拒绝覆盖；目标生产环境仍需实际演练。
