<script setup>
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

const props = defineProps({ url: String, title: String });
const emit = defineEmits(['expired']);
GlobalWorkerOptions.workerSrc = workerUrl;
const canvas = ref(null);
const page = ref(1);
const total = ref(0);
const zoomed = ref(false);
const busy = ref(true);
const error = ref('');
let documentRef;
let loadingTask;
let renderTask;
let controller;
let closed = false;

async function render(number) {
  busy.value = true;
  error.value = '';
  try {
    const source = await documentRef.getPage(number);
    await nextTick();
    if (closed) return;
    const original = source.getViewport({ scale: 1 });
    const viewport = source.getViewport({ scale: Math.min(2, 1400 / original.width, 1900 / original.height) });
    canvas.value.width = Math.ceil(viewport.width);
    canvas.value.height = Math.ceil(viewport.height);
    renderTask = source.render({ canvas: canvas.value, viewport });
    await renderTask.promise;
    page.value = number;
  } catch {
    if (!closed) error.value = '这一页无法显示，请下载课件后查看。';
  } finally {
    busy.value = false;
  }
}

async function load() {
  busy.value = true;
  error.value = '';
  total.value = 0;
  try {
    await loadingTask?.destroy();
    controller = new AbortController();
    const response = await fetch(props.url, {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(60_000)]),
    });
    if (response.status === 401) return emit('expired');
    if (!response.ok) throw new Error();
    const data = new Uint8Array(await response.arrayBuffer());
    if (closed) return;
    const assets = location.origin + '/pdfjs/';
    loadingTask = getDocument({ data, cMapUrl: assets + 'cmaps/', cMapPacked: true,
      standardFontDataUrl: assets + 'standard_fonts/', wasmUrl: assets + 'wasm/',
      iccUrl: assets + 'iccs/', isEvalSupported: false });
    documentRef = await loadingTask.promise;
    total.value = documentRef.numPages;
    await render(1);
  } catch {
    if (!closed) error.value = '预览加载失败。请重试，或下载课件后查看。';
  } finally {
    busy.value = false;
  }
}

onMounted(load);
onBeforeUnmount(() => {
  closed = true;
  controller?.abort();
  renderTask?.cancel();
  loadingTask?.destroy().catch(() => {});
});
</script>

<template>
  <div class="pdf-tools">
    <button type="button" class="outline" :disabled="busy || page <= 1" @click="render(page - 1)">上一页</button>
    <span v-if="total" aria-live="polite">第 {{ page }} / {{ total }} 页</span>
    <button type="button" class="outline" :disabled="busy || !total || page >= total" @click="render(page + 1)">下一页</button>
    <button type="button" class="outline" :disabled="busy || Boolean(error)" @click="zoomed = !zoomed">
      {{ zoomed ? '适合宽度' : '放大' }}
    </button>
  </div>
  <p v-if="busy" role="status">正在加载 PDF…</p>
  <p v-if="error" class="error" role="alert">{{ error }} <button class="outline" @click="load">重试</button></p>
  <div class="pdf-sheet" :class="{ 'pdf-zoomed': zoomed }" :tabindex="zoomed ? 0 : undefined"
    :role="zoomed ? 'region' : undefined" :aria-label="zoomed ? '放大的课件页面' : undefined">
    <canvas ref="canvas" v-show="!busy && !error" role="img"
    :aria-label="title + '，第 ' + page + ' 页'"></canvas></div>
</template>
