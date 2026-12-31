<script setup>
import { computed, ref } from 'vue';
import QuestionChoices from './QuestionChoices.vue';
import { displayAnswer } from './examPresentation.js';
import { formatTime, typeLabel } from './useLearning.js';

const props = defineProps({ result: Object, total: Number, teacher: Boolean, busy: Boolean });
const emit = defineEmits(['grade']);
const editing = ref(false);
const marks = ref({});
const shortQuestions = computed(() => props.result.items.filter(({ question }) => question.kind === 'short'));
const attempt = computed(() => props.result.attempt);
const pending = computed(() => attempt.value.status === 'pending');

function beginGrade() {
  marks.value = Object.fromEntries(shortQuestions.value.map(({ position }) => [position, {
    score: attempt.value.marks?.[position]?.score ?? '',
    feedback: attempt.value.marks?.[position]?.feedback ?? '',
  }]));
  editing.value = true;
}
</script>

<template>
  <form class="exam-review" @submit.prevent="emit('grade', marks)">
    <header class="module-card module-copy">
      <h3>{{ teacher ? '答卷详情' : '答卷结果' }}</h3>
      <p v-if="attempt.status === 'unpublished'" class="exam-result">成绩尚未公布</p>
      <p v-else-if="pending" class="exam-result">待批阅 · 客观题已得 {{ attempt.objective_score }} 分</p>
      <p v-else class="exam-result">得分 {{ attempt.score }} / {{ total }}</p>
      <p class="muted">交卷时间 {{ formatTime(attempt.submitted_at) }}</p>
      <button v-if="teacher && pending && shortQuestions.length && !editing" type="button" class="primary grade-start" :disabled="busy"
        @click="beginGrade">批阅主观题</button>
    </header>
    <article v-for="{ position, question, points } in result.items" :key="position" class="module-card module-copy">
      <p class="muted">{{ typeLabel[question.kind] }} · {{ points }} 分</p>
      <h4>{{ position }}. {{ question.prompt }}</h4>
      <QuestionChoices v-if="question.kind !== 'short'" :question="question"
        :model-value="attempt.answers[position - 1] ?? []" locked />
      <p class="preserve">{{ teacher ? '学生作答' : '你的作答' }} {{ displayAnswer(attempt.answers[position - 1]) }}</p>
      <p v-if="question.answer !== undefined" class="preserve">{{ question.kind === 'short' ? '参考答案' : '正确答案' }} {{ displayAnswer(question.answer) }}</p>
      <p v-if="question.explanation !== undefined" class="preserve">解析 {{ question.explanation }}</p>
      <div v-if="question.kind === 'short' && attempt.status !== 'unpublished'" class="mark-area">
        <template v-if="editing">
          <label :for="'mark-' + position">第 {{ position }} 题得分（0–{{ points }} 分）</label>
          <input :id="'mark-' + position" v-model.number="marks[position].score" type="number" required min="0" :max="points" step="0.01">
          <label :for="'feedback-' + position">第 {{ position }} 题评语（可选）</label>
          <textarea :id="'feedback-' + position" v-model.trim="marks[position].feedback" rows="2" maxlength="1000"></textarea>
        </template>
        <template v-else-if="attempt.marks?.[position]">
          <p><strong>批阅得分</strong> {{ attempt.marks[position].score }} / {{ points }}</p>
          <p v-if="attempt.marks[position].feedback" class="preserve">评语 {{ attempt.marks[position].feedback }}</p>
        </template>
        <p v-else class="muted">本题待批阅</p>
      </div>
    </article>
    <div v-if="editing" class="module-card button-row">
      <button class="primary" :disabled="busy">保存批阅</button>
      <button type="button" class="text-button" :disabled="busy" @click="editing = false">取消批阅</button>
    </div>
  </form>
</template>

<style scoped>
.exam-review, .mark-area { display: grid; gap: 10px; min-width: 0; }
.exam-result { color: var(--blue); font-weight: 600; font-size: 22px; }
.grade-start { justify-self: start; }
.mark-area { padding-top: 9px; border-top: 1px solid var(--line); }
.mark-area input { max-width: 9rem; }
</style>
