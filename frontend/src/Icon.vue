<script setup>
defineProps({ name: String, size: { type: Number, default: 20 } });
const paths = {
  book: 'M12 7v14M3 18V4a9 9 0 0 1 9 3 9 9 0 0 1 9-3v14a9 9 0 0 0-9 3 9 9 0 0 0-9-3Z',
  grid: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  logout: 'M10 17l5-5-5-5m5 5H3m9-9h7a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-7',
  layers: 'm12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5m-18 4 9 5 9-5',
  plus: 'M12 5v14M5 12h14',
  down: 'm6 9 6 6 6-6',
  file: 'M6 3h8l4 4v14H6zM14 3v5h4M9 13h6m-6 4h6',
  arrow: 'M4 12h15m-6-6 6 6-6 6',
  check: 'm5 12 4 4L19 6',
  upload: 'M12 16V4m-5 5 5-5 5 5M4 16v4h16v-4',
  edit: 'm13 7 4 4M4 20l4-1L20 7l-4-4L4 15Z',
  key: 'M14 12a5 5 0 1 0-2-2l-8 8v3h3l7-7',
  chat: 'M4 4h16v12H10l-6 4zM8 8h8m-8 4h5',
  chart: 'M4 4v16h16M8 16v-4m5 4V8m5 8V5',
};
</script>
<template>
  <svg :width="size" :height="size" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path :d="paths[name]" />
  </svg>
</template>
