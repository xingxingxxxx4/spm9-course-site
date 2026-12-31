<script setup>
defineProps({ label: { type: String, default: '刷新列表' } });
</script>

<template>
  <button type="button" class="refresh-button" :aria-label="label" :title="label">
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M20 7v5h-5M4 17v-5h5" />
      <path d="M6.1 6.1A8.3 8.3 0 0 1 20 12M4 12a8.3 8.3 0 0 0 13.9 5.9" />
    </svg>
  </button>
</template>

<style scoped>
.refresh-button { display:inline-flex; align-items:center; justify-content:center; width:36px; height:36px; padding:0; border:0; border-radius:4px; background:transparent; color:#68788e; flex:none; }
.refresh-button:hover:enabled { color:var(--blue); background:#e9eff8; }
.refresh-button:active:enabled { background:#dde7f5; }
</style>
