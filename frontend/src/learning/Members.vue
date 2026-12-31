<script setup>
import RefreshButton from './RefreshButton.vue';
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { formatTime, useLearning } from './useLearning.js';
import Feedback from './Feedback.vue';
const props = defineProps({ courseId: Number });
const emit = defineEmits(['expired']);
const { request, run, busy, pending, notice, error } = useLearning(props, emit);
const rows = ref([]), filter = ref(''), state = ref(''), credential = ref(null), roster = ref('');
const page = ref(1), pageSize = 10, dialog = ref(null), modal = ref(null), draft = ref({});
const visible = computed(() => rows.value.filter((row) =>
  (state.value === '' || Boolean(row.active) === (state.value === 'active')) &&
  [row.username, row.student_no, row.real_name, row.class_name].some((value) => value?.toLowerCase().includes(filter.value.toLowerCase()))));
const pageCount = computed(() => Math.max(1, Math.ceil(visible.value.length / pageSize)));
const paged = computed(() => visible.value.slice((page.value - 1) * pageSize, page.value * pageSize));
const activeCount = computed(() => rows.value.filter((row) => row.active).length);
watch([filter, state], () => { page.value = 1; });
async function load() { rows.value = (await request('/members')).members.map((row) => ({ ...row, active: Boolean(row.active) })); }
onMounted(() => run('load', load));
async function show(kind, row) {
  error.value = '';
  modal.value = { kind, row };
  draft.value = row ? { ...row } : {};
  await nextTick();
  dialog.value.showModal();
}
function importRoster() {
  return run('import', async () => {
    const students = roster.value.trim().split(/\r?\n/).map((line) => {
      const [student_no, real_name, class_name, extra] = line.split('\t');
      if (extra !== undefined || !class_name) throw new Error('每行需要学号、姓名、班级三列。');
      return { student_no, real_name, class_name };
    });
    await request('/members/roster', { method: 'POST', body: { students } });
    roster.value = ''; dialog.value.close(); await load();
  }, '学生名单已导入。');
}
function save() {
  return run('save', async () => {
    await request('/members/' + draft.value.user_id, { method: 'PUT', body: draft.value });
    dialog.value.close(); await load();
  }, '成员信息已保存。');
}
function reset() {
  return run('reset', async () => {
    const row = modal.value.row;
    credential.value = { username: row.username, ...await request('/members/' + row.user_id + '/reset-password', { method: 'POST' }) };
    dialog.value.close();
  });
}
</script>

