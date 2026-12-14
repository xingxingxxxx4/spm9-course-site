<script setup>
import { computed, onMounted, ref } from 'vue';
import { formatTime, useLearning } from './useLearning.js';
import Feedback from './Feedback.vue';

const props = defineProps({ courseId: Number });
const emit = defineEmits(['expired']);
const { request, run, busy, pending, notice, error } = useLearning(props, emit);
const rows = ref([]);
const filter = ref('');
const state = ref('');
const credential = ref(null);
const roster = ref('');
function importRoster() {
  return run('import', async () => {
    const students = roster.value.trim().split(/\r?\n/).map((line) => {
      const [student_no, real_name, class_name, extra] = line.split('\t');
      if (extra !== undefined || !class_name) throw new Error('每行需要学号、真实姓名、班级三列。');
      return { student_no, real_name, class_name };
    });
    await request('/members/roster', { method: 'POST', body: { students } });
    roster.value = '';
  }, '学生名单已导入。');
}
const visible = computed(() => rows.value.filter((row) =>
  (state.value === '' || Boolean(row.active) === (state.value === 'active')) &&
  [row.username, row.name, row.student_no, row.real_name, row.class_name]
    .some((value) => value?.toLowerCase().includes(filter.value.toLowerCase()))));
async function load() {
  rows.value = (await request('/members')).members.map((row) => ({ ...row, active: Boolean(row.active) }));
}
onMounted(() => run('load', load));
function save(row) {
  return run('save', async () => {
    await request('/members/' + row.user_id, { method: 'PUT', body: row });
    await load();
  }, '成员设置已保存。');
}
function reset(row) {
  return run('reset', async () => {
    credential.value = { username: row.username, ...await request('/members/' + row.user_id + '/reset-password', { method: 'POST' }) };
  });
}
</script>

<template>
  <section class="module">
    <header class="section-heading"><h2>课程成员</h2></header>
    <Feedback v-bind="{ pending, notice, error }" />
    <details class="module-card">
      <summary>导入课程名单</summary>
      <form class="module-form" @submit.prevent="importRoster">
        <label>学生名单<textarea v-model="roster" required rows="5" placeholder="从表格复制学号、真实姓名和班级三列，不含表头"></textarea></label>
        <button class="outline" :disabled="busy">导入名单</button>
      </form>
    </details>
    <div class="module-card module-form">
      <label>搜索学生<input v-model.trim="filter" type="search"></label>
      <label>成员状态<select v-model="state"><option value="">全部</option><option value="active">已开通</option>
        <option value="inactive">待核验或停用</option></select></label>
    </div>
    <article v-if="credential" class="module-card module-copy" role="status">
      <h3>{{ credential.username }} 的一次性临时密码</h3>
      <p><code>{{ credential.temporary_password }}</code></p>
      <p>请单独交给该学生。有效期至 {{ formatTime(credential.expires_at) }}。</p>
      <button class="outline" @click="credential = null">关闭凭证</button>
    </article>
    <p v-if="!visible.length" class="empty">暂无匹配的学生</p>
    <form v-for="row in visible" :key="row.user_id" class="module-card module-form" @submit.prevent="save(row)">
      <h3>{{ row.name }}（{{ row.username }}）</h3>
      <div class="module-grid">
        <label>真实姓名<input v-model.trim="row.real_name" maxlength="40" required></label>
        <label>学号<input v-model.trim="row.student_no" maxlength="40" required></label>
        <label>班级<input v-model.trim="row.class_name" maxlength="80" required></label>
        <label class="choice-inline"><input v-model="row.active" type="checkbox">开通课程访问</label>
      </div>
      <div class="button-row">
        <button class="primary" :disabled="busy">保存成员</button>
        <details>
          <summary>重置密码</summary>
          <p>重置后，旧密码和现有会话会立即失效。</p>
          <button type="button" class="outline" :disabled="busy" @click="reset(row)">生成临时密码</button>
        </details>
      </div>
    </form>
  </section>
</template>
