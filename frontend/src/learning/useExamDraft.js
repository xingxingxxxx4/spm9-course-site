import { onBeforeUnmount, onMounted, ref, watch } from 'vue';

function sameAnswers(left, right) {
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  const normalized = (answer) => Array.isArray(answer)
    ? answer.length ? JSON.stringify(answer.every((value) => typeof value === 'number') ? [...answer].sort() : answer) : ''
    : answer ?? '';
  return [...keys].every((key) => normalized(left[key]) === normalized(right[key]));
}

export function useExamDraft(answers, request) {
  const status = ref('');
  let current;
  let timer;
  let periodic;
  let inflight;

  function cache(context, value) {
    try {
      if (value) localStorage.setItem(context.key, JSON.stringify(value));
      else localStorage.removeItem(context.key);
      return true;
    } catch {
      return false;
    }
  }

  function pendingCopy(context) {
    return cache(context, {
      previous: context.previous, revision: context.revision, answers: answers.value,
      sent: context.sent,
    });
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(save, 2300);
    periodic ??= setTimeout(save, 5500);
  }

  function save() {
    if (inflight) return inflight;
    inflight = saveCurrent().finally(() => { inflight = null; });
    return inflight;
  }

  async function saveCurrent() {
    clearTimeout(timer);
    clearTimeout(periodic);
    periodic = undefined;
    const context = current;
    if (!context?.dirty || context.saving || context.conflict) return;
    const snapshot = JSON.stringify(answers.value);
    context.saving = true;
    context.sent = JSON.parse(snapshot);
    pendingCopy(context);
    status.value = 'saving';
    try {
      const result = await request(context.path + '/draft', {
        method: 'PUT', body: { previous: context.previous, revision: context.revision, answers: context.sent },
      });
      if (context.finished) return;
      context.retries = 0;
      context.revision = result.revision;
      context.sent = null;
      if (current !== context) {
        // Only remove the copy we sent. A reopened page may have newer edits.
        const local = readLocal(context);
        if (local?.previous === context.previous && JSON.stringify(local.answers) === snapshot) cache(context, null);
        return;
      }
      context.dirty = JSON.stringify(answers.value) !== snapshot;
      if (context.dirty) {
        pendingCopy(context);
        schedule();
      } else {
        cache(context, null);
        status.value = 'saved';
      }
    } catch (error) {
      if (current !== context || context.finished) return;
      context.conflict = error.status === 409 || error.status === 410;
      if (!context.conflict && (!error.status || error.status >= 500) && (context.retries ?? 0) < 5) {
        context.retries = (context.retries ?? 0) + 1;
        timer = setTimeout(save, Math.min(30000, 1000 * 2 ** context.retries));
      }
      const local = pendingCopy(context);
      status.value = context.conflict ? 'conflict' : local ? 'local' : 'failed';
    } finally {
      context.saving = false;
    }
  }

  function readLocal(context) {
    try {
      return JSON.parse(localStorage.getItem(context.key));
    } catch {
      return null;
    }
  }

  function open(path, key, draft) {
    clearTimeout(timer);
    clearTimeout(periodic);
    periodic = undefined;
    current = null;
    const context = { path, key: key + ':' + draft.previous, previous: draft.previous, revision: draft.revision };
    const legacy = readLocal({ key });
    if (!readLocal(context) && legacy?.previous === draft.previous && cache(context, legacy)) cache({ key }, null);
    const local = readLocal(context);
    const matching = local?.previous === draft.previous && local.answers &&
      (local.revision === draft.revision || (local.revision + 1 === draft.revision
        && local.sent && sameAnswers(local.sent, draft.answers)));
    answers.value = matching ? local.answers : draft.answers;
    current = context;
    status.value = matching ? 'local' : local ? 'restored' : draft.revision ? 'saved' : '';
    if (matching) {
      context.dirty = true;
      schedule();
    }
  }

  function leave() {
    void save();
    current = null;
    clearTimeout(timer);
    clearTimeout(periodic);
    periodic = undefined;
  }

  function finish() {
    if (!current) return;
    current.finished = true;
    cache(current, null);
    current = null;
    clearTimeout(timer);
    clearTimeout(periodic);
    periodic = undefined;
  }

  watch(answers, () => {
    if (!current) return;
    current.dirty = true;
    const local = pendingCopy(current);
    if (current.conflict) return;
    status.value = local ? 'saving' : 'unsaved';
    schedule();
  }, { deep: true, flush: 'sync' });
  onMounted(() => window.addEventListener('online', save));
  onBeforeUnmount(() => {
    window.removeEventListener('online', save);
    leave();
  });
  return { status, open, leave, finish, save, hasUnsynced: () => Boolean(current?.dirty), revision: () => current?.revision, previous: () => current?.previous };
}
