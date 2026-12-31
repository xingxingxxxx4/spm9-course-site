import { computed, ref } from 'vue';
import { api, newRequestKey } from '../api.js';

export const formatTime = (time) => new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'medium', timeStyle: 'short',
}).format(time);
export const typeLabel = { single: '单选', boolean: '判断', multiple: '多选', fill: '填空', short: '主观简答' };
export const difficultyLabel = { easy: '基础', medium: '进阶', hard: '挑战' };

export function useLearning(props, emit) {
  const pending = ref('');
  const busy = computed(() => Boolean(pending.value));
  const error = ref('');
  const notice = ref('');
  const requests = new Map();

  function request(path, options) {
    return api('/courses/' + props.courseId + '/learning' + path, options);
  }

  async function run(task, action, success = '') {
    if (pending.value) return;
    pending.value = task;
    error.value = notice.value = '';
    try {
      await action();
      notice.value = success;
    } catch (problem) {
      if (problem.status === 401) emit('expired');
      else error.value = problem.message;
    } finally {
      pending.value = '';
    }
  }

  async function commit(path, body, scope = path) {
    let id = requests.get(scope);
    if (!id) {
      id = newRequestKey();
      requests.set(scope, id);
    }
    const result = await request(path, { method: 'POST', body, headers: { 'Idempotency-Key': id } });
    requests.delete(scope);
    return result;
  }

  const attachmentUrl = (assignment, submission) => '/api/courses/' + props.courseId +
    '/learning/assignments/' + assignment + '/submissions/' + submission + '/attachment';

  return { pending, busy, error, notice, request, run, commit, attachmentUrl };
}
