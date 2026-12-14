<script setup>
import { onMounted, ref } from 'vue';
import { useLearning } from './useLearning.js';
import { scoreRules } from './examPresentation.js';
import Feedback from './Feedback.vue';

const props = defineProps({ courseId: Number });
const emit = defineEmits(['expired']);
const { pending, busy, error, notice, request, run } = useLearning(props, emit);
const stats = ref(null);
const load = () => run('load', async () => { stats.value = await request('/stats'); });
onMounted(load);
</script>

<template>
  <section class="module">
    <header class="section-heading"><h2>课程统计</h2><button class="outline" :disabled="busy" @click="load">刷新数据</button></header>
    <Feedback v-bind="{ pending, error, notice }" />
    <div class="module-card button-row">
      <a class="outline" :href="'/api/courses/' + courseId + '/learning/grades/assignments.csv'">导出作业成绩</a>
      <a class="outline" :href="'/api/courses/' + courseId + '/learning/grades/exams.csv'">导出考试成绩</a>
      <a class="outline" :href="'/api/courses/' + courseId + '/learning/grades/course.csv'">导出课程成绩</a>
    </div>
    <template v-if="stats">
      <div class="module-grid">
        <div class="module-card stat"><h3>入课学生</h3><strong>{{ stats.members }}</strong></div>
        <div class="module-card stat"><h3>讨论帖子</h3><strong>{{ stats.posts }}</strong></div>
      </div>
      <article class="module-card module-copy">
        <h3>章节完成情况</h3><p v-if="!stats.chapters.length" class="muted">暂无章节</p>
        <div v-for="chapter in stats.chapters" :key="chapter.id" class="stat-progress">
          <p>{{ chapter.title }} · {{ chapter.completed }} / {{ stats.members }} 人完成</p>
          <progress v-if="stats.members" :value="chapter.completed" :max="stats.members" :aria-label="chapter.title + '完成进度'"></progress>
        </div>
      </article>
      <article class="module-card module-copy">
        <h3>作业提交与批改</h3><p v-if="!stats.assignments.length" class="muted">暂无作业</p>
        <div v-for="item in stats.assignments" :key="item.id" class="stat-progress"><h4>{{ item.title }}</h4>
          <p>{{ item.submitted }} 人提交 · {{ item.graded }} 人已批改<span v-if="item.average !== null"> · 平均分 {{ item.average }} / {{ item.max_score }}</span></p>
          <p class="muted">{{ item.missing }} 人未提交</p>
        </div>
      </article>
      <article class="module-card module-copy">
        <h3>考试交卷与得分</h3><p v-if="!stats.exams.length" class="muted">暂无考试</p>
        <div v-for="item in stats.exams" :key="item.id" class="stat-progress"><h4>{{ item.title }}</h4>
          <p v-if="!item.submitted" class="muted">暂无作答记录</p>
          <template v-else>
            <p>{{ item.submitted }} 人交卷 · 共 {{ item.attempts }} 份答卷 · {{ item.graded }} 人已获得最终成绩</p>
            <p v-if="item.pending" class="muted">{{ item.pending }} 人最终成绩待批阅</p>
            <p v-if="item.average !== null">
              平均分 {{ item.average }} / {{ item.max_score }}<span v-if="item.allow_retake"> · 按{{ scoreRules[item.score_rule] }}计分</span>
            </p>
          </template>
        </div>
      </article>
    </template>
  </section>
</template>
