@echo off
setlocal
pushd "%~dp0" || exit /b 1
where npm.cmd >nul 2>&1
if errorlevel 1 (
    echo Node.js and npm are required. Install Node.js 24 LTS and reopen this file.
    goto failed
)

set "COURSE_DB=%CD%\backend\data\local-demo.sqlite"
if not exist "frontend\dist\index.html" (
    call npm.cmd --prefix frontend run build
    if errorlevel 1 goto failed
)

call npm.cmd --prefix backend run local -- --open
if errorlevel 1 goto failed
popd
exit /b 0

:failed
echo.
echo The course site could not start. See the message above.
pause
popd
exit /b 1
