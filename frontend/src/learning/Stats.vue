<script setup>
import RefreshButton from './RefreshButton.vue';
import { onMounted, ref } from 'vue';
import { useLearning } from './useLearning.js';
import Feedback from './Feedback.vue';
import ExamStatistics from './ExamStatistics.vue';
const props=defineProps({courseId:Number});
const emit=defineEmits(['expired']);
const {pending,busy,error,notice,request,run}=useLearning(props,emit);
const stats=ref(null),examDetail=ref(null);
const load=()=>run('load',async()=>{stats.value=await request('/stats');});
function showExam(id){return run('detail',async()=>{examDetail.value=await request('/exams/'+id+'/statistics');window.scrollTo(0,0);});}
onMounted(load);
</script>
<template>
  <section class="module stats-page">
    <header class="section-heading"><h2>{{ examDetail ? '考试统计详情' : '课程统计' }}</h2><button v-if="examDetail" class="text-button" @click="examDetail=null">返回课程统计</button><RefreshButton v-else :disabled="busy" @click="load" label="刷新数据" /></header>
    <Feedback v-bind="{pending,error,notice}" />
    <ExamStatistics v-if="examDetail" :data="examDetail" :course-id="courseId" />
    <template v-else-if="stats">
      <div class="stats-overview">
        <article v-for="[label,value] in [['课程学生',stats.members],['作业数量',stats.assignments.length],['考试数量',stats.exams.length],['考试答卷',stats.exams.reduce((sum,item)=>sum+item.attempts,0)]]" :key="label"><span>{{ label }}</span><strong>{{ value }}</strong></article>
      </div>
      <section class="stats-section"><header><div><h3>作业提交与批改</h3><span>{{ stats.assignments.length }} 项作业</span></div><a class="outline" :href="'/api/courses/'+courseId+'/learning/grades/assignments.csv'">导出作业成绩</a></header>
        <div class="stats-table-wrap"><table><thead><tr><th>作业名称</th><th>状态</th><th>已提交</th><th>未批改</th><th>已批改</th><th>未提交</th><th>平均分</th><th class="table-action">操作</th></tr></thead><tbody>
          <tr v-for="item in stats.assignments" :key="item.id"><td><strong>{{ item.title }}</strong><small>满分 {{ item.max_score }} 分</small></td><td><span class="table-state">{{ {draft:'草稿',published:'已发布',cancelled:'已取消'}[item.state] }}</span></td><td>{{ item.submitted }}</td><td>{{ item.submitted-item.graded }}</td><td>{{ item.graded }}</td><td>{{ item.state==='draft' ? '—' : item.missing }}</td><td>{{ item.average ?? '—' }}</td><td class="table-action"><a class="text-button" :href="'#assignments/'+item.id">查看批改</a></td></tr>
          <tr v-if="!stats.assignments.length"><td colspan="8" class="table-empty">暂无作业</td></tr>
        </tbody></table></div>
      </section>
      <section class="stats-section"><header><div><h3>考试交卷与成绩</h3><span>{{ stats.exams.length }} 场考试</span></div><a class="outline" :href="'/api/courses/'+courseId+'/learning/grades/exams.csv'">导出考试成绩</a></header>
        <div class="stats-table-wrap"><table><thead><tr><th>考试名称</th><th>交卷人数</th><th>答卷数量</th><th>已评分</th><th>待批阅</th><th>平均分</th><th class="table-action">操作</th></tr></thead><tbody>
          <tr v-for="item in stats.exams" :key="item.id"><td><strong>{{ item.title }}</strong><small>满分 {{ item.max_score }} 分 · {{ item.score_rule==='highest' ? '最高分' : '最新一次' }}计分</small></td><td>{{ item.submitted }}</td><td>{{ item.attempts }}</td><td>{{ item.graded }}</td><td>{{ item.pending }}</td><td>{{ item.average ?? '—' }}</td><td class="table-action"><button class="text-button" :disabled="busy" @click="showExam(item.id)">查看统计详情</button></td></tr>
          <tr v-if="!stats.exams.length"><td colspan="7" class="table-empty">暂无考试</td></tr>
        </tbody></table></div>
      </section>
      <details class="stats-section chapter-stats"><summary>章节完成情况 <span>{{ stats.chapters.length }} 个章节</span></summary><div class="chapter-stats-body"><div v-for="chapter in stats.chapters" :key="chapter.id"><span>{{ chapter.title }}</span><progress :value="chapter.completed" :max="stats.members || 1" :aria-label="chapter.title+'完成进度'"></progress><small>{{ chapter.completed }} / {{ stats.members }} 人</small></div></div></details>
      <footer class="stats-footer"><p>平均分仅统计已评分的采用成绩，未提交、待批阅不计为零分。</p><a class="text-button" :href="'/api/courses/'+courseId+'/learning/grades/course.csv'">导出全部课程成绩</a></footer>
    </template>
  </section>
</template>
<style scoped>
.stats-overview {display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px}.stats-overview article{background:white;border:1px solid var(--line);border-radius:4px;padding:18px 20px;display:grid;gap:10px}.stats-overview span{font-size:13px;color:var(--muted)}.stats-overview strong{font-size:26px;font-variant-numeric:tabular-nums}
.stats-section{background:white;border:1px solid var(--line);border-radius:4px;overflow:hidden}.stats-section > header{display:flex;align-items:center;justify-content:space-between;padding:16px 20px;border-bottom:1px solid var(--line);gap:16px}.stats-section > header > div{display:flex;align-items:baseline;gap:12px}.stats-section h3{font-size:16px}.stats-section header span{font-size:12px;color:var(--muted)}.stats-table-wrap{overflow-x:auto}table{border-collapse:collapse;width:100%;text-align:left;white-space:nowrap;font-size:13px}th,td{padding:14px 18px;border-bottom:1px solid #e9edf3}th{background:#f8fafc;font-weight:500;color:var(--muted)}tbody tr:last-child td{border-bottom:0}td strong{font-size:14px;font-weight:600}td small{display:block;font-size:12px;color:var(--muted);margin-top:6px}.table-action{text-align:right}.table-action button,.table-action a{font-size:13px;white-space:nowrap;padding-inline:0}.table-state{font-size:12px;color:var(--muted)}.table-empty{text-align:center;color:var(--muted);padding:32px}
.chapter-stats > summary{padding:18px 20px;font-size:14px;color:var(--night);font-weight:500}.chapter-stats summary span{font-size:12px;color:var(--muted);margin-left:12px}.chapter-stats-body{display:grid;gap:16px;padding:0 20px 20px}.chapter-stats-body > div{display:grid;grid-template-columns:minmax(140px,1fr) 2fr 75px;align-items:center;gap:16px;font-size:13px}.chapter-stats-body small{color:var(--muted)}.stats-footer{display:flex;justify-content:space-between;align-items:center;gap:20px}.stats-footer p{font-size:12px;color:var(--muted)}.stats-footer a{white-space:nowrap;font-size:13px}
@media(max-width:650px){.stats-overview{grid-template-columns:repeat(2,minmax(0,1fr))}.stats-section > header{padding:14px;flex-wrap:wrap}.stats-footer{align-items:start;flex-direction:column;gap:6px}.chapter-stats-body > div{grid-template-columns:1fr 70px}.chapter-stats-body progress{grid-column:1/-1;grid-row:2}}
</style>
