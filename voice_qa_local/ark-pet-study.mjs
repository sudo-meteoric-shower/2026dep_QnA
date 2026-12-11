// Offline conversation starters. The caller may copy a draft into the composer, not send it.
const MAX_TOPIC_LENGTH = 72; // Unicode code points, including any ellipsis.
const TOPIC_PREFIX = '围绕主题「';
const TOPIC_SUFFIX = '」，';
const TOPICLESS_QUESTION = /^(?:那(?:么)?|请问|所以)?(?:(?:这(?:个|题)?|那(?:个|题)?|它)?(?:为什么|为何|什么意思|是什么意思|怎么办|怎么做|怎么理解|怎么解释|怎么用|是什么)|(?:然后|接下来|下一步)呢|举(?:个|一个)?例子|总结一下|再说一遍)$/u;
const FOLLOW_UPS = [
  {id: 'summary', label: '抓住要点', instruction: '用两句话概括要点；依据不足的地方请说明。',
    task: '用一两句话概括主题的核心含义和作用。无需重述原问题，也不要延伸到其他知识点。'},
  {id: 'example', label: '看个例子', instruction: '举一个简短的假设例子，只说明一个课程知识点。',
    task: '给一个完整的假设例子。先交代具体情境，再说明这个知识点如何在该情境中起作用。用「例如」起头，不把假设当作教材事实。'},
  {id: 'quiz', label: '试一道自测', instruction: '出一道不同于原题的小自测，只给题目，不给提示或答案。',
    task: '围绕同一知识点出一道与原问不同的自测题，给出作答所需的全部条件。最终只输出一个用问号结尾的新问题，省略提示、解法、答案和概念讲解。'}
];

export function petDraftIntent(draft) {
  if (typeof draft !== 'string' || !draft.startsWith(TOPIC_PREFIX)) return null;
  const end = draft.indexOf(TOPIC_SUFFIX, TOPIC_PREFIX.length);
  if (end === -1) return null;
  const topic = draft.slice(TOPIC_PREFIX.length, end);
  const option = FOLLOW_UPS.find(({instruction}) => draft.slice(end + TOPIC_SUFFIX.length) === instruction);
  return topic && option ? {topic, action:option.id, task:option.task} : null;
}

export function isQuizPrompt(answer) {
  return /[？?]$/u.test(answer.trim()) && !/(?:答案|解析|解答|答案提示)\s*[：:]/u.test(answer);
}

function questionTopic(question) {
  if (typeof question !== 'string') return '';
  // Limit both the amount we examine and the amount copied to the next draft.
  const clean = question.slice(0, 512).replace(/\s/gu, ' ')
    .replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, '').replace(/ +/g, ' ').trim();
  // Unwrap our own exact drafts so another round doesn't nest prompts progressively.
  const original = petDraftIntent(clean)?.topic || clean;
  if (!/[\p{L}\p{N}]/u.test(original) || TOPICLESS_QUESTION.test(original.replace(/[\p{P}\s]/gu, ''))) return '';
  const topic = Array.from(original.replaceAll('「', '“').replaceAll('」', '”'));
  if (question.length <= 512 && topic.length <= MAX_TOPIC_LENGTH) return topic.join('');
  return topic.slice(0, MAX_TOPIC_LENGTH - 1).join('').trimEnd() + '…';
}

export function getArkPetStudy(input = {}) {
  const {question, hasAnswer, citationCount} = input ?? {};
  const topic = hasAnswer === true ? questionTopic(question) : '';
  if (!topic) {
    return {
      message: '想从哪儿开始？可以先挑一个课上的概念。',
      citationCount: null,
      actions: [{id: 'start', label: '从一个概念开始', draft: '我想复习一个基础概念，请先问我在学哪一章。'}]
    };
  }
  return {
    message: '要接着看看这一题吗？先挑一个方向就好。',
    citationCount: Number.isSafeInteger(citationCount) && citationCount > 0 ? citationCount : null,
    actions: FOLLOW_UPS.map(({id, label, instruction}) => ({
      id, label, draft: `${TOPIC_PREFIX}${topic}${TOPIC_SUFFIX}${instruction}`
    }))
  };
}
