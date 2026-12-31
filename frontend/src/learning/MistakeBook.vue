<script setup>
import RefreshButton from './RefreshButton.vue';
import { nextTick, onMounted, ref } from 'vue';
import { api } from '../api.js';
import { displayAnswer } from './examPresentation.js';
import { typeLabel, useLearning } from './useLearning.js';
import Feedback from './Feedback.vue';
import QuestionChoices from './QuestionChoices.vue';

const props = defineProps({ courseId: Number, chapters: Array, entry: Number });
const emit = defineEmits(['expired']);
const { pending, busy, error, notice, request, run, commit } = useLearning(props, emit);
const rows = ref(null);
const availableChapters = ref([]);
const filter = ref('');
const viewing = ref(null);
const practicing = ref(null);
const practiceAnswer = ref([]);
const practiceResult = ref(null);
const mainHeading = ref(null);
const stateLabel = (streak) => streak === 2 ? '已掌握' : '待巩固';

async function load() {
  const query = filter.value ? '?chapter_id=' + filter.value : '';
  rows.value = (await request('/mistakes' + query)).mistakes;
  if (!filter.value) {
    const chapterOptions = new Map(availableChapters.value.map((chapter) => [chapter.id, chapter]));
    rows.value.forEach(({ chapter_id, chapter_title }) => {
      if (chapter_id && chapter_title && !chapterOptions.has(chapter_id)) {
        chapterOptions.set(chapter_id, { id: chapter_id, title: chapter_title });
      }
    });
    availableChapters.value = [...chapterOptions.values()];
  }
}

onMounted(() => run('load', async () => {
  availableChapters.value = props.chapters ?? (await api('/courses/' + props.courseId)).chapters;
  await load();
  if (props.entry) viewing.value = (await request('/mistakes/' + props.entry)).mistake;
}));

function focusHeading() {
  nextTick(() => mainHeading.value?.focus());
}

function showDetail(item) {
  return run('load', async () => {
    viewing.value = (await request('/mistakes/' + item.id)).mistake;
    focusHeading();
  });
}

function backToList() {
  viewing.value = practicing.value = null;
  focusHeading();
  return run('load', load);
}

function startPractice(item) {
  viewing.value = null;
  practicing.value = item;
  practiceAnswer.value = [];
  practiceResult.value = null;
  focusHeading();
}

function practice() {
  return run('practice', async () => {
    practiceResult.value = await commit('/mistakes/' + practicing.value.id + '/practice', { answer: practiceAnswer.value });
  }, '重练记录已保存。');
}
</script>

<template>
  <section class="module">
    <header class="section-heading"><h2 ref="mainHeading" tabindex="-1">错题本</h2>
      <button v-if="viewing || practicing" class="text-button" :disabled="busy" @click="backToList">返回列表</button>
      <RefreshButton v-else :disabled="busy" @click="run('load', load)" label="刷新列表" />
    </header>
    <Feedback v-bind="{ pending, error, notice }" />
    <template v-if="!viewing && !practicing">
      <label class="filter-control">按章节筛选<select v-model="filter" :disabled="busy" @change="run('load', load)">
        <option value="">全部章节</option>
        <option v-for="chapter in availableChapters" :key="chapter.id" :value="chapter.id">{{ chapter.title }}</option>
        <option value="unassigned">未归类</option>
      </select></label>
      <p v-if="rows && !rows.length" class="empty">{{ filter ? '此分类暂无错题' : '暂无错题' }}</p>
      <ul v-if="rows?.length" class="module-list">
        <li v-for="item in rows" :key="item.id" class="module-row mistake-row">
          <div class="mistake-content"><div class="mistake-meta"><span>{{ typeLabel[item.question.kind] }}</span><span>{{ item.chapter_title || '未归类' }}</span></div><h3>{{ item.question.prompt }}</h3>
            <div class="mistake-progress"><span class="mistake-state" :class="{ mastered: item.streak === 2 }">{{ stateLabel(item.streak) }}</span><span>答错 {{ item.error_count }} 次</span><span>连续答对 {{ item.streak }} / 2 次</span></div>
          </div>
          <div class="button-row mistake-actions">
            <button class="text-button" :disabled="busy" @click="showDetail(item)">查看详情</button>
            <button class="primary" :disabled="busy" @click="startPractice(item)">重练</button>
          </div>
        </li>
      </ul>
    </template>
    <article v-if="viewing" class="module-card module-copy">
      <h3>{{ viewing.question.prompt }}</h3>
      <p class="muted">{{ viewing.chapter_title || '未归类' }} · {{ stateLabel(viewing.streak) }} · 考试答错 {{ viewing.error_count }} 次</p>
      <p v-if="viewing.last_exam_title" class="muted">最近答错的试卷 {{ viewing.last_exam_title }}</p>
      <QuestionChoices :question="viewing.question" :model-value="viewing.last_answer ?? []" locked />
      <p v-if="viewing.last_answer !== null">最近一次错误作答 {{ displayAnswer(viewing.last_answer) }}</p>
      <p v-else class="muted">旧版记录未保存原始作答。</p>
      <p>正确答案 {{ displayAnswer(viewing.question.answer) }}</p><p class="preserve">解析 {{ viewing.question.explanation }}</p>
      <button class="primary" :disabled="busy" @click="startPractice(viewing)">重练</button>
    </article>
    <article v-if="practicing" class="module-card module-copy">
      <h3>{{ practicing.question.prompt }}</h3>
      <p class="muted">{{ practicing.chapter_title || '未归类' }} · {{ typeLabel[practicing.question.kind] }}</p>
      <QuestionChoices v-model="practiceAnswer" :question="practicing.question" :locked="Boolean(practiceResult) || busy" />
      <template v-if="practiceResult">
        <p role="status">{{ practiceResult.correct ? '回答正确' : '回答错误' }} · {{ stateLabel(practiceResult.streak) }} · 连续答对 {{ practiceResult.streak }} / 2 次</p>
        <p>正确答案 {{ displayAnswer(practiceResult.answer) }}</p><p class="preserve">解析 {{ practiceResult.explanation }}</p>
        <button class="outline" :disabled="busy" @click="startPractice(practicing)">再练一次</button>
      </template>
      <button v-else class="primary" :disabled="busy || !practiceAnswer.length" @click="practice">提交重练</button>
    </article>
  </section>
</template>

<style scoped>
.mistake-row { display: grid; grid-template-columns: minmax(0,1fr) auto; gap: 24px; align-items: center; padding: 20px 24px; }
.mistake-content { min-width: 0; }
.mistake-content h3 { font-size: 16px; font-weight: 600; line-height: 1.85; margin: 10px 0 14px; overflow-wrap: anywhere; }
.mistake-meta, .mistake-progress { display: flex; gap: 10px 16px; flex-wrap: wrap; align-items: center; color: var(--muted); font-size: 12px; }
.mistake-meta > span:first-child { color: var(--blue); background: var(--blue-wash); padding: 2px 8px; border-radius: 3px; }
.mistake-state { color: #98622e; background: #fcf3e7; padding: 3px 8px; border-radius: 3px; }
.mistake-state.mastered { color: #26724d; background: #edf7f0; }
.mistake-actions { display: flex; flex-wrap: nowrap; gap: 8px; }
.mistake-actions button { min-height: 36px; white-space: nowrap; font-size: 13px; padding: 6px 14px; font-weight: 500; }
@media (max-width: 500px) {
  .mistake-row { grid-template-columns: minmax(0,1fr); padding: 16px; gap: 16px; }
  .mistake-actions { justify-content: flex-end; }
}
</style>
