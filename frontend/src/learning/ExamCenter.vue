<script setup>
import RefreshButton from './RefreshButton.vue';
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { displayAnswer, scoreRules } from './examPresentation.js';
import { formatTime, typeLabel, useLearning } from './useLearning.js';
import Feedback from './Feedback.vue';
import ExamStatistics from './ExamStatistics.vue';
import ExamEditor from './ExamEditor.vue';
import ExamReview from './ExamReview.vue';
import QuestionChoices from './QuestionChoices.vue';
import { useExamDraft } from './useExamDraft.js';

const props = defineProps({ courseId: Number, teacher: Boolean, userId: Number, entry: Number });
const emit = defineEmits(['expired']);
const { pending, busy, error, notice, request, run, commit } = useLearning(props, emit);
const rows = ref(null);
const statistics = ref(null);
const creating = ref(false), search = ref(''), phaseFilter = ref('');
const visibleExams = computed(() => (rows.value ?? []).filter((item) => (!phaseFilter.value || item.phase === phaseFilter.value) && item.title.toLowerCase().includes(search.value.toLowerCase())));
function showStatistics(id) { return run('statistics', async () => { statistics.value = await request('/exams/' + id + '/statistics'); window.scrollTo(0,0); }); }
const paper = ref(null);
const history = ref([]);
const result = ref(null);
const settlementWarning = ref('');
const recovery = ref(null);
const draftKey = (examId) => 'spm9-exam-draft:' + props.userId + ':' + props.courseId + ':' + examId;
function readRecovery(examId, attempt) {
  recovery.value = null;
  if (props.teacher || !attempt?.automatic || attempt.previous_attempt_id == null) return;
  try {
    const local = JSON.parse(localStorage.getItem(draftKey(examId) + ':' + attempt.previous_attempt_id));
    if (local?.answers) recovery.value = Object.entries(local.answers).map(([position, answer]) =>
      '第 ' + position + ' 题：' + displayAnswer(answer)).join('\n');
  } catch {
    // Local storage may be disabled in the current browser.
  }
}
const taking = ref(false);
const editing = ref(false);
const confirm = ref(false);
const answers = ref({});
const draft = useExamDraft(answers, request);
const draftMessage = computed(() => ({
  '': '答案会自动保存',
  saving: '正在保存草稿…',
  saved: '草稿已保存',
  restored: '已恢复较新的服务器草稿，本机的冲突副本仍保留',
  local: '草稿已保存在此浏览器，等待同步',
  unsaved: '正在同步，请暂留此页',
  failed: '草稿同步失败，请重试',
  conflict: '另一个页面更新了答卷，请重新打开试卷',
})[draft.status.value]);
const remainingMs = ref(null);
const expired = computed(() => remainingMs.value === 0);
const clockLabel = computed(() => {
  const seconds = Math.ceil(remainingMs.value / 1000);
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
});
const phaseLabels = { upcoming: '未开始', open: '进行中', closed: '已截止' };
let clock;
function stopClock() {
  clearInterval(clock);
  remainingMs.value = null;
}
onBeforeUnmount(stopClock);
const editorVersion = ref(0);
const reviewVersion = ref(0);
const mainHeading = ref(null);
const reviewPanel = ref(null);
const answerCount = computed(() => (paper.value?.items ?? []).filter(({ position }) => answered(position)).length);
const remaining = computed(() => (paper.value?.items.length ?? 0) - answerCount.value);
const examPath = (id) => '/exams/' + id;
const attemptsPath = (id) => examPath(id) + '/attempts';
const answered = (position) => {
  const value = answers.value[position];
  const question = paper.value?.items.find((item) => item.position === position)?.question;
  if (question?.kind === 'fill') return value?.length === question.choices.length && value.every((text) => text.trim());
  return typeof value === 'string' ? Boolean(value.trim()) : Boolean(value?.length);
};

function jumpToQuestion(position) {
  void draft.save();
  const question = document.getElementById('exam-question-' + position);
  question?.scrollIntoView({ block: 'start' });
  question?.focus({ preventScroll: true });
}

function focusHeading() {
  nextTick(() => mainHeading.value?.focus());
}

async function load() {
  rows.value = (await request('/exams')).exams;
}
onMounted(() => run('load', async () => {
  await load();
  if (props.entry) await readPaper(props.entry);
}));

