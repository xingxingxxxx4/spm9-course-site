<script setup>
import { onMounted, ref } from 'vue';
import { formatTime, useLearning } from './useLearning.js';
import Feedback from './Feedback.vue';

const props = defineProps({ courseId: Number });
const emit = defineEmits(['expired', 'open']);
const { pending, error, request, run, busy } = useLearning(props, emit);
const items = ref(null);
const load = () => run('load', async () => { items.value = (await request('/todos')).todos; });
onMounted(load);
</script>

<template>
  <section class="module" aria-labelledby="student-todos">
    <header class="section-heading"><h2 id="student-todos">学习待办</h2>
      <button class="outline" :disabled="busy" @click="load">刷新待办</button>
    </header>
    <Feedback v-bind="{ pending, error }" />
    <p v-if="items && !items.length" class="empty">当前没有待办</p>
    <ul v-else-if="items" class="module-list">
      <li v-for="item in items" :key="item.section + item.id + item.label" class="module-row">
        <div><strong>{{ item.title }}</strong><p>{{ item.label }}<span v-if="item.due"> · {{ formatTime(item.due) }}</span></p></div>
        <a class="outline" :href="'#' + item.section + '/' + item.id" @click.prevent="emit('open', item)">查看</a>
      </li>
    </ul>
  </section>
</template>
