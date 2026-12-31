<script setup>
import { computed, ref } from 'vue';
import { api } from '../api.js';
import { scoreRules } from './examPresentation.js';
import { typeLabel } from './useLearning.js';
const props = defineProps({ courseId: Number, exam: Object, items: Array, busy: Boolean });
const emit = defineEmits(['save', 'cancel']);
const title = ref(props.exam?.title ?? '');
const allowRetake = ref(Boolean(props.exam?.allow_retake));
const mode = ref(props.exam?.mode ?? 'practice');
const localTime = (value) => value == null ? '' : new Date(value - new Date(value).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const startsAt = ref(localTime(props.exam?.starts_at));
const endsAt = ref(localTime(props.exam?.ends_at));
const duration = ref(props.exam?.duration_minutes ?? '');
const scoreRule = ref(props.exam?.score_rule ?? 'latest');
const error = ref('');
const chapters = ref([]);
api('/courses/' + props.courseId).then((data) => { chapters.value = data.chapters; }).catch(() => {});
const questions = ref((props.items ?? []).map(({ question, points }) => ({ ...question,
  choices: [...question.choices], answer: question.kind === 'fill' ? question.answer.map((values) => values.join(' | ')) : Array.isArray(question.answer) ? [...question.answer] : question.answer,
  points, key: crypto.randomUUID() })));
const total = computed(() => Math.round(questions.value.reduce((sum, item) => sum + Number(item.points || 0), 0) * 100) / 100);
function add(kind) {
  questions.value.push({ key: crypto.randomUUID(), kind, prompt: '', difficulty: 'medium', chapter_id: null,
    choices: ['short', 'fill'].includes(kind) ? [] : kind === 'boolean' ? ['正确', '错误'] : ['', '', '', ''],
    answer: kind === 'fill' ? [''] : kind === 'short' ? '' : kind === 'multiple' ? [] : [0], explanation: '', points: 10 });
}
function removeOption(item, index) {
  item.choices.splice(index, 1);
  item.answer = item.answer.filter((value) => value !== index).map((value) => value > index ? value - 1 : value);
}
function move(index, offset) {
  const target = index + offset;
  [questions.value[index], questions.value[target]] = [questions.value[target], questions.value[index]];
}
function save() {
  error.value = '';
  for (const [index, item] of questions.value.entries()) {
    if (item.kind === 'fill' && item.answer.some((value) => !value.trim() || value.split('|').some((text) => !text.trim()))) {
      error.value = `第${index + 1}题请填写每个空的标准答案。`; return;
    }
    if (!['short', 'fill'].includes(item.kind) && (!item.answer.length || (item.kind === 'multiple' && item.answer.length < 2))) {
      error.value = `第${index + 1}题请选择正确答案，多选题至少选两项。`; return;
    }
  }
  emit('save', { title: title.value, questions: questions.value.map(({ key, id, chapter_title, ...item }) => ({ ...item,
    choices: item.choices.map((text) => text.trim()), answer: item.kind === 'fill' ? item.answer.map((value) => value.split('|').map((text) => text.trim())) : Array.isArray(item.answer) ? [...item.answer].sort((a, b) => a - b) : item.answer.trim() })),
    mode: mode.value, starts_at: startsAt.value ? new Date(startsAt.value).getTime() : null,
    ends_at: endsAt.value ? new Date(endsAt.value).getTime() : null,
    duration_minutes: duration.value === '' ? null : duration.value,
    allow_retake: allowRetake.value, score_rule: allowRetake.value ? scoreRule.value : 'latest' });
}
function blankPoints(item, index) {
  const cents = Math.round(Number(item.points || 0) * 100);
  return (Math.floor(cents / item.answer.length) + (index < cents % item.answer.length ? 1 : 0)) / 100;
}
</script>

<template>
  <form class="module-form exam-builder" @submit.prevent="save">
    <fieldset :disabled="busy">
      <h3>基本信息</h3>
      <label>试卷标题<input v-model.trim="title" required maxlength="100" placeholder="例如：第一单元测验"></label>
      <div class="module-grid">
        <label>考核模式<select v-model="mode"><option value="practice">练习（提交后可查看解析）</option><option value="formal">正式考试（教师公布成绩与解析）</option></select></label>
        <label>考试开始时间<input v-model="startsAt" type="datetime-local"></label>
        <label>考试截止时间<input v-model="endsAt" type="datetime-local" :required="mode === 'formal'"></label>
        <label>单次时长（分钟）<input v-model.number="duration" type="number" min="1" max="1440" placeholder="留空不限时"></label>
      </div>
      <label class="choice-inline"><input v-model="allowRetake" type="checkbox">允许重复交卷</label>
      <label v-if="allowRetake">最终成绩计分规则<select v-model="scoreRule"><option v-for="(label, value) in scoreRules" :key="value" :value="value">{{ label }}</option></select></label>
      <div class="section-heading"><h3>试题内容</h3><span>共 {{ questions.length }} 题 / {{ total }} 分</span></div>
      <p v-if="!questions.length" class="empty">尚未添加试题，请选择下方题型开始出题。</p>
      <section v-for="(item, index) in questions" :key="item.key" class="question-editor" :aria-label="'第' + (index + 1) + '题'">
        <header class="section-heading"><h4>第 {{ index + 1 }} 题 · {{ typeLabel[item.kind] }}</h4>
          <div class="button-row">
            <button type="button" class="text-button" :disabled="index === 0" @click="move(index, -1)">上移</button>
            <button type="button" class="text-button" :disabled="index === questions.length - 1" @click="move(index, 1)">下移</button>
            <button type="button" class="text-button danger-text" @click="questions.splice(index, 1)">删除此题</button>
          </div>
        </header>
        <label>题干<textarea v-model.trim="item.prompt" required maxlength="500" rows="3"></textarea></label>
        <div class="module-grid">
          <label>本题分值<input v-model.number="item.points" type="number" required min="0.01" max="1000" step="0.01"></label>
          <label>关联章节<select v-model="item.chapter_id"><option :value="null">未归类</option><option v-for="chapter in chapters" :key="chapter.id" :value="chapter.id">{{ chapter.title }}</option></select></label>
        </div>
        <template v-if="item.kind === 'fill'">
          <p class="muted">题干用 ____ 标记填空，标准答案按空的顺序填写。多个可接受答案用 | 分隔。</p>
          <div v-for="(_, blankIndex) in item.answer" :key="blankIndex" class="blank-editor">
            <label>第{{ blankIndex + 1 }}空标准答案（{{ blankPoints(item, blankIndex) }}分）<input v-model="item.answer[blankIndex]" required maxlength="3000" placeholder="例如：WBS | 工作分解结构"></label>
            <button type="button" class="text-button danger-text" :disabled="item.answer.length <= 1" @click="item.answer.splice(blankIndex, 1)">移除此空</button>
          </div>
          <button type="button" class="outline" :disabled="item.answer.length >= 10" @click="item.answer.push('')">增加填空</button>
          <p class="muted">本题分值由你设定，按空数均分，答对的空计分；自动判分忽略首尾空白、英文大小写和全半角差异。</p>
        </template>
        <template v-else-if="item.kind === 'short'">
          <label>参考答案与评分要点<textarea v-model.trim="item.answer" required maxlength="2000" rows="3"></textarea></label>
          <p class="muted">学生提交后由教师人工批阅。</p>
        </template>
        <template v-else>
          <p class="muted">{{ item.kind === 'multiple' ? '勾选正确选项（至少两项）' : '选择一个正确答案' }}</p>
          <div v-for="(_, optionIndex) in item.choices" :key="optionIndex" class="option-editor">
            <input v-if="item.kind === 'multiple'" v-model="item.answer" type="checkbox" :value="optionIndex" :aria-label="'选项' + String.fromCharCode(65 + optionIndex) + '为正确答案'">
            <input v-else type="radio" :name="'answer-' + item.key" :checked="item.answer[0] === optionIndex" :aria-label="'选项' + String.fromCharCode(65 + optionIndex) + '为正确答案'" @change="item.answer = [optionIndex]">
            <span>{{ String.fromCharCode(65 + optionIndex) }}</span>
            <input v-model.trim="item.choices[optionIndex]" required maxlength="150" :readonly="item.kind === 'boolean'" :aria-label="'选项' + String.fromCharCode(65 + optionIndex) + '内容'">
            <button v-if="item.kind !== 'boolean'" type="button" class="text-button" :disabled="item.choices.length <= 2" @click="removeOption(item, optionIndex)">移除</button>
          </div>
          <button v-if="item.kind !== 'boolean' && item.choices.length < 6" type="button" class="outline" @click="item.choices.push('')">增加选项</button>
        </template>
        <label>答案解析（选填）<textarea v-model.trim="item.explanation" maxlength="1000" rows="2"></textarea></label>
      </section>
      <div class="button-row">
        <button v-for="kind in ['single','multiple','boolean','fill','short']" :key="kind" type="button" class="outline" :disabled="questions.length >= 30" @click="add(kind)">添加{{ kind === 'short' ? '简答' : typeLabel[kind] }}题</button>
      </div>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <div class="builder-actions"><strong>合计 {{ questions.length }} 题，{{ total }} 分</strong>
        <button class="primary" :disabled="busy || !questions.length">{{ busy ? '正在保存…' : exam ? '保存试卷' : '发布试卷' }}</button>
        <button v-if="exam" type="button" class="text-button" @click="emit('cancel')">取消编辑</button>
      </div>
    </fieldset>
  </form>
</template>

<style scoped>
.question-editor { display: grid; gap: 14px; border: 1px solid var(--line); padding: 18px; border-radius: 4px; }
.option-editor { display: flex; align-items: center; gap: 10px; }
.option-editor > input[type='checkbox'], .option-editor > input[type='radio'] { width: 18px; min-height: 18px; flex: none; }
.option-editor > input:not([type='checkbox']):not([type='radio']) { flex: 1; min-width: 0; }
.builder-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; border-top: 1px solid var(--line); padding-top: 16px; }
.blank-editor { display: flex; align-items: end; gap: 10px; }
.blank-editor label { flex: 1; }
@media (max-width: 600px) { .question-editor { padding: 12px; } .option-editor { gap: 6px; } }
</style>
