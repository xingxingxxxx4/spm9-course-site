"""Browser acceptance against built frontend and temporary database. Run from any directory."""
from base64 import b64decode
import os
import socket
import subprocess
import time
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.error import HTTPError, URLError
from urllib.request import urlopen
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright
from learning_browser import exercise_learning

ROOT = Path(__file__).resolve().parents[1]
ARTIFACTS = ROOT / "artifacts"
SAMPLE = next((ROOT / "backend" / "fixtures").glob("*.pdf"))
AVATAR = b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9YQAAAAASUVORK5CYII=")


def unused_port():
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        return listener.getsockname()[1]


def wait_for(url, process):
    for _ in range(100):
        if process.poll() is not None:
            raise RuntimeError(f"进程已退出：{process.args}")
        try:
            with urlopen(url, timeout=1) as response:
                if response.status == 200:
                    return
        except (URLError, TimeoutError):
            time.sleep(0.1)
    raise RuntimeError(f"服务启动超时：{url}")


def status(url):
    try:
        with urlopen(url, timeout=4) as response:
            return response.status
    except HTTPError as error:
        return error.code
    except URLError:
        return None


def assert_fits(page):
    assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")


def sign_in(page, username, password):
    page.get_by_label("账号", exact=True).fill(username)
    page.get_by_label("密码", exact=True).fill(password)
    page.get_by_label("密码", exact=True).press("Enter")


def exercise_profile(page):
    page.get_by_role("link", name="个人资料", exact=True).click()
    expect(page.get_by_role("heading", name="个人资料")).to_be_visible()
    page.get_by_label("显示姓名").fill("演示学生·更新")
    page.get_by_role("button", name="保存姓名").click()
    expect(page.get_by_text("姓名已更新。")).to_be_visible()
    page.get_by_label("选择头像").set_input_files(
        {"name": "avatar.png", "mimeType": "image/png", "buffer": AVATAR}
    )
    page.get_by_role("button", name="上传头像").click()
    expect(page.get_by_text("头像已更新。")).to_be_visible()
    page.reload(wait_until="networkidle")
    expect(page.get_by_label("显示姓名")).to_have_value("演示学生·更新")
    page.wait_for_function("document.querySelector('.profile-avatar img')?.naturalWidth === 1")
    assert_fits(page)
    page.get_by_role("button", name="移除头像").click()
    expect(page.get_by_text("已恢复默认头像。")).to_be_visible()
    page.get_by_label("原密码", exact=True).fill("WrongPassword2026!")
    page.get_by_label("新密码", exact=True).fill("BetterPassword2026!")
    page.get_by_label("确认新密码").fill("BetterPassword2026!")
    page.get_by_role("button", name="更新密码").click()
    expect(page.get_by_role("alert")).to_contain_text("原密码不正确")
    page.get_by_label("原密码", exact=True).fill("TestPassword2026!")
    page.get_by_role("button", name="更新密码").click()
    expect(page.get_by_text("密码已更新。")).to_be_visible()
    page.get_by_label("原密码", exact=True).fill("BetterPassword2026!")
    page.get_by_label("新密码", exact=True).fill("TestPassword2026!")
    page.get_by_label("确认新密码").fill("TestPassword2026!")
    page.get_by_role("button", name="更新密码").click()
    expect(page.get_by_text("密码已更新。")).to_be_visible()
    page.get_by_role("link", name="我的课程").click()


