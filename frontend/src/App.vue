<script setup>
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { api, newRequestKey } from './api.js';
import Icon from './Icon.vue';
import Profile from './Profile.vue';

const PdfViewer = defineAsyncComponent(() => import('./PdfViewer.vue'));
const Assignments = defineAsyncComponent(() => import('./learning/Assignments.vue'));
const Tests = defineAsyncComponent(() => import('./learning/Tests.vue'));
const Community = defineAsyncComponent(() => import('./learning/Community.vue'));
const Stats = defineAsyncComponent(() => import('./learning/Stats.vue'));
const Members = defineAsyncComponent(() => import('./learning/Members.vue'));
const StudentTodos = defineAsyncComponent(() => import('./learning/StudentTodos.vue'));
const inviteRequired = ref(false);
const replacement = reactive({ currentPassword: '', newPassword: '' });
const user = ref(null);
const data = ref(null);
const availableCourses = ref([]);
const mode = ref('login');
const loading = ref(true);
const pending = ref('');
const error = ref('');
const actionError = ref('');
const notice = ref('');
const selected = ref(null);
const dialog = ref(null);
const modal = ref(null);
const modalError = ref('');
const credentials = reactive({ username: '', password: '', name: '', invite: '', student_no: '', real_name: '', class_name: '' });
const chapterForm = reactive({ title: '', description: '', content: '', position: 1 });
const teacher = computed(() => user.value?.role === 'teacher');
const role = computed(() => teacher.value ? '教师端' : '学生端');
const course = computed(() => data.value?.course);
const profileSection = ['profile', '个人资料'];
const sections = computed(() => {
  const chapters = ['chapters', teacher.value ? '章节管理' : '我的课程', 'grid'];
  if (!course.value) return [chapters, profileSection];
  return [chapters, ...(!teacher.value ? [['resources', '课程资料', 'book']] : []), ['announcements', '课程公告', 'file'], ['assignments', '作业', 'edit'],
    ['exams', '在线考试', 'check'],
    ...(teacher.value ? [] : [['mistakes', '错题本', 'book']]), ['posts', '课程讨论', 'chat'],
    ...(teacher.value ? [['stats', '课程统计', 'chart'], ['members', '课程成员', 'grid']] : []), profileSection];
});
const route = ref(location.hash.slice(1));
const section = computed(() => sections.value.find(([key]) => key === route.value.split('/')[0]) ?? sections.value[0]);
const entry = computed(() => Number(route.value.split('/')[1]) || undefined);
const components = {
  members: Members,
  assignments: Assignments, exams: Tests, mistakes: Tests,
  announcements: Community, posts: Community, stats: Stats,
};
function readRoute() { route.value = location.hash.slice(1); }
function navigate(key) {
  if (location.hash !== '#' + key) location.hash = key;
  readRoute();
  window.scrollTo(0, 0);
}
const chapters = computed(() => data.value?.chapters ?? []);
const chapterSearch = ref('');
const chapterState = ref('');
const visibleChapters = computed(() => chapters.value.filter((chapter) =>
  (!chapterState.value || chapter.completed === (chapterState.value === 'completed')) &&
  [chapter.title, chapter.description, chapter.content].some((value) => value?.toLowerCase().includes(chapterSearch.value.toLowerCase()))));
const readingChapters = computed(() => chapters.value.filter((chapter) => chapter.id === selected.value));
async function selectChapter(chapter) {
  selected.value = chapter.id;
  await nextTick();
  document.getElementById('chapter-entry-' + chapter.id)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
}
const navigation = computed(() => [
  ['课程', ['chapters', 'resources', 'announcements', 'members']],
  ['考核', ['assignments', 'exams', 'mistakes', 'stats']],
  ['互动', ['posts']],
].map(([title, keys]) => ({ title, links: sections.value.filter(([key]) => keys.includes(key)) }))
  .filter(({ links }) => links.length));
const progress = computed(() => data.value?.progress);
const percent = computed(() => progress.value?.total
  ? Math.round(progress.value.completed / progress.value.total * 100) : 0);