function publish(body) {
  return run('publish', async () => {
    await commit('/exams', body);
    creating.value = false;
    editorVersion.value++;
    await load();
  }, '试卷已发布。');
}

function savePaper(body) {
  return run('save', async () => {
    const id = paper.value.exam.id;
    await request(examPath(id), { method: 'PUT', body });
    editing.value = false;
    await readPaper(id);
  }, '试卷已更新。');
}

async function readAttempts(id) {
  history.value = (await request(attemptsPath(id))).attempts;
}

async function readAttempt(id, attemptId) {
  result.value = await request(attemptsPath(id) + '/' + attemptId);
}

async function readPaper(id) {
  const detail = await request(examPath(id));
  const teacherReviewId = props.teacher ? result.value?.attempt.id : null;
  const [attempts, teacherReview] = await Promise.all([
    props.teacher || detail.attempt ? request(attemptsPath(id)) : null,
    teacherReviewId ? request(attemptsPath(id) + '/' + teacherReviewId) : null,
  ]);
  paper.value = detail;
  history.value = attempts?.attempts ?? [];
  result.value = detail.attempt ? { attempt: detail.attempt, items: detail.items } : teacherReview;
  readRecovery(id, detail.attempt);
}

function openPaper(item) {
  if (!props.teacher && !item.attempt_count && item.phase === 'open') return startAnswers(item.id);
  return run('load', async () => {
    await readPaper(item.id);
    focusHeading();
  });
}

function backToList() {
  stopClock();
  draft.leave();
  paper.value = result.value = null;
  settlementWarning.value = '';
  recovery.value = null;
  history.value = [];
  taking.value = editing.value = confirm.value = false;
  answers.value = {};
  focusHeading();
  return run('load', load);
}

function startAnswers(id) {
  return run('load', async () => {
    const fresh = await request(examPath(id) + '/start', { method: 'POST' });
    paper.value = { ...fresh, attempt: paper.value?.attempt ?? null };
    stopClock();
    if (fresh.deadline !== null) {
      const initial = performance.now();
      const update = () => {
        remainingMs.value = Math.max(0, fresh.deadline - fresh.server_now - performance.now() + initial);
        if (expired.value) clearInterval(clock);
      };
      clock = setInterval(update, 250);
      update();
    }
    taking.value = true;
    confirm.value = false;
    draft.open(examPath(id), draftKey(id), fresh.draft);
    focusHeading();
  });
}

function cancelRetake() {
  stopClock();
  draft.leave();
  taking.value = confirm.value = false;
  answers.value = {};
  focusHeading();
}

function handIn() {
  return run('hand-in', async () => {
    const { id } = paper.value.exam;
    if (!expired.value) await draft.save();
    const saved = await commit(attemptsPath(id), { answers: answers.value, previous: draft.previous(), revision: draft.revision() });
    settlementWarning.value = saved.automatic && draft.hasUnsynced()
      ? '系统已自动交卷。存在未同步内容，已保留在本浏览器。' : '';
    if (settlementWarning.value) draft.leave();
    else draft.finish();
    stopClock();
    // Close the answer form as soon as the server acknowledges this submission.
    taking.value = confirm.value = false;
    result.value = { attempt: saved, items: [] };
    focusHeading();
    await readPaper(id);
  });
}

function release(field) {
  return run('release', async () => {
    const { id, scores_open, answers_open } = paper.value.exam;
    const body = { scores_open: Boolean(scores_open), answers_open: Boolean(answers_open) };
    body[field] = !body[field];
    await request(examPath(id) + '/release', { method: 'PUT', body });
    await readPaper(id);
  }, '开放设置已更新。');
}

function viewAttempt(attempt) {
  return run('load', async () => {
    await readAttempt(paper.value.exam.id, attempt.id);
    readRecovery(paper.value.exam.id, result.value.attempt);
    nextTick(() => reviewPanel.value?.focus());
  });
}

function grade(marks) {
  return run('grade', async () => {
    const examId = paper.value.exam.id;
    const attemptId = result.value.attempt.id;
    const saved = await request(attemptsPath(examId) + '/' + attemptId + '/grade', { method: 'PUT', body: { marks } });
    result.value = { ...result.value, attempt: saved };
    reviewVersion.value++;
    await readAttempts(examId);
    nextTick(() => reviewPanel.value?.focus());
  }, '批阅已保存。');
}
</script>