<template>
  <section class="module members-module">
    <header class="section-heading"><div><h2>课程成员</h2><p>共 {{ rows.length }} 人，已开通 {{ activeCount }} 人</p></div>
      <div class="button-row page-actions"><button class="primary" :disabled="busy" @click="show('import')">导入课程名单</button><RefreshButton :disabled="busy" @click="run('load', load)" label="刷新" /></div>
    </header>
    <Feedback v-bind="{ pending, notice, error }" />
    <div class="member-toolbar">
      <label>搜索学生<input v-model.trim="filter" type="search" placeholder="输入账号、学号、姓名或班级"></label>
      <label>成员状态<select v-model="state"><option value="">全部状态</option><option value="active">已开通</option><option value="inactive">待核验或停用</option></select></label>
      <span class="muted">找到 {{ visible.length }} 人</span>
    </div>
    <article v-if="credential" class="module-card module-copy" role="status">
      <h3>{{ credential.username }} 的临时密码</h3><p><code>{{ credential.temporary_password }}</code></p>
      <p>请单独交给该学生。有效期至 {{ formatTime(credential.expires_at) }}，首次登录后须修改。</p>
      <button class="icon-close" aria-label="关闭凭证" title="关闭凭证" @click="credential = null">×</button>
    </article>
    <div class="member-table-wrap" tabindex="0" aria-label="课程成员名单">
      <table class="member-table"><thead><tr><th>账号</th><th>学号</th><th>姓名</th><th>班级</th><th>状态</th><th class="member-actions">操作</th></tr></thead>
        <tbody><tr v-for="row in paged" :key="row.user_id">
          <td class="member-account">{{ row.username }}</td><td>{{ row.student_no || '—' }}</td><td>{{ row.real_name || '待补充' }}</td><td>{{ row.class_name || '—' }}</td>
          <td><span class="member-status" :class="{ inactive: !row.active }">{{ row.active ? '已开通' : '未开通' }}</span></td>
          <td class="member-actions"><button class="text-button" :disabled="busy" @click="show('edit', row)">编辑</button><button class="text-button" :disabled="busy" @click="show('reset', row)">重置密码</button></td>
        </tr><tr v-if="!paged.length && !pending"><td colspan="6" class="table-empty">暂无匹配的学生</td></tr></tbody>
      </table>
    </div>
    <footer class="member-pagination"><span class="muted">每页 {{ pageSize }} 人 · 第 {{ page }} / {{ pageCount }} 页</span><div class="button-row">
      <button class="outline" :disabled="page <= 1 || busy" @click="page--">上一页</button><button class="outline" :disabled="page >= pageCount || busy" @click="page++">下一页</button></div></footer>
  </section>
  <dialog ref="dialog" class="member-dialog" @close="modal = null" @cancel="busy && $event.preventDefault()">
    <template v-if="modal">
      <header class="dialog-heading"><h2>{{ modal.kind === 'edit' ? '编辑成员 · ' + draft.username : modal.kind === 'import' ? '导入课程名单' : '重置密码 · ' + modal.row.username }}</h2><button class="icon-close" aria-label="关闭" title="关闭" :disabled="busy" @click="dialog.close()">×</button></header>
      <div class="dialog-body"><p v-if="error" class="error" role="alert">{{ error }}</p>
        <form v-if="modal.kind === 'edit'" @submit.prevent="save"><fieldset :disabled="busy">
          <label>姓名<input v-model.trim="draft.real_name" required maxlength="40" placeholder="填写学生真实姓名"></label>
          <label>学号<input v-model.trim="draft.student_no" required maxlength="40"></label><label>班级<input v-model.trim="draft.class_name" required maxlength="80"></label>
          <label class="choice-inline"><input v-model="draft.active" type="checkbox">开通课程访问</label>
          <div class="button-row"><button class="primary">保存修改</button><button type="button" class="text-button" @click="dialog.close()">取消</button></div>
        </fieldset></form>
        <form v-else-if="modal.kind === 'import'" @submit.prevent="importRoster"><label>学生名单<textarea v-model="roster" required rows="8" placeholder="从表格复制学号、姓名和班级三列，不含表头"></textarea></label><p class="muted">名单用于核验注册资料；不会替已有账号重置密码。</p><button class="primary" :disabled="busy">导入名单</button></form>
        <template v-else><p>确认重置 {{ modal.row.username }} 的密码？旧密码和已有登录会话将失效。</p><p class="muted">系统生成30分钟有效的一次性密码，学生登录后需设置新密码。</p><button class="primary" :disabled="busy" @click="reset">生成临时密码</button></template>
      </div>
    </template>
  </dialog>
</template>

<style scoped>
.member-toolbar { display: flex; align-items: end; flex-wrap: wrap; gap: 16px; padding: 16px 18px; background: white; border: 1px solid var(--line); border-radius: 4px; }
.member-toolbar > label:first-child { flex: 1; min-width: 220px; max-width: 420px; }
.member-toolbar select { min-width: 180px; }
.member-toolbar > span { margin-bottom: 12px; }
.member-table-wrap { overflow-x: auto; background: white; border: 1px solid var(--line); border-radius: 4px; }
.member-table { width: 100%; border-collapse: collapse; white-space: nowrap; text-align: left; }
.member-table th { padding: 14px 18px; background: #f8fafc; color: var(--muted); font-weight: 600; }
.member-table td { padding: 10px 18px; border-top: 1px solid var(--line); }
.member-table tr:hover td { background: #fafcff; }
.member-account { font-weight: 600; }
.member-actions { text-align: right; }
.member-actions .text-button { padding: 5px 6px; min-height: 34px; font-weight: 500; }
.member-status { color: #23704e; padding: 3px 8px; background: #edf6f0; border-radius: 3px; font-size: 12px; }
.member-status.inactive { color: #865d28; background: #faf3e8; }
.member-pagination { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
.table-empty { text-align: center; padding: 40px !important; color: var(--muted); }
.member-dialog { width: min(94vw, 520px); }
@media(max-width: 600px) { .member-toolbar > label { max-width: none !important; flex: 1 1 100%; } .member-toolbar select { width: 100%; } }
</style>
