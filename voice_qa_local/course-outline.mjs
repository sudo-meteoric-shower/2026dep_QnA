const names = [
  '概述','物理层','数据链路层','媒体访问控制','网络互连',
  '端到端的运输协议','网络应用','网络安全与网络管理','资源管理'
];

export function chapterTitle(chapter) {
  const title=names[chapter-1];
  return '第 '+chapter+' 章'+(title?' '+title:'');
}