<template>
  <section class="module">
    <header class="section-heading page-toolbar"><div class="page-title-group"><button v-if="statistics" class="text-button page-back" aria-label="返回考试" @click="statistics = null"><span aria-hidden="true">←</span>返回考试</button><button v-else-if="paper" class="text-button page-back" aria-label="返回列表" :disabled="busy" @click="backToList"><span aria-hidden="true">←</span>返回列表</button><h2 ref="mainHeading" tabindex="-1">{{ statistics ? '考试统计' : '在线考试' }}</h2></div>
      <div v-if="paper && !statistics" class="button-row page-actions">
        <a v-if="teacher" class="outline" :href="'/api/courses/' + courseId + '/learning/grades/exams.csv?id=' + paper.exam.id">导出本考试成绩</a>
        <RefreshButton v-if="!taking && !editing" :disabled="busy"
          @click="run('load', () => readPaper(paper.exam.id))" label="刷新试卷" />
      </div>
      <div v-else-if="!statistics" class="button-row page-actions"><button v-if="teacher" class="primary" :disabled="busy" @click="creating = !creating">新建考试</button><RefreshButton :disabled="busy" @click="run('load', load)" label="刷新列表" /></div>
    </header>
    <p v-if="settlementWarning" role="status" class="empty">{{ settlementWarning }}</p>
    <Feedback v-bind="{ pending, error, notice }" />
    <template v-if="statistics"><ExamStatistics :data="statistics" :course-id="courseId" /></template>
    <template v-else-if="!paper">
      <section v-if="teacher && creating" class="module-card">
        <header class="section-heading"><h3>新建考试</h3><button class="icon-close" aria-label="关闭出题表单" @click="creating = false">×</button></header>
        <ExamEditor :key="editorVersion" :course-id="courseId" :busy="busy" @save="publish" />
      </section>
      <div v-if="rows?.length" class="exam-list-toolbar"><label>搜索考试<input v-model.trim="search" type="search" placeholder="输入考试名称"></label><label>考试状态<select v-model="phaseFilter"><option value="">全部状态</option><option value="open">进行中</option><option value="upcoming">未开始</option><option value="closed">已截止</option></select></label><span>共 {{ visibleExams.length }} 场考试</span></div>
      <p v-if="rows && !rows.length" class="empty">暂无考试</p>
      <ul v-else-if="rows" class="module-list exam-list">
        <li v-for="item in visibleExams" :key="item.id" class="module-row exam-list-row">
          <div><h3>{{ item.title }}</h3>
            <p>{{ item.total }} 道题 · 满分 {{ item.max_score }} · {{ phaseLabels[item.phase] ?? formatTime(item.published_at) }}
              <span v-if="item.score != null"> · 最终得分 {{ item.score }} / {{ item.max_score }}</span>
              <span v-else-if="item.status === 'pending'"> · 待批阅</span>
            </p>
          </div>
          <div class="exam-list-actions"><button class="outline" :disabled="busy" @click="openPaper(item)">
            {{ teacher || item.phase !== 'open' ? '查看试卷' : item.attempt_count ? '查看结果' : item.locked ? '继续答题' : '开始考试' }}
          </button>
          <button v-if="teacher" class="outline" :disabled="busy" @click="showStatistics(item.id)">统计详情</button>
          </div>
        </li>
      </ul>
      <p v-if="rows?.length && !visibleExams.length" class="empty">没有匹配的考试</p>
    </template>
    <template v-else>
      <article class="module-card exam-summary">
        <div class="exam-summary-heading">
          <div class="exam-title-line"><h3>{{ paper.exam.title }}</h3><span class="exam-phase" :class="paper.exam.phase">{{ phaseLabels[paper.exam.phase] }}</span></div>
        <div v-if="teacher" class="exam-management-actions">
          <button class="outline" :disabled="busy" @click="showStatistics(paper.exam.id)">统计详情</button>
          <div v-if="paper.exam.mode === 'formal' && paper.exam.phase === 'closed'" class="button-row">
            <button class="outline" :disabled="busy" @click="release('scores_open')">{{ paper.exam.scores_open ? '关闭成绩' : '公布成绩' }}</button>
            <button class="outline" :disabled="busy" @click="release('answers_open')">{{ paper.exam.answers_open ? '关闭解析' : '开放解析' }}</button>
          </div>
          <button v-if="!paper.exam.locked && !editing" class="primary" :disabled="busy" @click="editing = true">编辑试卷</button>
        </div>
        </div>
        <dl class="exam-facts">
          <div><dt>试卷构成</dt><dd>{{ paper.exam.total }} 道题 / {{ paper.exam.max_score }} 分</dd></div>
          <div><dt>考试类型</dt><dd>{{ paper.exam.mode === 'formal' ? '正式考试' : '练习测验' }}</dd></div>
          <div><dt>答题时长</dt><dd>{{ paper.exam.duration_minutes ? paper.exam.duration_minutes + ' 分钟' : '不限时' }}</dd></div>
          <div><dt>交卷规则</dt><dd>{{ paper.exam.allow_retake ? '可重复交卷 · ' + scoreRules[paper.exam.score_rule] : '每人一次' }}</dd></div>
        </dl>
        <div v-if="paper.exam.starts_at || paper.exam.ends_at || (teacher && paper.exam.locked)" class="exam-schedule">
          <span v-if="paper.exam.starts_at">开始 {{ formatTime(paper.exam.starts_at) }}</span>
          <span v-if="paper.exam.ends_at">截止 {{ formatTime(paper.exam.ends_at) }}</span>
          <span v-if="teacher && paper.exam.locked">已有学生作答，试卷内容已锁定</span>
        </div>
        <button v-if="!teacher && !taking && !paper.attempt && paper.exam.phase === 'open'" class="primary" :disabled="busy"
          @click="startAnswers(paper.exam.id)">开始或继续答题</button>
        <template v-else-if="!teacher && !taking && (paper.attempt || result)">
          <p v-if="paper.exam.score != null" class="effective-score">最终成绩 {{ paper.exam.score }} / {{ paper.exam.max_score }}</p>
          <p v-else class="muted">{{ paper.exam.status === 'unpublished' ? '成绩尚未公布' : '最终成绩待批阅' }}</p>
          <button v-if="paper.exam.allow_retake && paper.exam.phase === 'open'" class="primary" :disabled="busy" @click="startAnswers(paper.exam.id)">再次答题</button>
        </template>
      </article>
      <article v-if="editing" class="module-card">
        <ExamEditor :course-id="courseId" :exam="paper.exam" :items="paper.items" :busy="busy"
          @save="savePaper" @cancel="editing = false" />
      </article>
      <template v-if="taking">
        <section class="module-card answer-overview" aria-label="答题进度和题目导航">
          <div class="answer-overview-head">
            <strong>已答 {{ answerCount }} / {{ paper.items.length }} 道</strong>
            <span v-if="remainingMs !== null">剩余 {{ clockLabel }}</span>
            <p v-if="expired" role="status">答题时间已到。系统按截止前同步的答案结算，未同步内容保留在本机。</p>
            <span class="draft-status" role="status">{{ draftMessage }}</span>
            <button v-if="['failed', 'local'].includes(draft.status.value)" type="button" class="text-button" @click="draft.save">重试同步</button>
            <button v-if="draft.status.value === 'conflict'" type="button" class="outline" :disabled="busy"
              @click="startAnswers(paper.exam.id)">重新打开</button>
          </div>
          <progress :value="answerCount" :max="paper.items.length" aria-label="答题进度"></progress>
          <div class="answer-palette">
            <button v-for="{ position } in paper.items" :key="position" type="button" :class="{ answered: answered(position) }"
              :aria-label="`第 ${position} 题，${answered(position) ? '已答' : '未答'}`" @click="jumpToQuestion(position)">{{ position }}</button>
          </div>
        </section>
        <article v-for="{ position, question, points } in paper.items" :key="position" :id="'exam-question-' + position"
          class="module-card module-copy exam-question" tabindex="-1">
          <p class="muted">{{ typeLabel[question.kind] }} · {{ points }} 分</p>
          <h4>{{ position }}. {{ question.prompt }}</h4>
          <label v-if="question.kind === 'short'">第 {{ position }} 题作答
            <textarea v-model="answers[position]" rows="4" maxlength="4000" :disabled="busy || expired"></textarea>
          </label>
          <QuestionChoices v-else :question="question" :model-value="answers[position] ?? []" :locked="busy || expired"
            @update:model-value="answers[position] = $event" />
        </article>
        <div class="module-card module-copy">
          <p>已答 {{ answerCount }} / {{ paper.items.length }} 道题</p>
          <p v-if="confirm" role="status">{{ remaining ? '还有 ' + remaining + ' 道题未作答。' : '所有题目均已作答。' }}确认交卷？</p>
          <div class="button-row">
            <button v-if="expired" class="primary" :disabled="busy" @click="handIn">查看结算结果</button>
            <template v-else-if="confirm">
              <button class="primary" :disabled="busy || draft.status.value === 'conflict'" @click="handIn">确认交卷</button>
              <button class="outline" :disabled="busy" @click="confirm = false">继续答题</button>
            </template>
            <template v-else>
              <button class="primary" :disabled="busy" @click="confirm = true">交卷</button>
              <button v-if="paper.attempt" class="text-button" :disabled="busy" @click="cancelRetake">返回结果（保留草稿）</button>
            </template>
          </div>
        </div>
      </template>
      <template v-else-if="!editing">
        <section v-if="teacher || history.length" class="module-card exam-attempts">
          <header class="attempts-heading"><h3>{{ teacher ? '学生答卷' : '考试历史' }} <span>{{ history.length }} 份</span></h3></header>
          <div v-if="!history.length" class="attempts-empty"><strong>暂无学生交卷</strong><p>{{ paper.exam.phase === 'upcoming' ? '考试尚未开始，学生交卷后将在此显示。' : '学生交卷后，可在此查看答案和批阅情况。' }}</p></div>
          <div v-else class="attempts-table-wrap">
            <table class="attempts-table">
              <thead><tr><th v-if="teacher">学生</th><th>交卷时间</th><th>成绩 / 满分</th><th>批阅状态</th><th class="attempt-action">操作</th></tr></thead>
              <tbody><tr v-for="item in history" :key="item.id">
                <td v-if="teacher"><strong>{{ item.name || item.username }}</strong><span v-if="item.name && item.name !== item.username" class="attempt-username">{{ item.username }}</span></td>
                <td>{{ formatTime(item.submitted_at) }}</td>
                <td>{{ item.status === 'unpublished' || item.score == null ? '—' : item.score + ' / ' + paper.exam.max_score }}</td>
                <td><span class="attempt-status" :class="{ pending: item.score == null }">{{ item.status === 'unpublished' ? '成绩未公布' : item.score == null ? '待批阅' : '已完成' }}</span></td>
                <td class="attempt-action"><button class="text-button" :disabled="busy" @click="viewAttempt(item)">{{ teacher && item.score == null ? '查看并批阅' : '查看答卷' }}</button></td>
              </tr></tbody>
            </table>
          </div>
        </section>
        <details v-if="recovery" class="module-card module-copy">
          <summary>查看本机保留的未同步内容</summary>
          <p>可复制给教师核查。正式得分以服务器截止前接受的答案为准。</p>
          <textarea aria-label="本机答题副本" :value="recovery" rows="5" readonly></textarea>
        </details>
        <section v-if="result" ref="reviewPanel" tabindex="-1" aria-label="答卷详情">
          <ExamReview :key="result.attempt.id + '-' + reviewVersion" :result="result" :total="paper.exam.max_score"
            :teacher="teacher" :busy="busy" @grade="grade" />
        </section>
        <details v-if="teacher" class="module-card exam-paper-details">
          <summary>查看试卷题目与解析 <span>{{ paper.items.length }} 道题</span></summary>
          <ol class="paper-questions">
            <li v-for="{ position, question, points } in paper.items" :key="position">
              <h4>{{ question.prompt }}</h4>
              <p class="muted">{{ typeLabel[question.kind] }} · {{ points }} 分</p>
              <QuestionChoices v-if="question.kind !== 'short'" :question="question" :model-value="question.answer" locked />
              <p class="preserve">{{ question.kind === 'short' ? '参考答案' : '正确答案' }} {{ displayAnswer(question.answer) }}</p>
              <p class="preserve">解析 {{ question.explanation }}</p>
            </li>
          </ol>
        </details>
      </template>
    </template>
  </section>