def exercise(browser, url, mobile):
    name = "mobile" if mobile else "desktop"
    width, height = (390, 844) if mobile else (1440, 1000)
    context = browser.new_context(viewport={"width": width, "height": height},
                                  is_mobile=mobile, has_touch=mobile, accept_downloads=True)
    page = context.new_page()
    if mobile:
        network = context.new_cdp_session(page)
        network.send("Network.enable")
        network.send("Network.emulateNetworkConditions", {
            "offline": False, "latency": 150, "downloadThroughput": 200_000, "uploadThroughput": 90_000,
        })
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(url, wait_until="networkidle")
    expect(page.get_by_role("heading", name="登录课程中心")).to_be_visible()
    assert_fits(page)
    if not mobile:
        page.screenshot(path=ARTIFACTS / "desktop-login.png", full_page=True)
    sign_in(page, "teacher", "CourseTeacher2026!")
    expect(page.get_by_role("heading", name="章节管理")).to_be_visible()
    assert_fits(page)
    page.get_by_role("button", name="新建章节").click()
    dialog = page.get_by_role("dialog")
    title = f"项目验收演练 {name}"
    page.get_by_label("章节标题").fill(title)
    page.get_by_label("章节简介").fill("比较计划交付物和实际项目成果。")
    page.get_by_label("章节正文").fill("用验收记录逐项核对交付成果。")
    page.get_by_label("排序").fill("1")
    dialog.get_by_role("button", name="保存章节").click()
    expect(page.get_by_text("章节已发布。")).to_be_visible()
    section = page.locator("article").filter(has_text=title)
    section.get_by_role("button", name="编辑章节").click()
    page.get_by_label("章节标题").fill(title + "（更新）")
    dialog.get_by_role("button", name="保存章节").click()
    expect(page.get_by_text("章节修改已保存。")).to_be_visible()
    section.get_by_role("button", name="上传课件").click()
    dialog.get_by_label("选择课件").set_input_files(
        {"name": "超限.pdf", "mimeType": "application/pdf", "buffer": b"x" * (10 * 1024 * 1024 + 1)}
    )
    dialog.get_by_role("button", name="开始上传").click()
    expect(dialog.get_by_role("alert")).to_contain_text("10 MB")
    dialog.get_by_label("选择课件").set_input_files(SAMPLE)
    dialog.get_by_role("button", name="开始上传").click()
    expect(page.get_by_text("课件已上传，学生现在可以查看。")).to_be_visible(timeout=10000)
    expect(section.get_by_text(SAMPLE.name)).to_be_visible()
    assert_fits(page)
    page.screenshot(path=ARTIFACTS / f"{name}-teacher.png", full_page=True)
    page.get_by_role("button", name="退出登录").click()
    page.get_by_role("button", name="注册学生账号").click()
    username = f"student_{uuid4().hex[:10]}"
    page.get_by_label("姓名").fill("演示学生")
    page.get_by_label("账号", exact=True).fill(username)
    page.get_by_label("密码", exact=True).fill("TestPassword2026!")
    page.get_by_role("button", name="注册并登录").click()
    expect(page.get_by_role("heading", name="课程章节")).to_be_visible()
    expect(page.get_by_text("注册成功，已加入《项目过程管理》课程。")).to_be_visible()
    assert_fits(page)
    exercise_profile(page)
    section = page.locator("article").filter(has_text=title)
    toggle = section.get_by_role("button", name=title, exact=False)
    toggle.focus()
    toggle.press("Enter")
    expect(section.get_by_text("用验收记录逐项核对交付成果。")).to_be_visible()
    section.get_by_role("button", name="预览").click()
    canvas = dialog.locator("canvas")
    expect(canvas).to_be_visible(timeout=25000)
    assert canvas.evaluate("""c => {
        const pixel = c.getContext('2d').getImageData(20, 20, 1, 1).data;
        return pixel[2] > pixel[0] && pixel[3] === 255;
    }""")
    expect(dialog.get_by_text("第 1 / 2 页")).to_be_visible()
    page.screenshot(path=ARTIFACTS / f"{name}-preview.png")
    dialog.get_by_role("button", name="放大").click()
    expect(dialog.get_by_role("region", name="放大的课件页面")).to_be_visible()
    assert_fits(page)
    dialog.get_by_role("button", name="适合宽度").click()
    dialog.get_by_role("button", name="下一页").click()
    expect(dialog.get_by_text("第 2 / 2 页")).to_be_visible()
    page.keyboard.press("Escape")
    expect(dialog).not_to_be_visible()
    with page.expect_download() as download:
        section.get_by_role("button", name="下载", exact=True).click()
    assert download.value.suggested_filename == SAMPLE.name
    assert Path(download.value.path()).read_bytes() == SAMPLE.read_bytes()
    section.get_by_role("button", name="标记完成").click()
    expect(section.get_by_text("本章已完成")).to_be_visible()
    count = page.locator("article").count()
    progress = page.get_by_text(f"已完成 1 / {count} 章")
    expect(progress).to_be_visible()
    page.reload(wait_until="networkidle")
    expect(progress).to_be_visible()
    page.get_by_role("button", name="退出登录").click()
    sign_in(page, username, "TestPassword2026!")
    expect(progress).to_be_visible()
    assert_fits(page)
    page.screenshot(path=ARTIFACTS / f"{name}-student.png", full_page=True)
    exercise_learning(page, username, name, SAMPLE, ARTIFACTS, sign_in, assert_fits)
    assert not errors, errors
    context.close()
    print(f"{name}: 章节维护、注册自动入课、设置资料和密码、课件预览下载、学习进度和重新登录均通过")


def main():
    ARTIFACTS.mkdir(exist_ok=True)
    with TemporaryDirectory(prefix="course-browser-") as directory:
        api_port, web_port, second_port = [unused_port() for _ in range(3)]
        url = f"http://127.0.0.1:{web_port}"
        api_url = f"http://127.0.0.1:{api_port}"
        second_url = f"http://127.0.0.1:{second_port}"
        environment = dict(os.environ, NODE_ENV="test", COURSE_ORIGIN=url,
                           COURSE_TEACHER="teacher", COURSE_TEACHER_PASSWORD="CourseTeacher2026!",
                           COURSE_INVITE="PROCESS-2026", COURSE_HOST="127.0.0.1")
        processes = []

        def start_api(port, name):
            env = dict(environment, COURSE_DB=str(Path(directory) / name), COURSE_PORT=str(port))
            subprocess.run(["node", "src/init.js"], cwd=ROOT / "backend" / "dist", env=env, check=True)
            process = subprocess.Popen(["node", "src/server.js"], cwd=ROOT / "backend" / "dist", env=env)
            processes.append(process)
            wait_for(f"http://127.0.0.1:{port}/api/health", process)
            return process

        try:
            api = start_api(api_port, "course.sqlite")
            start_api(second_port, "other-course.sqlite")
            web = subprocess.Popen(
                ["node", "node_modules/vite/bin/vite.js", "preview", "--host", "127.0.0.1", "--port", str(web_port),
                 "--bypass-lock"],
                cwd=ROOT / "frontend", env=dict(environment, COURSE_API_TARGET=api_url),
            )
            processes.append(web)
            wait_for(url, web)
            with sync_playwright() as playwright:
                browser = playwright.chromium.launch(channel="chrome")
                exercise(browser, url, mobile=False)
                exercise(browser, url, mobile=True)
                api.terminate()
                api.wait(timeout=5)
                assert status(url) == 200
                assert status(api_url + "/api/health") is None
                assert status(second_url + "/api/health") == 200
                isolated = browser.new_page()
                isolated.goto(url)
                expect(isolated.get_by_role("alert")).to_contain_text("重试")
                expect(isolated.get_by_role("button", name="重试")).to_be_visible()
                print("故障隔离：课程 API 停止时，本站静态首页仍可访问并显示重试，另一独立 API 与数据库仍健康")
                browser.close()
        finally:
            for process in reversed(processes):
                if process.poll() is None:
                    process.terminate()
                    process.wait(timeout=5)


if __name__ == "__main__":
    main()