const materialCount = computed(() => chapters.value.reduce((count, chapter) => count + chapter.materials.length, 0));
const nextChapter = computed(() => chapters.value.find((chapter) => !chapter.completed));
const base = computed(() => '/courses/' + course.value?.id);
const materialPath = (chapter, material) => base.value + '/chapters/' + chapter.id + '/materials/' + material.id;

async function resumeLearning() {
  const chapterId = nextChapter.value?.id;
  if (!chapterId) return;
  navigate('resources');
  chapterSearch.value = chapterState.value = '';
  selected.value = chapterId;
  await nextTick();
  const entry = document.getElementById('chapter-entry-' + chapterId);
  entry?.scrollIntoView({ block: 'start' });
  entry?.querySelector('button')?.focus({ preventScroll: true });
}

function expire() {
  if (dialog.value?.open) dialog.value.close();
  user.value = data.value = selected.value = null;
  availableCourses.value = [];
  credentials.password = '';
  notice.value = '';
  mode.value = 'login';
  actionError.value = '登录已失效，请重新登录。';
}

function report(problem, destination = actionError) {
  if (problem.status === 401 && user.value) expire();
  else destination.value = problem.message;
}

async function reload() {
  loading.value = true;
  error.value = '';
  try {
    const { courses } = await api('/courses');
    availableCourses.value = courses;
    const current = courses.find(({ id }) => id === course.value?.id) ?? courses[0];
    data.value = current ? await api('/courses/' + current.id) : null;
    if (section.value[0] === 'resources' && chapters.value.some(({ id }) => id === entry.value)) selected.value = entry.value;
    if (selected.value !== 0 && !chapters.value.some(({ id }) => id === selected.value)) {
      selected.value = chapters.value[0]?.id ?? null;
    }
  } catch (problem) {
    report(problem, error);
  } finally {
    loading.value = false;
  }
}

async function boot() {
  loading.value = true;
  error.value = '';
  try {
    const session = await api('/session');
    user.value = session.user;
    inviteRequired.value = session.inviteRequired;
    if (user.value && !user.value.mustReset) await reload();
  } catch (problem) {
    report(problem, error);
  } finally {
    loading.value = false;
  }
}
onMounted(() => {
  window.addEventListener('hashchange', readRoute);
  boot();
});
onBeforeUnmount(() => window.removeEventListener('hashchange', readRoute));

async function run(key, action, destination = actionError) {
  if (pending.value) return;
  pending.value = key;
  destination.value = '';
  notice.value = '';
  try {
    await action();
  } catch (problem) {
    report(problem, destination);
  } finally {
    pending.value = '';
  }
}

function switchMode() {
  mode.value = mode.value === 'login' ? 'register' : 'login';
  actionError.value = '';
  credentials.password = '';
}

function authenticate() {
  return run('auth', async () => {
    const registering = mode.value === 'register';
    const result = await api('/' + mode.value, { method: 'POST', body: { ...credentials } });
    user.value = result.user;
    credentials.password = '';
    credentials.invite = '';
    if (registering) notice.value = inviteRequired.value ? '注册成功，请等待课程教师核验并开通。'
      : '注册成功，已加入《项目过程管理》课程。';
    if (!user.value.mustReset) await reload();
  });
}

function changeTemporaryPassword() {
  return run('replace-password', async () => {
    await api('/profile/password', { method: 'PUT', body: replacement });
    replacement.currentPassword = replacement.newPassword = '';
    user.value = (await api('/session')).user;
    await reload();
  });
}

async function openTodo(item) {
  navigate((item.section === 'chapters' ? 'resources' : item.section) + '/' + item.id);
  if (item.section !== 'chapters') return;
  chapterSearch.value = chapterState.value = '';
  selected.value = item.id;
  await nextTick();
  document.getElementById('chapter-entry-' + item.id)?.querySelector('button')?.focus();
}

function signOut() {
  return run('logout', async () => {
    await api('/logout', { method: 'POST' });
    user.value = data.value = selected.value = null;
    availableCourses.value = [];
    mode.value = 'login';
    history.replaceState(null, '', location.pathname + location.search);
    readRoute();
    notice.value = '';
  });
}