</template>

<style scoped>
.exam-list-toolbar { display: flex; align-items: end; gap: 16px; padding: 16px 18px; border: 1px solid var(--line); background: white; border-radius: 4px; }
.exam-list-toolbar label:first-child { flex: 1; max-width: 400px; }
.exam-list-toolbar select { min-width: 150px; }
.exam-list-toolbar > span { margin-bottom: 12px; color: var(--muted); font-size: 12px; margin-left: auto; }
.exam-list { gap: 0; border: 1px solid var(--line); border-radius: 4px; overflow: hidden; background: white; }
.exam-list-row { display: grid; grid-template-columns: minmax(0,1fr) auto; gap: 24px; border: 0; border-bottom: 1px solid var(--line); border-radius: 0; padding: 20px; }
.exam-list-row:last-child { border-bottom: 0; }
.exam-list-actions { display: flex; gap: 10px; align-items: center; }
.exam-list-actions button { min-height: 36px; white-space: nowrap; font-size: 13px; }
@media(max-width:650px) { .exam-list-toolbar {flex-wrap:wrap;} .exam-list-toolbar label:first-child {flex-basis:100%;max-width:none;} .exam-list-row {grid-template-columns:1fr;gap:12px;} .exam-list-actions {justify-content:flex-end;} }
.exam-summary { padding: 24px; }
.exam-summary-heading { display:flex; align-items:flex-start; justify-content:space-between; gap:20px; }
.exam-title-line { display:flex; align-items:center; gap:12px; flex-wrap:wrap; }
.exam-title-line h3 { margin:0; font-size:20px; line-height:1.5; }
.exam-phase { font-size:12px; padding:3px 9px; border-radius:3px; background:#f0f3f7; color:#617086; white-space:nowrap; }
.exam-phase.open { background:#edf4ff; color:#245ba8; }
.exam-management-actions { display:flex; gap:8px; flex-wrap:wrap; justify-content:flex-end; }
.exam-facts { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); margin:24px 0 0; padding-top:20px; border-top:1px solid #edf0f5; gap:20px; }
.exam-facts dt { font-size:12px; color:var(--muted); margin-bottom:7px; }
.exam-facts dd { margin:0; font-size:14px; color:#26374e; }
.exam-schedule { display:flex; flex-wrap:wrap; gap:10px 24px; margin-top:20px; padding-top:16px; border-top:1px solid #edf0f5; color:var(--muted); font-size:12px; }
.effective-score { color:var(--blue); font-weight:600; margin-top:18px; }
.exam-attempts { padding:0; overflow:hidden; }
.attempts-heading { padding:18px 22px; border-bottom:1px solid var(--line); }
.attempts-heading h3 { font-size:15px; margin:0; }
.attempts-heading h3 span { margin-left:8px; font-size:12px; color:var(--muted); font-weight:400; }
.attempts-empty { padding:32px 22px; text-align:center; }
.attempts-empty strong { font-size:14px; font-weight:500; color:#56657a; }
.attempts-empty p { margin:8px 0 0; font-size:12px; color:var(--muted); }
.attempts-table-wrap { overflow-x:auto; }
.attempts-table { width:100%; border-collapse:collapse; text-align:left; white-space:nowrap; font-size:13px; }
.attempts-table th { padding:12px 22px; background:#f8fafc; color:var(--muted); font-weight:500; font-size:12px; }
.attempts-table td { padding:12px 22px; border-top:1px solid #edf0f5; }
.attempts-table td strong { font-weight:500; }
.attempts-table tbody tr:hover { background:#fafbfd; }
.attempt-username { display:block; color:var(--muted); font-size:12px; margin-top:3px; }
.attempt-action { text-align:right; }
.attempt-status { color:#617086; font-size:12px; }
.attempt-status.pending { color:#a36719; }
.exam-paper-details { padding:0 22px; }
.exam-paper-details > summary { color:#293b53; font-size:14px; font-weight:500; padding:18px 0; }
.exam-paper-details > summary span { color:var(--muted); font-size:12px; font-weight:400; margin-left:12px; }
.exam-paper-details[open] > summary { margin-bottom:0; }
.exam-paper-details .paper-questions { padding-bottom:20px; }
@media(max-width:800px) { .exam-summary-heading {flex-direction:column;} .exam-management-actions {justify-content:flex-start;} .exam-facts {grid-template-columns:repeat(2,minmax(0,1fr));} }
@media(max-width:480px) { .exam-summary {padding:18px;} .attempts-table th,.attempts-table td {padding:10px 14px;} }
.paper-questions { display: grid; gap: 13px; margin-block: 0; padding-inline-start: 1.45em; }
.paper-questions li { padding-block: 9px; border-top: 1px solid var(--line); }
</style>
