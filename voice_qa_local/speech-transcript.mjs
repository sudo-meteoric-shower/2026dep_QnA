import {Converter} from './vendor/opencc-js/t2cn.mjs';

import {joinSpelledTerms} from './speech-terms.mjs';

const toSimplified = Converter({from:'twp',to:'cn'});

export function cleanSpeechTranscript(text) {
  let s=joinSpelledTerms(toSimplified(String(text ?? '').trim()));
  s=s.replace(/<\|\d+(?:\.\d+)?\|>/g,'').replace(/\[\d{2}:\d{2}(:\d{2})?\->\d{2}:\d{2}(:\d{2})?\]/g,'');
  s=s.replace(/(谢谢观看|感谢观看|字幕由.*?提供|请不吝点赞|订阅.*?频道|转载请注明|(?:https?:\/\/|www\.)[^\s，。！？；、]+)/gi,'');
  if (/^[\s（(【\[]*字幕(?:\s*[:：]\s*字幕)+[\s）)】\]。.!！…]*$/u.test(s)) return '';
  const parts=s.split(/(?<=[。！？!?，,])/).map(part=>part.trim()).filter(Boolean);
  const normalized=part=>part.replace(/[\s，,。！？!?]/g,'');
  // 仅去除连续重复的短句，不删除跨句重复的合法技术术语。
  return parts.filter((part,i)=>normalized(part) && (!i || normalized(part)!==normalized(parts[i-1])))
    .join('').replace(/\s+/g,' ').trim();
}
