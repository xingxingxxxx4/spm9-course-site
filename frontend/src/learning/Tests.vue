<script setup>
import ExamCenter from './ExamCenter.vue';
import MistakeBook from './MistakeBook.vue';

defineProps({ courseId: Number, teacher: Boolean, section: String, chapters: Array, userId: Number, entry: Number });
const emit = defineEmits(['expired']);
</script>

<template>
  <ExamCenter v-if="section === 'exams'" :course-id="courseId" :teacher="teacher" :user-id="userId" :entry="entry" @expired="emit('expired')" />
  <MistakeBook v-else :course-id="courseId" :chapters="chapters" :entry="entry" @expired="emit('expired')" />
</template>