function changeCourse(id) {
  return run('change-course', async () => {
    chapterSearch.value = chapterState.value = '';
    data.value = await api('/courses/' + id);
    selected.value = chapters.value[0]?.id ?? null;
    navigate('chapters');
  });
}

function complete(chapter) {
  return run('complete', async () => {
    await api(base.value + '/chapters/' + chapter.id + '/completion', { method: 'PUT' });
    notice.value = '已标记章节完成。';
    await reload();
  });
}

async function show(kind, chapter = null, material = null) {
  modalError.value = '';
  if (kind === 'chapter') Object.assign(chapterForm, chapter ? {
    title: chapter.title, description: chapter.description, content: chapter.content, position: chapter.position,
  } : { title: '', description: '', content: '', position: Math.min(9999, (chapters.value.at(-1)?.position ?? 0) + 1) });
  modal.value = { kind, chapter, material, key: newRequestKey(), file: null };
  await nextTick();
  dialog.value.showModal();
}

function uncomplete(chapter) {
  return run('uncomplete', async () => {
    await api(base.value + '/chapters/' + chapter.id + '/completion', { method: 'DELETE' });
    notice.value = '已恢复为未完成，可重新学习本章。';
    await reload();
  });
}

function saveModal() {
  const current = modal.value;
  return run(current.kind, async () => {
    const { kind, chapter, material, key, file } = current;
    const headers = { 'Idempotency-Key': key };
    if (kind === 'chapter') {
      const path = base.value + '/chapters' + (chapter ? '/' + chapter.id : '');
      const result = await api(path, { method: chapter ? 'PUT' : 'POST', headers, body: { ...chapterForm } });
      selected.value = chapter?.id ?? result.id;
      notice.value = chapter ? '章节修改已保存。' : '章节已发布。';
    }
    if (kind === 'upload') {
      if (!file) throw new Error('请选择课件文件。');
      if (file.size > 50 * 1024 * 1024) throw new Error('单个课件不能超过 50 MB。');
      if (!/\.(pdf|pptx?|docx?)$/i.test(file.name)) throw new Error('请选择支持的课件格式。');
      const body = new FormData();
      body.append('file', file);
      await api(base.value + '/chapters/' + chapter.id + '/materials', { method: 'POST', headers, body });
      notice.value = '课件已上传，学生现在可以查看。';
    }
    if (kind === 'delete') {
      await api(materialPath(chapter, material), { method: 'DELETE' });
      notice.value = '课件已移除。';
    }
    if (kind === 'deleteChapter') {
      await api(base.value + '/chapters/' + chapter.id, { method: 'DELETE' });
      notice.value = '章节已删除。';
    }
    dialog.value.close();
    await reload();
  }, modalError);
}

function download(chapter, material, destination = actionError) {
  return run('download', async () => {
    let response;
    try {
      response = await fetch('/api' + materialPath(chapter, material), { signal: AbortSignal.timeout(60_000) });
    } catch {
      throw new Error('下载连接失败，请检查网络后重试。');
    }
    if (!response.ok) {
      const result = await response.json().catch(() => null);
      throw Object.assign(new Error(result?.message || '下载失败，请稍后重试。'), { status: response.status });
    }
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = material.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }, destination);
}

const modalTitle = computed(() => ({
  chapter: modal.value?.chapter ? '编辑章节' : '新建章节',
  upload: '上传课件',
  preview: modal.value?.material?.name,
  delete: '移除课件',
  deleteChapter: '删除章节',
})[modal.value?.kind]);
const busy = computed(() => Boolean(pending.value));
const modalLocked = computed(() => ['chapter', 'upload', 'delete', 'deleteChapter'].includes(pending.value));
</script>

