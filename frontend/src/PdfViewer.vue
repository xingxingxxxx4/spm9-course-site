<script setup>
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
const props = defineProps({ url: String, title: String });
const emit = defineEmits(['expired']);
GlobalWorkerOptions.workerSrc = workerUrl;
const pages = ref([]), total = ref(0), current = ref(1), busy = ref(true), error = ref(''), zoomed = ref(false), scrollArea = ref(null);
const frames = new Map(), nearby = new Set(), pending = new Set();
let documentRef, loadingTask, renderTask, controller, observer, resizeObserver;
let closed = false, rendering = false, renderingPage = 0, revision = 0, scrollFrame = 0, resizeTimer;
const frameRef = (number, element) => { if (element) frames.set(number, element); else frames.delete(number); };
function release(number) {
  const canvas = frames.get(number)?.querySelector('canvas');
  if (renderingPage === number) renderTask?.cancel();
  if (canvas) { canvas.width = 0; canvas.height = 0; }
  const item = pages.value[number - 1];
  if (item && item.status !== 'error') item.status = 'waiting';
}
function updateCurrent() {
  const area = scrollArea.value?.getBoundingClientRect();
  if (!area) return;
  for (const number of [...nearby].sort((a, b) => a - b)) {
    const rect = frames.get(number)?.getBoundingClientRect();
    if (rect && rect.bottom > area.top + 24 && rect.top < area.bottom) {
      current.value = number;
      if (pages.value[number - 1]?.status === 'waiting') pending.add(number);
      break;
    }
  }
}
function scroll() {
  if (scrollFrame) return;
  scrollFrame = requestAnimationFrame(() => { scrollFrame = 0; updateCurrent(); void pump(); });
}
async function renderPage(number) {
  const item = pages.value[number - 1], canvas = frames.get(number)?.querySelector('canvas'), token = revision;
  if (!item || !canvas || !nearby.has(number)) return;
  item.status = 'loading'; renderingPage = number;
  let source;
  try {
    source = await documentRef.getPage(number);
    if (closed || token !== revision || !nearby.has(number)) return;
    const original = source.getViewport({ scale: 1 });
    item.ratio = original.width / original.height;
    const width = Math.max(220, (scrollArea.value.clientWidth - 34) * (zoomed.value ? 1.35 : 1));
    const pixels = Math.min(1800, width * Math.min(2, devicePixelRatio || 1));
    const viewport = source.getViewport({ scale: pixels / original.width });
    canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
    renderTask = source.render({ canvas, viewport });
    await renderTask.promise;
    if (!closed && token === revision && nearby.has(number)) item.status = 'ready';
  } catch (problem) {
    if (!closed && token === revision && problem.name !== 'RenderingCancelledException') item.status = 'error';
  } finally {
    renderTask = null; renderingPage = 0;
    source?.cleanup();
    if (!closed && token === revision && !nearby.has(number)) release(number);
    else if (!closed && token === revision && item.status === 'loading') item.status = 'waiting';
  }
}
async function pump() {
  if (rendering || closed || !documentRef) return;
  rendering = true;
  try {
    while (pending.size && !closed) {
      const top = scrollArea.value?.getBoundingClientRect().top ?? 0;
      const number = [...pending].sort((a, b) => Math.abs((frames.get(a)?.getBoundingClientRect().top ?? Infinity) - top) - Math.abs((frames.get(b)?.getBoundingClientRect().top ?? Infinity) - top))[0];
      pending.delete(number);
      if (nearby.has(number) && pages.value[number - 1]?.status === 'waiting') await renderPage(number);
    }
  } finally { rendering = false; }
}
function invalidate() {
  revision++; renderTask?.cancel();
  for (const item of pages.value) { item.status = 'waiting'; release(item.number); }
  for (const number of nearby) pending.add(number);
  void pump();
}
async function zoom() { zoomed.value = !zoomed.value; await nextTick(); invalidate(); }
function retryPage(number) { pages.value[number - 1].status = 'waiting'; pending.add(number); void pump(); }
async function load() {
  busy.value = true; error.value = ''; revision++;
  observer?.disconnect(); resizeObserver?.disconnect(); controller?.abort(); renderTask?.cancel();
  nearby.clear(); pending.clear(); pages.value = []; total.value = 0; current.value = 1;
  try {
    await loadingTask?.destroy();
    controller = new AbortController();
    const response = await fetch(props.url, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(60000)]) });
    if (response.status === 401) return emit('expired');
    if (!response.ok) throw new Error('fetch');
    const data = new Uint8Array(await response.arrayBuffer());
    if (closed) return;
    const assets = location.origin + '/pdfjs/';
    loadingTask = getDocument({ data, cMapUrl: assets + 'cmaps/', cMapPacked: true,
      standardFontDataUrl: assets + 'standard_fonts/', wasmUrl: assets + 'wasm/', iccUrl: assets + 'iccs/', isEvalSupported: false });
    documentRef = await loadingTask.promise;
    const first = await documentRef.getPage(1);
    const viewport = first.getViewport({ scale: 1 });
    if (closed) return;
    total.value = documentRef.numPages;
    pages.value = Array.from({ length: total.value }, (_, index) => ({ number: index + 1, status: 'waiting', ratio: viewport.width / viewport.height }));
    busy.value = false;
    await nextTick();
    if (closed) return;
    observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const number = Number(entry.target.dataset.page);
        if (entry.isIntersecting) { nearby.add(number); if (pages.value[number - 1]?.status === 'waiting') pending.add(number); }
        else { nearby.delete(number); pending.delete(number); release(number); }
      }
      updateCurrent(); void pump();
    }, { root: scrollArea.value, rootMargin: '450px 0px' });
    for (const element of frames.values()) observer.observe(element);
    let previousWidth = scrollArea.value.clientWidth;
    resizeObserver = new ResizeObserver(() => {
      const width = scrollArea.value?.clientWidth;
      if (width && Math.abs(width - previousWidth) > 12) { previousWidth = width; clearTimeout(resizeTimer); resizeTimer = setTimeout(invalidate, 150); }
    });
    resizeObserver.observe(scrollArea.value);
  } catch {
    if (!closed) error.value = '预览加载失败，请重试或下载课件查看。';
  } finally { busy.value = false; }
}
onMounted(load);
onBeforeUnmount(() => {
  closed = true; revision++; observer?.disconnect(); resizeObserver?.disconnect(); controller?.abort();
  renderTask?.cancel(); cancelAnimationFrame(scrollFrame); clearTimeout(resizeTimer);
  for (const number of frames.keys()) release(number);
  loadingTask?.destroy().catch(() => {});
});
</script>

