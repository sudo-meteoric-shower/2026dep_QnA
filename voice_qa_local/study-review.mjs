const RESTART = '当前工作台仍在使用旧服务。保存当前对话后，关闭旧的 8021 启动窗口，再运行「启动扩展版.bat」。';

export class StudyServiceError extends Error {}

export async function readStudyResponse(response) {
  if (response.status === 404 && !response.headers.get('Content-Type')?.includes('application/json')) {
    throw new StudyServiceError(RESTART);
  }
  const data = await response.json().catch(() => null);
  if (!data) throw new Error('工作台没有返回有效数据。请重新读取。');
  if (!response.ok) throw new Error(data.message || '暂时无法访问学习功能，请重试。');
  return data;
}

export function verifyPracticeRecord(record) {
  if (record && !(record.kind && record.question && Object.keys(record.fields || {}).length)) {
    throw new StudyServiceError(RESTART);
  }
}

export function appendPracticeReview(doc, container, record) {
  const {fields, result} = record;
  if (!result?.checks) return;
  const element = (tag, text, cls = '') => {
    const node = doc.createElement(tag);
    node.className = cls;
    node.textContent = text;
    return node;
  };
  const list = element('ul', '', 'study-review-list');
  let correct = 0;
  for (const [key, title] of Object.entries(fields)) {
    const check = result.checks[key];
    if (!check) continue;
    if (check.correct) correct++;
    const row = element('li', '', 'study-review-row');
    const heading = element('div', '', 'study-review-title');
    heading.append(element('strong', title), element('span', check.correct ? '正确' : '待复习',
      'study-review-badge '+(check.correct ? 'correct' : 'incorrect')));
    const values = element('dl', '', 'study-review-values');
    for (const [label,value] of [['你的答案',check.submitted],['参考答案',check.expected]]) {
      const pair = element('div', '');
      pair.append(element('dt', label), element('dd', value));
      values.append(pair);
    }
    row.append(heading, values);
    if (check.hint) row.append(element('p', check.hint, 'study-review-hint'));
    list.append(row);
  }
  container.append(element('p', '答对 '+correct+' / '+list.childElementCount+' 项', 'study-review-score'), list);
  if (result.explanation) container.append(element('p', result.explanation, 'study-review-explanation'));
}
