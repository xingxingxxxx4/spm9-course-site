<script setup>
import { nextTick, onMounted, reactive, ref } from 'vue';
import { api } from '../api.js';
import { displayAnswer } from './examPresentation.js';
import { difficultyLabel, typeLabel, useLearning } from './useLearning.js';
import Feedback from './Feedback.vue';

const props = defineProps({ courseId: Number, chapters: Array });
const emit = defineEmits(['expired']);
const { pending, busy, error, notice, request, run, commit } = useLearning(props, emit);
const bank = ref(null);
const availableChapters = ref([]);
const filter = ref('');
const editing = ref(null);
const deleting = ref(null);
const panel = ref(null);
const promptField = ref(null);
const emptyQuestion = () => ({
  kind: 'single', difficulty: 'easy', chapter_id: '', prompt: '', options: '', answer: '', explanation: '',
});
const draft = reactive(emptyQuestion());

async function readBank() {
  const query = filter.value ? '?difficulty=' + filter.value : '';
  bank.value = (await request('/questions' + query)).questions;
}
onMounted(() => run('load', async () => {
  await readBank();
  availableChapters.value = props.chapters ?? (await api('/courses/' + props.courseId)).chapters;
}));

async function edit(question) {
  editing.value = question.id;
  Object.assign(draft, {
    ...question,
    chapter_id: question.chapter_id ?? '',
    options: question.choices.join('\n'),
    answer: displayAnswer(question.answer),
  });
  panel.value.open = true;
  await nextTick();
  promptField.value?.focus();
}

function reset() {
  editing.value = null;
  Object.assign(draft, emptyQuestion());
}

function answerOf() {
  if (draft.kind === 'short') return draft.answer;
  const tokens = draft.answer.trim().toUpperCase().split(/[\s,，、]+/);
  if (tokens.some((token) => !/^[A-F]$/.test(token))) throw new Error('请使用 A–F 填写正确选项，多选用逗号分隔。');
  return tokens.map((token) => token.charCodeAt(0) - 65);
}

function saveQuestion() {
  return run('save', async () => {
    const { kind, difficulty, prompt, chapter_id, explanation } = draft;
    const body = {
      kind, difficulty, prompt, explanation, chapter_id: chapter_id || null,
      choices: kind === 'short' ? [] : draft.options.split('\n').map((choice) => choice.trim()).filter(Boolean),
      answer: answerOf(),
    };
    if (editing.value) await request('/questions/' + editing.value, { method: 'PUT', body });
    else await commit('/questions', body);
    reset();
    await readBank();
  }, '题目已保存。');
}

function deleteQuestion(item) {
  return run('delete', async () => {
    await request('/questions/' + item.id, { method: 'DELETE' });
    deleting.value = null;
    if (editing.value === item.id) reset();
    await readBank();
  }, '题目已删除。');
}
</script>

<template>
  <section class="module">
    <header class="section-heading"><h2>题库</h2>
      <button class="outline" :disabled="busy" @click="run('load', readBank)">刷新列表</button>
    </header>
    <Feedback v-bind="{ pending, error, notice }" />
    <details ref="panel" class="module-card">
      <summary>{{ editing ? '编辑题目' : '添加题目' }}</summary>
      <form class="module-form" @submit.prevent="saveQuestion">
        <div class="module-grid">
          <label>题型<select v-model="draft.kind" @change="draft.answer = ''">
            <option v-for="(label, key) in typeLabel" :key="key" :value="key">{{ label }}</option>
          </select></label>
          <label>题目难度<select v-model="draft.difficulty">
            <option v-for="(label, key) in difficultyLabel" :key="key" :value="key">{{ label }}</option>
          </select></label>
        </div>
        <label>所属章节<select v-model="draft.chapter_id">
          <option value="">未归类</option>
          <option v-for="chapter in availableChapters" :key="chapter.id" :value="chapter.id">{{ chapter.title }}</option>
        </select></label>
        <label>题干<textarea ref="promptField" v-model.trim="draft.prompt" required maxlength="500" rows="2"></textarea></label>
        <template v-if="draft.kind === 'short'">
          <label>参考答案<textarea v-model.trim="draft.answer" required maxlength="2000" rows="3"></textarea></label>
        </template>
        <template v-else>
          <label v-if="draft.kind !== 'boolean'">选项（每行一项，2–6 项）<textarea v-model="draft.options" required rows="3" maxlength="906"></textarea></label>
          <p v-else class="muted">判断题使用 A 表示正确，B 表示错误。</p>
          <label>正确选项<input v-model.trim="draft.answer" maxlength="16" required :placeholder="draft.kind === 'multiple' ? '例如 A,C' : '例如 A'"></label>
        </template>
        <label>解析<textarea v-model.trim="draft.explanation" required maxlength="1000" rows="2"></textarea></label>
        <div class="button-row">
          <button class="primary" :disabled="busy">保存题目</button>
          <button v-if="editing" type="button" class="outline" :disabled="busy" @click="reset">取消编辑</button>
        </div>
      </form>
    </details>
    <label class="filter-control">按难度筛选<select v-model="filter" :disabled="busy" @change="run('load', readBank)">
      <option value="">全部难度</option>
      <option v-for="(label, key) in difficultyLabel" :key="key" :value="key">{{ label }}</option>
    </select></label>
    <p v-if="bank && !bank.length && !pending" class="empty">{{ filter ? '该难度暂无题目' : '题库暂无题目' }}</p>
    <ul v-else-if="bank?.length" class="module-list">
      <li v-for="item in bank" :key="item.id" class="module-row question-row">
        <div><h3>{{ item.prompt }}</h3>
          <p>{{ typeLabel[item.kind] }} · {{ difficultyLabel[item.difficulty] }} · {{ item.chapter_title || '未归类' }}</p>
          <p v-if="item.kind !== 'short'">答案 {{ displayAnswer(item.answer) }}</p>
        </div>
        <div v-if="deleting === item.id" class="button-row">
          <button class="danger" :disabled="busy" @click="deleteQuestion(item)">确认删除</button>
          <button class="outline" :disabled="busy" @click="deleting = null">取消</button>
        </div>
        <div v-else class="button-row">
          <button class="outline" :disabled="busy" @click="edit(item)">编辑题目</button>
          <button class="text-button danger-text" :disabled="busy" @click="deleting = item.id">删除题目</button>
        </div>
      </li>
    </ul>
  </section>
</template>

<style scoped>
@media (max-width: 500px) {
  .question-row { display: grid; }
}
</style>