<template>
  <div v-if="!user" class="auth-shell">
    <section class="auth-cover">
      <div class="brand"><span class="brand-icon"><Icon name="book" /></span><span>课程中心</span></div>
      <div class="cover-content">
        <h1>项目过程管理</h1>
      </div>
    </section>
    <main class="auth-main">
      <section v-if="loading" class="auth-form" role="status">正在检查登录状态…</section>
      <section v-else-if="error" class="auth-form">
        <p class="error" role="alert">{{ error }}</p><button class="primary" @click="boot">重试</button>
      </section>
      <section v-else class="auth-form" aria-labelledby="auth-title">
        <h2 id="auth-title">{{ mode === 'login' ? '登录课程中心' : '注册学生账号' }}</h2>
        <p v-if="mode !== 'login'" class="muted">{{ inviteRequired ? '使用课程邀请码注册，等待教师核验。' : '注册后自动加入《项目过程管理》课程。' }}</p>
        <p v-if="notice" class="success" role="status">{{ notice }}</p>
        <p v-if="actionError" class="error" role="alert">{{ actionError }}</p>
        <form @submit.prevent="authenticate">
          <label v-if="mode === 'register'">{{ inviteRequired ? '昵称' : '姓名' }}<input v-model.trim="credentials.name" required maxlength="40" autocomplete="name"></label>
          <label v-if="mode === 'register' && inviteRequired">课程邀请码<input v-model.trim="credentials.invite" required maxlength="64"></label>
          <template v-if="mode === 'register' && inviteRequired">
            <label>学号<input v-model.trim="credentials.student_no" required maxlength="40"></label>
            <label>真实姓名<input v-model.trim="credentials.real_name" required maxlength="40"></label>
            <label>班级<input v-model.trim="credentials.class_name" required maxlength="80"></label>
          </template>
          <label>账号<input v-model.trim="credentials.username" required pattern="[A-Za-z0-9_]{3,32}"
            placeholder="3–32 位字母、数字或下划线" autocomplete="username" autocapitalize="none"></label>
          <label>密码<input v-model="credentials.password" type="password" required :minlength="mode === 'login' ? 6 : 8" maxlength="128"
            :autocomplete="mode === 'login' ? 'current-password' : 'new-password'" :placeholder="mode === 'login' ? '请输入密码' : '至少 8 个字符'"></label>
          <button class="primary full" :disabled="busy">{{ pending ? '正在提交…' : mode === 'login' ? '登录' : '注册并登录' }}</button>
        </form>
        <div class="auth-switch">{{ mode === 'login' ? '还没有学生账号？' : '已有账号？' }}
          <button class="text-button" :disabled="busy" @click="switchMode">{{ mode === 'login' ? '注册学生账号' : '返回登录' }}</button>
        </div>
      </section>
    </main>
  </div>

  <main v-else-if="user.mustReset" class="auth-main">
    <form class="auth-form" @submit.prevent="changeTemporaryPassword">
      <h2>修改临时密码</h2>
      <p v-if="actionError" class="error" role="alert">{{ actionError }}</p>
      <label>临时密码<input v-model="replacement.currentPassword" type="password" required autocomplete="current-password"></label>
      <label>新密码<input v-model="replacement.newPassword" type="password" required minlength="8" maxlength="128" autocomplete="new-password"></label>
      <button class="primary" :disabled="busy">保存新密码</button>
      <button class="outline" type="button" :disabled="busy" @click="signOut">退出登录</button>
    </form>
  </main>
  <div v-else class="workspace">
    <a class="skip-link" href="#main-content">跳到主要内容</a>
    <aside class="sidebar">
      <div class="brand"><span class="brand-icon"><Icon name="book" /></span><span>课程中心<small>项目过程管理</small></span></div>
      <div class="sidebar-body">
        <nav aria-label="课程导航">
          <div v-for="group in navigation" :key="group.title" class="nav-group">
            <p class="sidebar-caption">{{ group.title }}</p>
            <a v-for="[key, label, icon] in group.links" :key="key" :href="'#' + key"
              :aria-current="section[0] === key ? 'page' : undefined" @click.prevent="navigate(key)">
              <Icon :name="icon" :size="17" />{{ label }}
            </a>
          </div>
        </nav>
      </div>
      <div class="side-account">
        <a class="account-link" href="#profile" aria-label="个人资料" title="个人资料"
          :aria-current="section[0] === 'profile' ? 'page' : undefined" @click.prevent="navigate('profile')">
          <span class="avatar" aria-hidden="true"><img v-if="user.avatarVersion" :src="'/api/profile/avatar?v=' + user.avatarVersion"
            alt=""><span v-else>{{ user.name.slice(0, 1) }}</span></span>
          <span class="account-text"><strong>{{ user.name }}</strong><span>个人资料</span></span>
        </a>
        <button class="signout" aria-label="退出登录" title="退出登录" :disabled="busy" @click="signOut"><Icon name="logout" :size="18" /></button>
      </div>
    </aside>

    <main id="main-content" tabindex="-1" class="main-content">
      <header class="topbar">
        <span>{{ role }}</span><span class="slash">/</span>{{ section[1] }}
        <select v-if="availableCourses.length > 1" class="course-switch" aria-label="切换课程" :value="course?.id"
          :disabled="busy || loading" @change="changeCourse(Number($event.target.value))">
          <option v-for="option in availableCourses" :key="option.id" :value="option.id">{{ option.title }}</option>
        </select>
      </header>
      <div class="content">
        <p v-if="notice" class="success" role="status">{{ notice }}</p>
        <p v-if="actionError" class="error" role="alert">{{ actionError }}</p>
        <p v-if="loading" class="loading" role="status">正在加载课程数据…</p>
        <div v-if="error" class="error" role="alert">{{ error }} <button class="outline" :disabled="loading" @click="reload">重试</button></div>

        <Profile v-if="section[0] === 'profile'" :user="user" :role="role" @updated="user = $event" @expired="expire" />
        <template v-else-if="course && ['chapters', 'resources'].includes(section[0])">
          <div v-if="section[0] === 'chapters'" class="course-overview">
            <header class="course-hero">
              <div>
                <h1>{{ course.title }}</h1>
                <p class="course-description">{{ course.description }}</p>
              </div>
            </header>
            <section v-if="!teacher" class="progress-panel" aria-labelledby="progress-title">
              <div class="progress-top"><h2 id="progress-title">我的学习进度</h2><strong v-if="progress.total">{{ percent }}%</strong></div>
              <template v-if="progress.total">
                <progress :value="progress.completed" :max="progress.total" aria-labelledby="progress-title"></progress>
                <p>已完成 {{ progress.completed }} / {{ progress.total }} 章</p>
                <button v-if="nextChapter" class="primary resume-learning" @click="resumeLearning">{{ progress.completed ? '继续学习' : '开始学习' }}</button>
                <p v-else class="done">已完成全部章节</p>
              </template>
              <p v-else>暂无章节</p>
            </section>
            <section v-else class="progress-panel" aria-labelledby="course-resources-title">
              <div class="progress-top"><h2 id="course-resources-title">教学资源</h2></div>
              <dl class="course-counts">
                <div><dt>章节</dt><dd>{{ chapters.length }}</dd></div>
                <div><dt>课件</dt><dd>{{ materialCount }}</dd></div>
              </dl>
            </section>
          </div>

          <StudentTodos v-if="!teacher && section[0] === 'chapters'" :key="course.id + '-' + progress.completed" :course-id="course.id" @open="openTodo" @expired="expire" />
          <header v-if="section[0] === 'resources'" class="section-heading"><div><h1 class="resources-page-title">课程资料</h1><p>{{ chapters.length }} 个章节 · {{ materialCount }} 份课件</p></div></header>
          <div v-if="teacher || section[0] === 'resources'" class="learning-layout"><div class="learning-column">
          <section class="chapters" aria-labelledby="chapter-title">
            <div class="section-heading">
              <div><h2 id="chapter-title">{{ teacher ? '章节内容' : '章节学习' }}</h2></div>
              <button v-if="teacher" class="primary" :disabled="busy || loading" @click="show('chapter')"><Icon name="plus" :size="18" />新建章节</button>
            </div>
            <p v-if="!chapters.length" class="empty">暂无章节{{ teacher ? '，可以先新建一个章节。' : '，请等待教师发布。' }}</p>
            <article v-for="chapter in readingChapters" :key="chapter.id" :id="'chapter-entry-' + chapter.id"
              class="chapter" :class="{ expanded: selected === chapter.id }">
              <h3>
                <div class="chapter-heading">
                  <span class="chapter-number">{{ String(chapters.indexOf(chapter) + 1).padStart(2, '0') }}</span>
                  <span class="chapter-title">{{ chapter.title }}</span>
                  <span v-if="teacher" class="chapter-meta">{{ chapter.materials.length }} 份课件</span>
                  <span v-else class="chapter-meta" :class="{ done: chapter.completed }">{{ chapter.completed ? '已完成' : '未完成' }}</span>
                </div>
              </h3>
              <div v-show="selected === chapter.id" :id="'chapter-' + chapter.id" class="chapter-body">
                <p v-if="chapter.description" class="chapter-description">{{ chapter.description }}</p>
                <section v-if="chapter.content" class="chapter-reading">
                  <h4>学习内容</h4>
                  <p>{{ chapter.content }}</p>
                </section>
                <section class="chapter-resources">
                  <div class="material-heading">
                    <h4>章节课件</h4>
                    <div v-if="teacher" class="button-row">
                      <button class="outline" :disabled="busy" @click="show('chapter', chapter)"><Icon name="edit" :size="16" />编辑章节</button>
                      <button class="outline" :disabled="busy" @click="show('upload', chapter)"><Icon name="upload" :size="16" />上传课件</button>
                      <button class="text-button danger-text" :disabled="busy" @click="show('deleteChapter', chapter)">删除章节</button>
                    </div>
                  </div>
                  <p v-if="!chapter.materials.length" class="material-empty">暂无课件</p>
                  <ul v-else class="materials">
                    <li v-for="material in chapter.materials" :key="material.id">
                      <span class="file-icon"><Icon name="file" :size="19" /></span>
                      <div class="file-info"><strong>{{ material.name }}</strong><small>{{ material.extension.toUpperCase() }} · {{ Math.ceil(material.size / 1024) }} KB</small></div>
                      <div class="button-row file-actions">
                        <button v-if="material.extension === 'pdf' || material.preview" class="text-button" :disabled="busy" @click="show('preview', chapter, material)">预览</button>
                        <button class="text-button" :disabled="busy" @click="download(chapter, material)">{{ pending === 'download' ? '下载中…' : '下载' }}</button>
                        <button v-if="teacher" class="text-button danger-text" :disabled="busy" @click="show('delete', chapter, material)">移除</button>
                      </div>
                    </li>
                  </ul>
                </section>
                <div v-if="!teacher" class="complete-row">
                  <span v-if="chapter.completed" class="done"><Icon name="check" :size="16" />本章已完成</span>
                  <button v-if="chapter.completed" class="text-button" :disabled="busy || loading" @click="uncomplete(chapter)">重新学习</button>
                  <button v-else class="outline" :disabled="busy || loading" @click="complete(chapter)"><Icon name="check" :size="16" />{{ pending === 'complete' ? '正在保存…' : '标记完成' }}</button>
                </div>
              </div>
            </article>
          </section>
          </div>
          <aside class="course-resources" aria-labelledby="course-resources-heading">
            <header><h2 id="course-resources-heading">课程目录</h2><p>{{ chapters.length }} 个章节 · {{ materialCount }} 份课件</p></header>
            <div class="resource-filters">
              <label>搜索章节<input v-model.trim="chapterSearch" type="search" placeholder="章节名称或知识点"></label>
              <label v-if="!teacher">学习状态<select v-model="chapterState"><option value="">全部章节</option><option value="incomplete">未完成</option><option value="completed">已完成</option></select></label>
            </div>
            <nav class="chapter-directory" aria-label="课程章节目录"><ol>
              <li v-for="chapter in visibleChapters" :key="chapter.id"><button type="button" :aria-current="selected === chapter.id ? 'true' : undefined" @click="selectChapter(chapter)">
                <span class="directory-number">{{ String(chapters.indexOf(chapter) + 1).padStart(2, '0') }}</span>
                <span class="directory-title">{{ chapter.title }}<small>{{ chapter.materials.length }} 份课件<span v-if="!teacher"> · {{ chapter.completed ? '已完成' : '未完成' }}</span></small></span>
              </button></li>
            </ol></nav>
            <p v-if="!visibleChapters.length" class="directory-empty">没有匹配的章节</p>
          </aside></div>
        </template>
        <template v-else-if="course">
          <Suspense>
            <component :is="components[section[0]]" :key="course.id + '-' + route" :section="section[0]" :entry="entry"
              :course-id="course.id" :teacher="teacher"
              v-bind="components[section[0]] === Tests ? { chapters, userId: user.id } : {}" @expired="expire" />
            <template #fallback><p class="loading" role="status">正在加载页面…</p></template>
          </Suspense>
        </template>
        <p v-else-if="!loading && !error" class="empty">{{ teacher ? '暂无课程，请检查课程初始化配置。' : '暂无可用课程。请联系课程教师确认入课状态。' }}</p>
      </div>
    </main>
  </div>

  <dialog ref="dialog" :class="{ 'preview-dialog': modal?.kind === 'preview' }" aria-labelledby="dialog-title"
    @close="modal = null" @cancel="modalLocked && $event.preventDefault()">
    <template v-if="modal">
      <header class="dialog-heading"><h2 id="dialog-title">{{ modalTitle }}</h2>
        <button class="icon-close" type="button" aria-label="关闭" title="关闭" :disabled="modalLocked" @click="dialog.close()">×</button>
      </header>
      <div class="dialog-body">
        <p v-if="modalError" class="error" role="alert">{{ modalError }}</p>
        <template v-if="modal.kind === 'preview'">
          <button class="text-button" :disabled="busy" @click="download(modal.chapter, modal.material, modalError)">
            {{ pending === 'download' ? '下载中…' : '下载原文件' }}
          </button>
          <Suspense>
            <PdfViewer :url="'/api' + materialPath(modal.chapter, modal.material) + '?preview=1'"
              :title="modal.material.name" @expired="expire" />
            <template #fallback><p role="status">正在加载预览组件…</p></template>
          </Suspense>
        </template>
        <form v-else @submit.prevent="saveModal">
          <fieldset :disabled="busy">
            <template v-if="modal.kind === 'chapter'">
              <label>章节标题<input v-model.trim="chapterForm.title" required maxlength="100"></label>
              <label>章节简介<textarea v-model.trim="chapterForm.description" maxlength="1000" rows="3"></textarea></label>
              <label>章节正文<textarea v-model.trim="chapterForm.content" maxlength="6000" rows="6" placeholder="输入学习要点、案例或练习内容"></textarea></label>
              <label>排序<input v-model.number="chapterForm.position" required type="number" min="1" max="9999"></label>
            </template>
            <template v-if="modal.kind === 'upload'">
              <p>上传至「{{ modal.chapter.title }}」。支持 PDF、PPT、PPTX、DOC、DOCX，单文件最多 50 MB。</p>
              <label>选择课件<input type="file" required accept=".pdf,.ppt,.pptx,.doc,.docx"
                @change="modal.file = $event.target.files[0]; modal.key = newRequestKey(); modalError = ''"></label>
            </template>
            <p v-if="modal.kind === 'delete'">确定移除「{{ modal.material.name }}」？移除后学生将无法访问此课件。</p>
            <p v-if="modal.kind === 'deleteChapter'">删除「{{ modal.chapter.title }}」会同时移除本章课件和本章学习进度。</p>
            <button :class="['delete', 'deleteChapter'].includes(modal.kind) ? 'danger' : 'primary'">
              {{ pending ? '正在提交…' : modal.kind === 'delete' ? '确认移除' : modal.kind === 'deleteChapter' ? '确认删除章节' : modal.kind === 'upload' ? '开始上传' : '保存章节' }}
            </button>
          </fieldset>
        </form>
      </div>
    </template>
  </dialog>
</template>
