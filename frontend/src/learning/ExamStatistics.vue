<script setup>
import { computed, ref } from 'vue';
import { scoreRules } from './examPresentation.js';
import { formatTime } from './useLearning.js';
const props = defineProps({ data: Object, courseId: Number });
const search = ref(''), state = ref('');
const labels = { graded:'已评分', pending:'待批阅', unsubmitted:'未提交' };
const visible = computed(() => props.data.students.filter((row) => (!state.value || row.status===state.value) &&
  [row.username,row.name,row.student_no,row.class_name].some((text)=>text?.toLowerCase().includes(search.value.toLowerCase()))));
const maxBar = computed(() => Math.max(1,...props.data.distribution.map((bin)=>bin.count)));
const score = (value) => value == null ? '—' : value;
</script>
<template>
  <section class="exam-statistics">
    <header class="module-card"><h3>{{ data.exam.title }}</h3><p class="muted">满分 {{ data.exam.max_score }} 分 · 按{{ scoreRules[data.exam.score_rule] }}计分 · 已提交 {{ data.summary.submitted }} / {{ data.summary.enrolled }} 人</p>
      <div class="button-row statistics-actions"><a class="soft-button" :href="'#exams/' + data.exam.id">查看试卷与答卷</a><a class="outline" :href="'/api/courses/' + courseId + '/learning/grades/exams.csv?id=' + data.exam.id">导出本场成绩</a></div></header>
    <div class="score-metrics"><article v-for="[label,value,suffix] in [['最高分',data.summary.highest,'分'],['最低分',data.summary.lowest,'分'],['平均分',data.summary.average,'分'],['及格率',data.summary.pass_rate,'%']]" :key="label" class="module-card"><p>{{ label }}</p><strong>{{ score(value) }}<small v-if="value != null">{{ suffix }}</small></strong></article></div>
    <div class="module-card"><h3>分数段分布</h3><p class="muted">仅统计已评分的采用成绩，按满分百分比划分；及格线为满分的60%。未提交、待批阅不计为零分。</p>
      <div class="score-chart" role="img" aria-label="考试分数段人数统计图"><div v-for="bin in data.distribution" :key="bin.label" class="score-bar-row">
        <span>{{ bin.label }}</span><div class="score-bar-track"><div class="score-bar" :style="{width: bin.count/maxBar*100+'%'}"></div></div><strong>{{ bin.count }} 人</strong>
      </div></div><p v-if="!data.summary.graded" class="muted">尚无已评分答卷，最高分、最低分和平均分暂不计算。</p>
    </div>
    <section class="module-card"><h3>学生成绩明细</h3><p class="muted">已评分 {{ data.summary.graded }} 人 · 待批阅 {{ data.summary.pending }} 人 · 未提交 {{ data.summary.missing }} 人 · 共 {{ data.summary.attempts }} 份答卷</p>
      <div class="stats-filters"><label>搜索学生<input v-model.trim="search" type="search" placeholder="账号、姓名、学号、班级"></label><label>成绩状态<select v-model="state"><option value="">全部</option><option v-for="(label,value) in labels" :key="value" :value="value">{{ label }}</option></select></label></div>
      <div class="score-table-wrap"><table><thead><tr><th>账号</th><th>姓名</th><th>学号</th><th>班级</th><th>采用成绩</th><th>状态</th><th>交卷次数</th><th>待批答卷</th><th>采用答卷提交时间</th></tr></thead><tbody>
        <tr v-for="row in visible" :key="row.user_id"><td>{{ row.username }}</td><td>{{ row.name }}</td><td>{{ row.student_no || '—' }}</td><td>{{ row.class_name || '—' }}</td><td><strong>{{ score(row.score) }}</strong></td><td>{{ labels[row.status] }}</td><td>{{ row.attempt_count }}</td><td>{{ row.pending_count }}</td><td>{{ row.submitted_at ? formatTime(row.submitted_at) : '—' }}</td></tr>
        <tr v-if="!visible.length"><td colspan="9">暂无匹配的学生</td></tr>
      </tbody></table></div>
    </section>
  </section>
</template>
<style scoped>
.exam-statistics { display:grid; gap:18px; min-width:0; }
.statistics-actions { margin-top:16px; gap:10px; }
h3 { margin-bottom:10px; } .score-metrics {display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}.score-metrics p {color:var(--muted)}.score-metrics strong {font-size:28px;display:block;margin-top:8px;font-variant-numeric:tabular-nums}.score-metrics small{font-size:13px;margin-left:5px;font-weight:400}
.score-chart{display:grid;gap:18px;margin-top:22px}.score-bar-row{display:grid;grid-template-columns:100px minmax(0,1fr) 55px;gap:12px;align-items:center;font-size:13px}.score-bar-track{background:#f0f3f8;height:24px;border-radius:3px;overflow:hidden}.score-bar{height:100%;background:var(--blue);min-width:0;border-radius:3px}.stats-filters{display:flex;gap:16px;margin-block:18px}.stats-filters label:first-child{flex:1;max-width:400px}.stats-filters select{min-width:150px}.score-table-wrap{overflow-x:auto}table{width:100%;border-collapse:collapse;white-space:nowrap;text-align:left;font-size:13px}th{background:#f5f7fa;color:var(--muted);font-weight:500}th,td{padding:13px 12px;border-bottom:1px solid var(--line)}
@media(max-width:650px){.score-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.score-bar-row{grid-template-columns:85px minmax(0,1fr) 40px;gap:8px}.stats-filters{flex-direction:column}.stats-filters label:first-child{max-width:none}}
</style>
