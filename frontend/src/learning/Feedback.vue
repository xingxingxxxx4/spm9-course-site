<script setup>
defineProps({ error: String, notice: String, pending: String });
</script>
<template>
  <p v-if="error" role="alert" class="error">{{ error }}</p>
  <p v-if="notice" role="status" class="success">{{ notice }}</p>
  <p v-if="pending" role="status" class="loading">{{ pending === 'load' ? '正在加载…' : '正在处理…' }}</p>
</template>
