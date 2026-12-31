<script setup>
import RefreshButton from './RefreshButton.vue';
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { formatTime, useLearning } from './useLearning.js';
import Feedback from './Feedback.vue';

const props = defineProps({ courseId: Number, teacher: Boolean, entry: Number });
const emit = defineEmits(['expired']);
const { pending, busy, error, notice, request, run, commit, attachmentUrl } = useLearning(props, emit);
const rows = ref(null);
const creating = ref(false);
const detail = ref(null);
const gradingFilter = ref('all');
const filteredSubmissions = computed(() => (detail.value?.submissions ?? []).filter((item) =>
  gradingFilter.value === 'all' || (gradingFilter.value === 'graded' ? item.graded_at != null : item.graded_at == null)));
const create = reactive({ title: '', instructions: '', deadline: '', max_score: 100, grades_open: true });
const draft = ref('');
const editingSubmission = ref(false);
const instructionSections = computed(() => (detail.value?.assignment.instructions ?? '').split(/\n\s*\n/).map((block) => {
  const lines = block.trim().split('\n');
  return lines.length > 1 ? { title: lines.shift(), body: lines.join('\n') } : { title: '', body: lines[0] };
}));
const form = ref(null);
const returns = reactive({});
const localTime = (value) => new Date(value - new Date(value).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const canSubmit = computed(() => {
  const item = detail.value?.assignment;
  const mine = mySubmission.value;
  if (!item || item.state !== 'published') return false;
  if (mine?.return_until != null) return now.value < mine.return_until;
  return !mine?.submission_locked && !mine?.graded_at && !deadlinePassed.value;
});
const fileInput = ref(null);
const grades = reactive({});
const mySubmission = computed(() => detail.value?.submissions[0]);
const now = ref(null);
const deadlinePassed = computed(() => detail.value && now.value >= detail.value.assignment.deadline);
let clock;
let clockSample;

function syncClock(serverNow) {
  clockSample = { serverNow, receivedAt: performance.now() };
  now.value = serverNow;
}

async function load() {
  const result = await request('/assignments');
  syncClock(result.server_now);
  rows.value = result.assignments;
}
onMounted(() => {
  clock = setInterval(() => {
    if (!clockSample) return;
    now.value = clockSample.serverNow + performance.now() - clockSample.receivedAt;
  }, 1000);
  run('load', async () => {
    await load();
    if (props.entry) await read(props.entry);
  });
});
onBeforeUnmount(() => clearInterval(clock));

async function read(id) {
  const result = await request('/assignments/' + id);
  syncClock(result.server_now);
  detail.value = result;
  editingSubmission.value = false;
  if (!detail.value.submissions.length) gradingFilter.value = 'all';
  form.value = null;
  draft.value = mySubmission.value?.body ?? '';
  for (const { id: submission, score, feedback, submitted_at } of detail.value.submissions) {
    grades[submission] = { score: score ?? '', feedback: feedback ?? '', submitted_at };
  }
}

function publish(state = 'published') {
  run('publish', async () => {
    const deadline = new Date(create.deadline).getTime();
    await commit('/assignments', { ...create, deadline, state });
    Object.assign(create, { title: '', instructions: '', deadline: '', max_score: 100, grades_open: true });
    await load();
    creating.value = false;
  }, state === 'draft' ? '作业草稿已保存。' : '作业已发布。');
}

function beginEdit() {
  const item = detail.value.assignment;
  form.value = { ...item, deadline: localTime(item.deadline), grades_open: Boolean(item.grades_open) };
}
function saveAssignment() {
  return run('save', async () => {
    const id = detail.value.assignment.id;
    const original = detail.value.assignment.deadline;
    const deadline = form.value.deadline === localTime(original) ? original : new Date(form.value.deadline).getTime();
    const body = { ...form.value, deadline };
    await request('/assignments/' + id, { method: 'PUT', body });
    await Promise.all([read(id), load()]);
  }, '作业设置已更新。');
}
function returnWork(submission) {
  return run('return', async () => {
    const id = detail.value.assignment.id;
    await request('/assignments/' + id + '/submissions/' + submission.id + '/return', {
      method: 'PUT', body: { submitted_at: submission.submitted_at, return_until: new Date(returns[submission.id]).getTime() },
    });
    await Promise.all([read(id), load()]);
  }, '已退回学生修改。');
}

function submit() {
  run('submit', async () => {
    const file = fileInput.value?.files[0];
    if (file?.size > 10 * 1024 * 1024) throw new Error('附件不能超过 10 MB。');
    const body = new FormData();
    body.append('body', draft.value);
    if (file) body.append('attachment', file);
    const id = detail.value.assignment.id;
    await request('/assignments/' + id + '/submission', { method: 'PUT', body });
    if (fileInput.value) fileInput.value.value = '';
    await Promise.all([read(id), load()]);
  }, '作业已提交。');
}

function grade(submission) {
  run('grade', async () => {
    const id = detail.value.assignment.id;
    await request('/assignments/' + id + '/submissions/' + submission + '/grade', {
      method: 'PUT', body: grades[submission],
    });
    await Promise.all([read(id), load()]);
  }, '评分与评语已保存。');
}
</script>

<template>
  <section class="module assignments-module">
    <header class="section-heading page-toolbar"><div class="page-title-group"><button v-if="detail" class="text-button page-back" aria-label="返回作业列表" :disabled="busy" @click="detail = null"><span aria-hidden="true">←</span>返回作业列表</button><h2>作业</h2></div>
      <div v-if="detail" class="button-row page-actions">
        <a v-if="teacher && detail.assignment.state !== 'draft'" class="outline"
          :href="'/api/courses/' + courseId + '/learning/grades/assignments.csv?id=' + detail.assignment.id">导出本作业成绩</a>
        <RefreshButton v-if="teacher" :disabled="busy" @click="run('load', () => read(detail.assignment.id))" label="刷新作业" />
      </div>
      <div v-else class="button-row page-actions">
        <button v-if="teacher" class="primary" :disabled="busy" :aria-expanded="creating" aria-controls="assignment-create" @click="creating = !creating">发布作业</button>
        <RefreshButton :disabled="busy" @click="run('load', load)" label="刷新列表" />
      </div>
    </header>
    <Feedback v-bind="{ pending, error, notice }" />
    <template v-if="!detail">
      <section v-if="teacher && creating" id="assignment-create" class="module-card create-panel">
        <header class="create-panel-heading"><h3>发布作业</h3><button class="icon-close" :disabled="busy" aria-label="关闭作业表单" title="关闭" @click="creating = false">×</button></header>
        <form class="module-form" @submit.prevent="publish($event.submitter?.value || 'published')">
          <label>作业标题<input v-model.trim="create.title" required maxlength="100"></label>
          <label>作业要求<textarea v-model.trim="create.instructions" rows="3" required maxlength="3000"></textarea></label>
          <div class="module-grid">
            <label>截止时间（本地时间）<input v-model="create.deadline" type="datetime-local" required></label>
            <label>满分<input v-model.number="create.max_score" required type="number" min="1" max="1000"></label>
          </div>
          <label class="choice-inline"><input v-model="create.grades_open" type="checkbox">批改后立即公布成绩</label>
          <div class="button-row">
            <button class="primary" :disabled="busy">发布作业</button>
            <button class="outline" value="draft" :disabled="busy">保存为草稿</button>
          </div>
        </form>
      </section>
      <p v-if="rows && !rows.length" class="empty">暂无作业</p>
      <ul v-else-if="rows" class="module-list">
        <li v-for="item in rows" :key="item.id" class="module-row">
          <div>
            <h3>{{ item.title }}</h3>
            <p v-if="teacher">{{ { draft: '草稿', published: '已发布', cancelled: '已取消' }[item.state] }}</p>
            <p>截止于 {{ formatTime(item.deadline) }} · 满分 {{ item.max_score }}</p>
            <p v-if="teacher">已提交 {{ item.submitted }} 人 · 未提交 {{ item.missing }} 人 · 已批改 {{ item.graded }} 人</p>
            <p v-else>{{ item.graded ? '已批改' : item.submitted ? '已提交' : now >= item.deadline ? '已截止 · 未提交' : '未提交' }}</p>
          </div>
          <button class="outline" :disabled="busy" @click="run('load', () => read(item.id))">查看作业</button>
        </li>
      </ul>
    </template>
    <template v-else>
      <article class="module-card module-copy assignment-brief">
        <h3>{{ detail.assignment.title }}</h3><p class="muted">截止于 {{ formatTime(detail.assignment.deadline) }} · 满分 {{ detail.assignment.max_score }}</p>
        <section v-for="(block,index) in instructionSections" :key="index" class="instruction-section"><h4 v-if="block.title">{{ block.title }}</h4><p class="preserve">{{ block.body }}</p></section>
        <p v-if="detail.assignment.supplement" class="preserve">补充说明 {{ detail.assignment.supplement }}</p>
      </article>
      <template v-if="teacher">
        <article class="module-card module-copy">
          <button v-if="!form" class="outline" :disabled="busy" @click="beginEdit">编辑作业及公布设置</button>
          <form v-else class="module-form" @submit.prevent="saveAssignment">
            <label>作业标题<input v-model.trim="form.title" required maxlength="100" :disabled="detail.stats.submitted > 0"></label>
            <label>作业要求<textarea v-model.trim="form.instructions" maxlength="3000" required :disabled="detail.stats.submitted > 0"></textarea></label>
            <label>满分<input v-model.number="form.max_score" type="number" min="1" max="1000" required :disabled="detail.stats.submitted > 0"></label>
            <label>截止时间<input v-model="form.deadline" type="datetime-local" required
              :min="detail.stats.submitted ? localTime(detail.assignment.deadline) : undefined"></label>
            <label>补充说明<textarea v-model.trim="form.supplement" rows="3" maxlength="3000"></textarea></label>
            <label>作业状态<select v-model="form.state">
              <option value="draft" :disabled="detail.stats.submitted > 0">草稿（撤回）</option>
              <option value="published">发布</option><option value="cancelled">取消</option>
            </select></label>
            <label class="choice-inline"><input v-model="form.grades_open" type="checkbox">公布成绩与教师反馈</label>
            <div class="button-row">
              <button class="primary" :disabled="busy">保存作业设置</button>
              <button class="icon-close" type="button" aria-label="关闭编辑" title="关闭编辑" :disabled="busy" @click="form = null">×</button>
            </div>
          </form>
        </article>
        <h3>学生提交</h3>
        <div class="button-row grading-tabs" role="group" aria-label="按批改状态筛选">
          <button v-for="[value,label,count] in [['all','全部',detail.submissions.length],['pending','未批改',detail.submissions.filter((item)=>item.graded_at == null).length],['graded','已批改',detail.submissions.filter((item)=>item.graded_at != null).length]]"
            :key="value" :class="gradingFilter === value ? 'primary' : 'outline'" :aria-pressed="gradingFilter === value" @click="gradingFilter = value">{{ label }}（{{ count }}）</button>
        </div>
        <p class="muted">已提交 {{ detail.stats.submitted }} 人 · 未提交 {{ detail.stats.missing }} 人 · 已批改 {{ detail.stats.graded }} 人</p>
        <p v-if="!filteredSubmissions.length" class="empty">{{ detail.submissions.length ? '此分类暂无提交' : '暂无提交' }}</p>
        <article v-for="item in filteredSubmissions" :key="item.id" class="module-card module-copy submission-card">
          <h4>{{ item.name }}（{{ item.username }}）</h4>
          <p class="muted">{{ formatTime(item.submitted_at) }} · {{ item.graded_at ? '已批改' : '待批改' }}</p>
          <p v-if="item.body" class="preserve">{{ item.body }}</p>
          <a v-if="item.filename" class="attachment" :href="attachmentUrl(detail.assignment.id, item.id)" download>{{ item.filename }}</a>
          <p v-if="item.return_until">退回修改期限 {{ formatTime(item.return_until) }}</p>
          <form v-if="detail.assignment.state === 'published' && !(item.return_until > now)" class="module-form" @submit.prevent="grade(item.id)">
            <label>得分<input v-model.number="grades[item.id].score" required type="number" min="0" :max="detail.assignment.max_score"></label>
            <label>评语<textarea v-model.trim="grades[item.id].feedback" required rows="2" maxlength="1500"></textarea></label>
            <button class="primary" :disabled="busy">保存评分</button>
          </form>
          <form v-if="detail.assignment.state === 'published'" class="module-form" @submit.prevent="returnWork(item)">
            <label>重新提交截止时间<input v-model="returns[item.id]" type="datetime-local" required></label>
            <button class="outline" :disabled="busy">退回修改</button>
          </form>
        </article>
      </template>
      <template v-else>
        <article v-if="mySubmission" class="module-card module-copy">
          <h4>{{ mySubmission.graded_at ? '教师反馈' : '我的提交' }}</h4>
          <p v-if="mySubmission.graded_at">得分 {{ mySubmission.score }} / {{ detail.assignment.max_score }}</p>
          <p v-if="mySubmission.feedback" class="preserve">{{ mySubmission.feedback }}</p>
          <details class="submitted-content"><summary>查看已提交内容</summary><p v-if="mySubmission.body" class="preserve">{{ mySubmission.body }}</p>
            <a v-if="mySubmission.filename" class="attachment" :href="attachmentUrl(detail.assignment.id, mySubmission.id)" download>{{ mySubmission.filename }}</a></details>
          <button v-if="canSubmit && !editingSubmission" class="outline" @click="editingSubmission = true">修改提交</button>
        </article>
        <p v-if="mySubmission?.return_until">退回修改期限 {{ formatTime(mySubmission.return_until) }}</p>
        <p v-if="!canSubmit" class="empty">{{ mySubmission?.graded_at ? '已批改，提交已锁定。' : mySubmission?.submission_locked ? '提交已锁定。' : '已到截止时间，提交已关闭。' }}</p>
        <form v-else-if="!mySubmission || editingSubmission" class="module-card module-form" @submit.prevent="submit">
          <label>提交内容<textarea v-model.trim="draft" maxlength="3500" rows="4"></textarea></label>
          <label>附件（可选，最大 10 MB）<input ref="fileInput" type="file" accept=".pdf,.doc,.docx,.txt"></label>
          <p class="muted">填写文字或上传附件。支持 PDF、DOC、DOCX、TXT。重新提交时可上传新文件替换附件。</p>
          <button class="primary" :disabled="busy">{{ mySubmission ? '更新提交' : '提交作业' }}</button>
          <button v-if="mySubmission" type="button" class="text-button" :disabled="busy" @click="editingSubmission = false">取消修改</button>
        </form>
      </template>
    </template>
  </section>
</template>
