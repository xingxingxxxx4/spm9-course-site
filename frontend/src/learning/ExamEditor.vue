<script setup>
import { ref } from 'vue';
import { scoreRules } from './examPresentation.js';
import { difficultyLabel, typeLabel } from './useLearning.js';

const props = defineProps({ bank: Array, exam: Object, items: Array, busy: Boolean });
const emit = defineEmits(['save', 'cancel']);
const title = ref(props.exam?.title ?? '');
const chosen = ref(props.items?.map(({ question }) => question.id) ?? []);
const allowRetake = ref(Boolean(props.exam?.allow_retake));
const mode = ref(props.exam?.mode ?? 'practice');
const localTime = (value) => value == null ? '' : new Date(value - new Date(value).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const startsAt = ref(localTime(props.exam?.starts_at));
const endsAt = ref(localTime(props.exam?.ends_at));
const duration = ref(props.exam?.duration_minutes ?? '');
const points = ref(Object.fromEntries((props.items ?? []).map((item) => [item.question.id, item.points])));
const total = () => Math.round(chosen.value.reduce((sum, id) => sum + Number(points.value[id] ?? 1), 0) * 100) / 100;
const scoreRule = ref(props.exam?.score_rule ?? 'latest');

function save() {
  emit('save', {
    title: title.value,
    question_ids: chosen.value,
    question_points: Object.fromEntries(chosen.value.map((id) => [id, points.value[id] ?? 1])),
    mode: mode.value,
    starts_at: startsAt.value ? new Date(startsAt.value).getTime() : null,
    ends_at: endsAt.value ? new Date(endsAt.value).getTime() : null,
    duration_minutes: duration.value === '' ? null : duration.value,
    allow_retake: allowRetake.value,
    score_rule: allowRetake.value ? scoreRule.value : 'latest',
  });
}
</script>

<template>
  <form class="module-form" @submit.prevent="save">
    <label>试卷标题<input v-model.trim="title" required maxlength="100"></label>
    <div class="exam-settings">
      <label>考核模式<select v-model="mode"><option value="practice">练习</option><option value="formal">正式考试</option></select></label>
      <label>考试开始时间<input v-model="startsAt" type="datetime-local"></label>
      <label>考试截止时间<input v-model="endsAt" type="datetime-local" :required="mode === 'formal'"></label>
      <label>单次时长（分钟）<input v-model.number="duration" type="number" min="1" max="1440"></label>
      <label class="choice-inline"><input v-model="allowRetake" type="checkbox">允许重复交卷</label>
      <label v-if="allowRetake">最终成绩计分规则<select v-model="scoreRule">
        <option v-for="(label, key) in scoreRules" :key="key" :value="key">{{ label }}</option>
      </select></label>
      <p v-if="allowRetake" class="muted">每次交卷都保留在考试历史中。</p>
    </div>
    <p v-if="!bank?.length" class="empty">题库暂无题目，请先添加题目。</p>
    <fieldset v-else class="pick-questions">
      <legend>从题库选题（已选 {{ chosen.length }} 道，最多 30 道）</legend>
      <div v-for="item in bank" :key="item.id"><label class="choice-inline">
        <input v-model="chosen" type="checkbox" :value="item.id"
          :disabled="busy || (chosen.length >= 30 && !chosen.includes(item.id))">
        <span>{{ item.prompt }} <small>· {{ typeLabel[item.kind] }} · {{ difficultyLabel[item.difficulty] }}</small></span>
      </label>
      <label v-if="chosen.includes(item.id)">题目分值<input type="number" min="0.01" max="1000" step="0.01"
        required :value="points[item.id] ?? 1" @input="points[item.id] = $event.target.valueAsNumber"></label>
      </div>
    </fieldset>
    <p>试卷总分 {{ total() }}</p>
    <div class="button-row">
      <button class="primary" :disabled="busy || !chosen.length">{{ exam ? '保存试卷' : '发布试卷' }}</button>
      <button v-if="exam" type="button" class="outline" :disabled="busy" @click="emit('cancel')">取消编辑</button>
    </div>
  </form>
</template>

<style scoped>
.exam-settings, .pick-questions { display: grid; gap: 8px; min-width: 0; }
.pick-questions { max-height: 28rem; overflow-y: auto; }
.pick-questions span { min-width: 0; }
.exam-settings { border: 1px solid var(--line); border-radius: 8px; padding: 11px; }
.exam-settings .choice-inline { border: 0; background: transparent; padding: 0; }
</style>
