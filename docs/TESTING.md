# 测试与验收

所有命令从项目根目录执行。后端测试使用临时 SQLite；浏览器脚本创建独立临时数据库、独立端口，不修改日常使用的教学库。

## 构建与业务测试

```powershell
npm.cmd --prefix backend test
npm.cmd --prefix backend run build
npm.cmd --prefix frontend run build
```

当前 26 项后端测试覆盖课程和角色权限、文件上传、初始化和重复导入、五种题型、填空部分得分、作业重交和批阅版本、正式考试结算和公布、错题、待办、单场统计、迁移及备份恢复。具体用例见 `backend/test/`，应以本次实际执行输出为准。

## 当前界面浏览器验收

需要已安装 Google Chrome 和 Node 版 Playwright。可临时安装到前端目录，不写入项目依赖清单：

```powershell
npm.cmd --prefix frontend install --no-save --package-lock=false playwright
$env:NODE_PATH = Join-Path (Get-Location) 'frontend/node_modules'
node test/course-pack-browser.cjs
```

若环境已经提供 Playwright，将 `NODE_PATH` 指向该包所在的 `node_modules` 即可。测试启动本地 HTTP 服务，需要允许本机回环连接。

验收覆盖新库考核为空、教师手动发布作业和五种题型、学生提交与作答、自动判分和教师批阅、待办完成后移除、独立资料导航、成员编辑及手机布局。课件预览在 60 页和 185 页资料中滚动至末页并返回，验证没有上一页／下一页按钮。截图写入忽略目录 `artifacts/course-pack/`。

## 手动核对演示功能

按 README 导入可选活动后，使用教师账号核对：

1. 作业筛选全部、未批改、已批改，打开提交附件、评分及退回表单。
2. 每场考试查看试卷、答卷和统计；确认缺考和待批阅显示为空分值，真实零分参与统计。
3. 查看成绩分段图与导出 CSV，核对最高分／最新一次计分规则。
4. 使用 `student01` 查看退回补交和历史，`student03` 查看待批阅，`student20` 从零提交。
5. 完成后返回首页刷新待办，确认已提交和已交卷项目消失；过期任务不显示。
6. 检查公告、讨论及各列表的刷新图标；手机宽度下按钮不遮挡、不造成页面横向溢出。

## 历史脚本

`test/browser.py`、`test/learning_browser.py` 是早期界面验收，包含已移除的题库入口和旧折叠按钮选择器，不能作为当前 UI 的通过依据。当前界面以 `course-pack-browser.cjs` 为准。`backend/test-tools/classroom-load.js` 和 `check-historical.js` 用于专项并发／历史迁移检查，运行方法和既往结果见根目录历史文档。历史压测结果不是本次 UI 改动的性能承诺。