<template>
  <div v-if="total" class="continuous-tools">
    <span aria-live="polite">第 {{ current }} / {{ total }} 页</span><span class="muted">向下滚动阅读</span>
    <button type="button" class="outline" @click="zoom">{{ zoomed ? '适合宽度' : '放大' }}</button>
  </div>
  <p v-if="busy" role="status">正在加载课件…</p>
  <p v-if="error" class="error" role="alert">{{ error }} <button class="outline" @click="load">重试</button></p>
  <div v-if="pages.length" ref="scrollArea" class="continuous-pdf" role="region" aria-label="课件连续预览" tabindex="0" @scroll.passive="scroll">
    <div class="continuous-pages" :class="{ enlarged: zoomed }">
      <article v-for="item in pages" :key="item.number" :ref="(element) => frameRef(item.number, element)" class="pdf-page" :data-page="item.number" :data-status="item.status" :aria-label="'第' + item.number + '页'">
        <header class="pdf-page-label">第 {{ item.number }} 页</header>
        <div class="pdf-page-sheet" :style="{ aspectRatio: String(item.ratio) }">
          <canvas v-show="item.status === 'ready'" width="0" height="0" role="img" :aria-label="title + '，第 ' + item.number + ' 页'"></canvas>
          <div v-if="item.status !== 'ready'" class="pdf-placeholder">
            <template v-if="item.status === 'error'"><p>本页加载失败</p><button class="outline" @click="retryPage(item.number)">重试本页</button></template>
            <p v-else>{{ item.status === 'loading' ? '正在显示…' : '第 ' + item.number + ' 页' }}</p>
          </div>
        </div>
      </article>
    </div>
  </div>
</template>

<style scoped>
.continuous-tools { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 10px 18px; font-size: 13px; }
.continuous-tools button { min-height: 34px; padding: 5px 12px; }
.continuous-pdf { height: min(68dvh, 820px); min-height: 260px; overflow: auto; overscroll-behavior: contain; background: #e9edf2; border: 1px solid var(--line); border-radius: 4px; scrollbar-gutter: stable; }
.continuous-pages { width: 100%; padding: 4px 16px 20px; }
.continuous-pages.enlarged { width: 135%; }
.pdf-page { min-width: 0; }
.pdf-page-label { padding: 10px 0 5px; text-align: center; font-size: 12px; color: var(--muted); }
.pdf-page-sheet { position: relative; background: white; width: 100%; box-shadow: 0 1px 4px #14213b14; }
.pdf-page-sheet canvas { display: block; width: 100%; height: 100%; }
.pdf-placeholder { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; color: var(--muted); font-size: 13px; }
@media(max-width: 600px) { .continuous-pages { padding-inline: 6px; } .continuous-pdf { height: 62dvh; } }
</style>
