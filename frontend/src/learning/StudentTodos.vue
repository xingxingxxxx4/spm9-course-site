<script setup>
import RefreshButton from './RefreshButton.vue';
import { computed, onMounted, ref } from 'vue';
import { formatTime, useLearning } from './useLearning.js';
import Feedback from './Feedback.vue';

const props = defineProps({ courseId: Number });
const emit = defineEmits(['expired', 'open']);
const { pending, error, request, run, busy } = useLearning(props, emit);
const items = ref(null);
const expanded = ref(false);
const priority = { assignments: 0, exams: 1 };
const ordered = computed(() => [...(items.value ?? [])].sort((one, other) => {
  if (one.due !== other.due) {
    if (one.due == null) return 1;
    if (other.due == null) return -1;
    return one.due - other.due;
  }
  return (priority[one.section] ?? 4) - (priority[other.section] ?? 4) || one.id - other.id;
}));
const visible = computed(() => expanded.value ? ordered.value : ordered.value.slice(0, 6));
const load = () => run('load', async () => { items.value = (await request('/todos')).todos.filter((item) => ['assignments', 'exams'].includes(item.section)); });
onMounted(load);
</script>

<template>
  <section class="module" aria-labelledby="student-todos">
    <header class="section-heading"><h2 id="student-todos">学习待办</h2>
      <RefreshButton :disabled="busy" @click="load" label="刷新待办" />
    </header>
    <Feedback v-bind="{ pending, error }" />
    <p v-if="items && !items.length" class="empty">暂无作业或考试待办</p>
    <div v-else-if="items" class="todo-panel"><ul class="module-list todo-list">
      <li v-for="item in visible" :key="item.section + item.id + item.label" class="module-row">
        <div><strong>{{ item.title }}</strong><p>{{ item.label }}<span v-if="item.due"> · {{ formatTime(item.due) }}</span></p></div>
        <a class="outline" :href="'#' + item.section + '/' + item.id" @click.prevent="emit('open', item)">查看</a>
      </li>
    </ul>
    <div v-if="items?.length > 6" class="todo-footer">
      <span>已显示 {{ visible.length }} 项，共 {{ items.length }} 项</span>
      <button class="text-button" :aria-expanded="expanded" @click="expanded = !expanded">{{ expanded ? '收起' : '展开全部' }} <span aria-hidden="true">{{ expanded ? '⌃' : '⌄' }}</span></button>
    </div>
    </div>
  </section>
</template>
<style scoped>
.todo-panel { background: white; border: 1px solid var(--line); border-radius: 4px; overflow: hidden; }
.todo-list { gap: 0; }
.todo-list .module-row { border: 0; border-bottom: 1px solid #e8edf3; border-radius: 0; padding: 14px 18px; }
.todo-list .module-row:last-child { border-bottom: 0; }
.todo-list strong { font-size: 14px; font-weight: 600; }
.todo-footer { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 14px 8px 18px; border-top: 1px solid var(--line); }
.todo-footer > span { font-size: 12px; color: var(--muted); }
.todo-footer button { font-size: 13px; min-height: 32px; white-space: nowrap; }
</style>
