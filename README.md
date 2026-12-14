# 《项目过程管理》课程学习网站

SPM-9 课程网站提供中文教师端与学生端。演示环境下学生注册后自动加入《项目过程管理》课程，可学习章节、提交作业、参加考试和复习错题。教师可维护课程、批改作业与简答题、发布公告和查看课程统计。师生均可更新个人资料并参与课程讨论。

课件支持在线预览 PDF 及下载 PDF、PPT、PPTX、DOC、DOCX。学习进度按当前课程的已完成章节数除以总章节数计算，以整数百分比显示。

## 本地启动

Windows 可双击项目根目录的 [start-demo.cmd](start-demo.cmd)。启动后会用默认浏览器打开演示站，数据保存在 backend/data/local-demo.sqlite。关闭启动窗口即停止网站。

在 `course-site` 目录运行。推荐 Node.js 24 LTS（最低 24.12）及随附的 npm。Windows PowerShell 如限制脚本执行，可将下文的 `npm` 写为 `npm.cmd`。

```powershell
npm --prefix backend ci
npm --prefix frontend ci
npm --prefix frontend run build
npm --prefix backend run local
```

打开 [本地课程首页](http://127.0.0.1:5173)。首次启动会在 `backend/data/course.sqlite` 建立课程、教师账号、三个示例章节及两页 PDF 讲义。已有数据库时会自动迁移并保留既有记录。建议在升级前使用下文的备份命令留存一份副本。

本地演示默认教师账号为 `teacher`，密码为 `12345678`，仅在新建数据库时写入。正式环境初始化需要独立的强密码。可以将 `backend/.env.example` 复制为 `backend/.env`，配置新库的教师账号与密码。要用独立资料演示，在启动前将 `COURSE_DB` 指向一个新的数据库文件。端口冲突时可设置 `COURSE_LOCAL_PORT`。

### 开发模式

需要修改前端时，先执行 `npm --prefix backend run init`，再分别运行 `npm --prefix backend start` 和 `npm --prefix frontend run dev`。默认 API 监听 `127.0.0.1:3100`，Vite 通过同源 `/api/` 转发。预置课程初始化后，[API 健康检查](http://127.0.0.1:3100/api/health) 返回 `200`。

## 演示步骤

| 周报模块 | 可验收流程 |
| --- | --- |
| 1.1 基础信息管理 | 用预置账号登录教师端。退出后注册学生账号并直接进入课程。在「个人资料」修改姓名、上传头像，输入原密码后更新密码。用学生账号查看和学习课程，教师可新增、编辑和删除章节。 |
| 1.2 课程学习 | 展开章节阅读正文。教师上传课件，学生预览 PDF 或下载原文件。支持 PDF、PPT、PPTX、DOC、DOCX，单文件最多 10 MB。学生点击「标记完成」，刷新后核对进度。无章节时显示「暂无章节」。 |
| 1.3 课程考核 | 教师发布有截止时间的作业，学生提交文字和／或 PDF、DOC、DOCX、TXT 附件（最多 10 MB）。截止前且未批改时可重交。教师核对提交、未提交和批改人数，评分后学生可查看成绩及评语。教师在「题库」添加客观题和简答题，发布固定试卷并选择是否允许重考，以及取最高分或最新一次成绩。学生开始答题后锁定试卷。交卷后系统判客观题，教师批阅简答题，学生查看解析和各次成绩，教师可查看考试统计。 |
| 1.4 个性化学习 | 考试中答错或留空的客观题进入「错题本」。查看章节分类、考试作答、解析及累积错误次数。连续答对两次后状态变为「已掌握」，重练答错或后续考试复错会重新进入「待巩固」。重练独立于考试计分。 |
| 1.5 课程互动 | 教师发布、编辑和删除公告，学生查看所在课程的公告。师生在「课程讨论」发帖、评论、回复及点赞，刷新后保留状态。用户可删除自己的内容，课程教师可处理该课程的违规内容。 |

考试支持两位小数分值、开始与截止时间、单次时长和正式模式。限时答卷以服务器截止前接受的答案结算。正式考试截止后，教师可以分别公布成绩和解析。历史试卷沿用每题 1 分和练习模式。作业支持草稿、延期、退回修改和统一公布。课程统计提供作业、考试和课程成绩 CSV；汇总仅列各项成绩。TXT 附件支持 UTF-8 和带字节序标记的 UTF-16。

正式环境使用课程邀请码和资料核验。教师可在「课程成员」粘贴学号、真实姓名和班级三列导入名单，再审核学生账号并开通课程。教师发起密码重置后，通过单独渠道把 30 分钟有效的一次性凭证交给该学生。

[V1.2 业务规则](UPGRADE-V1.2.md) · [V1.3 工程加固](UPGRADE-V1.3.md)

### 导入课程演示内容

在独立数据库中运行初始化和导入。导入使用项目上一级目录中的三份原始 PPT，为三个章节配套课件，并增加立项专题作业与单元测验。导入支持重复运行。也可以在 `import-demo --` 后传入课件目录。

```powershell
$env:COURSE_DB = Join-Path (Get-Location) 'backend/data/spm9-preview.sqlite'
npm --prefix backend run init
npm --prefix backend run import-demo
npm --prefix backend run local
```

## 验收与复现

```powershell
npm --prefix backend test
npm --prefix backend run build
npm --prefix frontend run build
python -m pip install playwright
python test/browser.py
```

API 测试使用临时 SQLite，覆盖旧库迁移、课程与角色权限、用户资料、资源上传、作业截止和批改锁定、试卷评分与历史、错题复习、交流和备份恢复。浏览器测试需要安装 Google Chrome，通过独立测试库在 1440×1000 和 390×844 两种尺寸走教师与学生流程。手机尺寸测试附加网络限速和 150 毫秒延迟。测试截图位于 `artifacts/`。

故障隔离场景启动两个独立 API 进程和两份数据库。停止本站 API 后，本站静态首页继续可达并提示网络异常，第二个 API 的健康检查仍返回 200。测试使用本地进程，正式域名、证书和反代上线后再进行现场检查。

## 架构与部署

| 边界 | 本站实现 |
| --- | --- |
| Web | Vue 3 和 Vite，通过 HTTP 访问同源 `/api/`。静态产物为 `frontend/dist/`。PDF 预览组件和 worker 首次打开预览时加载。 |
| API | Express 独立进程，构建产物为 `backend/dist/`。运行时环境变量由本站部署配置注入。 |
| 数据 | SQLite 使用单独文件，迁移位于 `backend/migrations/`。课件与业务数据一起备份。SQLite 无网络连接账号，用操作系统上的独立服务账号和数据目录权限隔离访问。 |
| 会话 | 密码按账号使用随机盐进行 scrypt 哈希。会话令牌随机生成，数据库只保存令牌摘要。正式环境使用本站的 host-only `__Host-course_session`，设置 HttpOnly、Secure 和 SameSite。 |
| 网关 | 在本站 HTTPS 域名托管前端，`/api/` 代理到本站独立 API。示例配置见 [Caddyfile](deploy/Caddyfile)。本期没有跨站业务调用。 |

### 构建、发布和回滚

1. 用上述命令分别构建 Web 和 API。将前端产物与 API 产物分别部署到各自的版本目录，例如 `web/releases/<版本>` 和 `api/releases/<版本>`。在 API 版本目录执行 `npm ci --omit=dev`。
2. 使用独立的系统服务账号启动 API，设置 `NODE_ENV=production`、本站的 `COURSE_ORIGIN=https://实际域名`、绝对路径 `COURSE_DB`，及合适的 `COURSE_HOST` 与 `COURSE_PORT`。同宿主机网关部署时保持 API 绑定回环地址。数据库和备份目录应仅由服务账号和运维访问。使用独立于演示库的数据库。首次初始化时注入自定义的 `COURSE_TEACHER_PASSWORD` 与 `COURSE_INVITE`（均至少 12 字符），执行 `npm run init` 后移除这两项初始化环境变量。正式初始化只建立课程和教师账号。
3. 启动 API，修改网关示例中的域名、前端目录和反代地址。将域名解析至网关，启用 TLS，并通过 HTTPS 检查 `/api/health`、登录及课件预览。网关和 API 日志分别用于定位请求失败与后台错误。应用日志不包含登录内容和会话令牌。
4. 单独回滚前端时，将网关静态根目录的 `current` 链接切回上一个版本。单独回滚 API 时，将服务指向上一版本并重启。部署涉及迁移时先备份，并检查旧版兼容性。需要回退数据库时按下节恢复，备份时刻之后的写入需要单独处理。

### 备份与恢复演练

从项目根目录执行以下命令，目标应为新文件。备份使用 SQLite 备份 API，课件、作业附件和头像随数据库保存。使用受 WAL-reset 缺陷影响的 SQLite 运行时，若旧库仍处于 WAL 模式，先关闭使用同一数据库的服务，再升级，或在维护窗口备份。

```powershell
npm --prefix backend run backup -- data/course-backup.sqlite
npm --prefix backend run restore -- data/course-backup.sqlite data/course-restored.sqlite
```

恢复命令会先用配套清单校验备份，再写入全新的数据库文件。将该文件指定为 `COURSE_DB`，并用另一个端口启动恢复实例。核验通过后，在维护窗口停掉原 API、切换服务的数据库路径并重启。保留原数据库用于回退。操作与演练细节见 [备份恢复说明](BACKUP-RESTORE.md)。
