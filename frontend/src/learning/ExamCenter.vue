<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { displayAnswer, scoreRules } from './examPresentation.js';
import { formatTime, typeLabel, useLearning } from './useLearning.js';
import Feedback from './Feedback.vue';
import ExamEditor from './ExamEditor.vue';
import ExamReview from './ExamReview.vue';
import QuestionChoices from './QuestionChoices.vue';
import { useExamDraft } from './useExamDraft.js';

const props = defineProps({ courseId: Number, teacher: Boolean, userId: Number, entry: Number });
const emit = defineEmits(['expired']);
const { pending, busy, error, notice, request, run, commit } = useLearning(props, emit);
const rows = ref(null);
const bank = ref([]);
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
const answerCount = computed(() => Object.values(answers.value).filter((answer) =>
  typeof answer === 'string' ? Boolean(answer.trim()) : Boolean(answer?.length)).length);
const remaining = computed(() => (paper.value?.items.length ?? 0) - answerCount.value);
const examPath = (id) => '/exams/' + id;
const attemptsPath = (id) => examPath(id) + '/attempts';
const answered = (position) => typeof answers.value[position] === 'string'
  ? Boolean(answers.value[position].trim()) : Boolean(answers.value[position]?.length);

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
  if (props.teacher) bank.value = (await request('/questions')).questions;
}
onMounted(() => run('load', async () => {
  await load();
  if (props.entry) await readPaper(props.entry);
}));

function publish(body) {
  return run('publish', async () => {
    await commit('/exams', body);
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
    <header class="section-heading"><h2 ref="mainHeading" tabindex="-1">在线考试</h2>
      <div v-if="paper" class="button-row">
        <a v-if="teacher" class="outline" :href="'/api/courses/' + courseId + '/learning/grades/exams.csv?id=' + paper.exam.id">导出本考试成绩</a>
        <button v-if="!taking && !editing" class="outline" :disabled="busy"
          @click="run('load', () => readPaper(paper.exam.id))">刷新试卷</button>
        <button class="outline" :disabled="busy" @click="backToList">返回列表</button>
      </div>
      <button v-else class="outline" :disabled="busy" @click="run('load', load)">刷新列表</button>
    </header>
    <p v-if="settlementWarning" role="status" class="empty">{{ settlementWarning }}</p>
    <Feedback v-bind="{ pending, error, notice }" />
    <template v-if="!paper">
      <details v-if="teacher" class="module-card">
        <summary>发布固定试卷</summary>
        <ExamEditor :key="editorVersion" :bank="bank" :busy="busy" @save="publish" />
      </details>
      <p v-if="rows && !rows.length" class="empty">暂无考试</p>
      <ul v-else-if="rows" class="module-list">
        <li v-for="item in rows" :key="item.id" class="module-row">
          <div><h3>{{ item.title }}</h3>
            <p>{{ item.total }} 道题 · 满分 {{ item.max_score }} · {{ phaseLabels[item.phase] ?? formatTime(item.published_at) }}
              <span v-if="item.score != null"> · 最终得分 {{ item.score }} / {{ item.max_score }}</span>
              <span v-else-if="item.status === 'pending'"> · 待批阅</span>
            </p>
          </div>
          <button class="outline" :disabled="busy" @click="openPaper(item)">
            {{ teacher || item.phase !== 'open' ? '查看试卷' : item.attempt_count ? '查看结果' : item.locked ? '继续答题' : '开始考试' }}
          </button>
        </li>
      </ul>
    </template>
    <template v-else>
      <article class="module-card module-copy">
        <h3>{{ paper.exam.title }}</h3>
        <p>{{ paper.exam.total }} 道题 · 满分 {{ paper.exam.max_score }} · {{ phaseLabels[paper.exam.phase] }}</p>
        <p class="muted">{{ paper.exam.allow_retake ? '可重复交卷 · 按' + scoreRules[paper.exam.score_rule] + '计分' : '每人可交卷一次' }}</p>
        <template v-if="teacher">
          <div v-if="paper.exam.mode === 'formal' && paper.exam.phase === 'closed'" class="button-row">
            <button class="outline" :disabled="busy" @click="release('scores_open')">{{ paper.exam.scores_open ? '关闭成绩' : '公布成绩' }}</button>
            <button class="outline" :disabled="busy" @click="release('answers_open')">{{ paper.exam.answers_open ? '关闭解析' : '开放解析' }}</button>
          </div>
          <p v-if="paper.exam.locked" class="muted">已有学生开始作答，试卷内容已锁定。</p>
          <button v-else-if="!editing" class="outline" :disabled="busy" @click="editing = true">编辑试卷</button>
        </template>
        <button v-if="!teacher && !taking && !paper.attempt && paper.exam.phase === 'open'" class="primary" :disabled="busy"
          @click="startAnswers(paper.exam.id)">开始或继续答题</button>
        <template v-else-if="!teacher && !taking && (paper.attempt || result)">
          <p v-if="paper.exam.score != null" class="effective-score">最终成绩 {{ paper.exam.score }} / {{ paper.exam.max_score }}</p>
          <p v-else class="muted">{{ paper.exam.status === 'unpublished' ? '成绩尚未公布' : '最终成绩待批阅' }}</p>
          <button v-if="paper.exam.allow_retake && paper.exam.phase === 'open'" class="primary" :disabled="busy" @click="startAnswers(paper.exam.id)">再次答题</button>
        </template>
      </article>
      <article v-if="editing" class="module-card">
        <ExamEditor :exam="paper.exam" :items="paper.items" :bank="bank" :busy="busy"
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
              <button v-if="paper.attempt" class="outline" :disabled="busy" @click="cancelRetake">返回结果（保留草稿）</button>
            </template>
          </div>
        </div>
      </template>
      <template v-else-if="!editing">
        <details v-if="teacher || history.length" class="module-card" :open="teacher || undefined">
          <summary>{{ teacher ? '学生答卷' : '考试历史' }}（{{ history.length }} 份）</summary>
          <p v-if="!history.length" class="muted">暂无作答记录</p>
          <ul v-else class="module-list">
            <li v-for="item in history" :key="item.id" class="module-row">
              <div>
                <h4 v-if="teacher">{{ item.name }}（{{ item.username }}）</h4>
                <p>{{ formatTime(item.submitted_at) }} · {{ item.status === 'unpublished' ? '成绩尚未公布' : item.score == null ? '待批阅' : item.score + ' / ' + paper.exam.max_score + ' 分' }}</p>
              </div>
              <button class="outline" :disabled="busy" @click="viewAttempt(item)">
                {{ teacher && item.score == null ? '查看并批阅' : '查看答卷' }}
              </button>
            </li>
          </ul>
        </details>
        <details v-if="recovery" class="module-card module-copy">
          <summary>查看本机保留的未同步内容</summary>
          <p>可复制给教师核查。正式得分以服务器截止前接受的答案为准。</p>
          <textarea aria-label="本机答题副本" :value="recovery" rows="5" readonly></textarea>
        </details>
        <section v-if="result" ref="reviewPanel" tabindex="-1" aria-label="答卷详情">
          <ExamReview :key="result.attempt.id + '-' + reviewVersion" :result="result" :total="paper.exam.max_score"
            :teacher="teacher" :busy="busy" @grade="grade" />
        </section>
        <details v-if="teacher" class="module-card">
          <summary>查看试卷题目与解析</summary>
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
.effective-score { color: var(--teal); font-weight: 700; }
.paper-questions { display: grid; gap: 13px; margin-block: 0; padding-inline-start: 1.45em; }
.paper-questions li { padding-block: 9px; border-top: 1px solid var(--line); }
</style>
