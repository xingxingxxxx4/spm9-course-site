<script setup>
import { reactive, ref } from 'vue';
import { api } from './api.js';
const props = defineProps({ course: Object, teacher: Boolean });
const emit = defineEmits(['updated', 'expired']);
const editing = ref(false);
const expanded = ref(false);
const saving = ref(false);
const error = ref('');
const notice = ref('');
const draft = reactive({});
function edit() {
  Object.assign(draft, props.course);
  error.value = notice.value = '';
  editing.value = true;
}
async function save() {
  saving.value = true;
  error.value = '';
  try {
    await api('/courses/' + props.course.id, { method: 'PUT', body: { ...draft } });
    editing.value = false;
    notice.value = '课程信息已保存。';
    emit('updated');
  } catch (problem) {
    if (problem.status === 401) emit('expired');
    else error.value = problem.message;
  } finally { saving.value = false; }
}
</script>

<template>
  <section class="module-card course-details" aria-labelledby="course-details-title">
    <header class="section-heading">
      <h2 id="course-details-title">课程信息</h2>
      <div class="button-row"><button v-if="!editing" class="text-button" :aria-expanded="expanded" @click="expanded = !expanded">{{ expanded ? '收起说明' : '查看课程说明' }}</button>
      <button v-if="teacher && !editing" class="outline" @click="edit">编辑课程信息</button></div>
    </header>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p v-if="notice" class="success" role="status">{{ notice }}</p>
    <form v-if="editing" class="module-form" @submit.prevent="save">
      <fieldset :disabled="saving">
        <label>课程名称<input v-model.trim="draft.title" required maxlength="100"></label>
        <label>课程简介<textarea v-model.trim="draft.description" required maxlength="2000" rows="3"></textarea></label>
        <label>参考教材<input v-model.trim="draft.textbook" maxlength="300"></label>
        <label>学习目标<textarea v-model.trim="draft.objectives" maxlength="3000" rows="4"></textarea></label>
        <label>学习安排与考核说明<textarea v-model.trim="draft.assessment" maxlength="3000" rows="5"></textarea></label>
        <div class="button-row">
          <button class="primary">{{ saving ? '正在保存…' : '保存课程信息' }}</button>
          <button type="button" class="text-button" @click="editing = false">取消</button>
        </div>
      </fieldset>
    </form>
    <template v-else>
      <p v-if="course.textbook" class="textbook"><strong>参考教材</strong> {{ course.textbook }}</p>
      <div v-if="expanded" class="guide-grid">
        <div v-if="course.objectives"><h3>学习目标</h3><p class="preserve">{{ course.objectives }}</p></div>
        <div v-if="course.assessment"><h3>学习安排与考核</h3><p class="preserve">{{ course.assessment }}</p></div>
      </div>
      <p v-if="!course.objectives && !course.assessment" class="muted">从章节学习开始，完成作业与测验，在错题本中巩固薄弱知识点。</p>
    </template>
  </section>
</template>

<style scoped>
.course-details { margin-block: 0; }
.course-details h2 { font-size: 20px; }
.textbook { margin-top: 12px; color: var(--muted); line-height: 1.8; }
.guide-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 28px; }
.guide-grid h3 { font-size: 16px; margin-block: 16px 8px; }
.guide-grid p { line-height: 1.9; }
fieldset { display: grid; gap: 14px; border: 0; padding: 0; margin: 0; }
@media (max-width: 700px) { .guide-grid { grid-template-columns: 1fr; gap: 0; } }
</style>
