export const scoreRules = { latest: '最新一次', highest: '最高分' };

export function displayAnswer(answer) {
  if (typeof answer === 'string') return answer.trim() || '未作答';
  if (!answer?.length) return '未作答';
  if (answer.some((value) => typeof value !== 'number')) return answer.map((value, index) =>
    `第${index + 1}空：${Array.isArray(value) ? value.join(' / ') : value || '未填写'}`).join('；');
  return answer.map((index) => String.fromCharCode(65 + index)).join('、');
}
