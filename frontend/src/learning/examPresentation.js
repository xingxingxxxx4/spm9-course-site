export const scoreRules = { latest: '最新一次', highest: '最高分' };

export function displayAnswer(answer) {
  if (typeof answer === 'string') return answer.trim() || '未作答';
  if (!answer?.length) return '未作答';
  return answer.map((index) => String.fromCharCode(65 + index)).join('、');
}
