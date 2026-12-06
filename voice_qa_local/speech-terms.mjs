// Spelled terms are joined only on an exact vocabulary match. Other suggestions require confirmation.
import {networkTerms} from './book-query.mjs';

const known=new Set([...networkTerms.map(([code])=>code.toUpperCase()),
  'IPP','HTTP','HTTPS','HTTP2','HTTP3','RFC','IPV4','IPV6','RTP','ICMP','IGMP','MAC','MTU','CSMA','CD','CA','FCS','ACK','SACK','SYN','FIN','OSI','PPP','NDP','NTP','TLS','SSH','SNMPV3','WIFI','SSID','WLAN','LAN','WAN','TCPIP','SCTP','QUIC','FC','FCP','ISCSI','USB','FDDI','LLC','NIC','TCPV4','TCPV6']);
// Match a whole run of isolated letters; never take a known substring of an unknown run.
const spelled=/(?<![A-Za-z0-9_Ａ-Ｚａ-ｚ０-９])[A-Za-zＡ-Ｚａ-ｚ](?:[\t\p{Zs}]+[A-Za-zＡ-Ｚａ-ｚ])+(?![A-Za-z0-9_Ａ-Ｚａ-ｚ０-９])/gu;
export function joinSpelledTerms(text) {
  return text.replace(spelled,run=>{
    const code=run.normalize("NFKC").replace(/\s+/gu,"").toUpperCase();
    return known.has(code)?code:run;
  });
}

const acronyms=/[A-Za-z][A-Za-z0-9]+(?:[./_-][A-Za-z0-9]+)*/gu;
const nearby=new Map([
  ['TCP',/运输层|传输层|字节流|报文段|累计确认|可靠传输|握手/u],
  ['IP',/网际|网络层|地址|分组转发|寻址/u],
  ['UDP',/运输层|传输层|数据报|无连接|实时语音/u],
  ['DNS',/域名|解析记录|权威服务器|递归查询/u],
  ['TTL',/缓存|生命期|时长|域名|跳数/u],
  ['CRC',/校验|冗余|余数|生成多项式/u],
  ['ARP',/地址解析|物理地址|MAC|下一跳/u],
  ['DHCP',/动态分配|自动分配|地址配置|租约/u],
  ['OSPF',/链路状态|路由/u], ['RIP',/距离向量|路由/u],
  ['VLAN',/虚拟局域网|广播域|交换机/u],
]);

function oneEdit(a,b) {
  if (a===b || Math.abs(a.length-b.length)>1) return false;
  if (a.length===b.length) {
    const mismatched=[];
    for (let i=0;i<a.length;i++) if(a[i]!==b[i]) mismatched.push(i);
    return mismatched.length===1 || (mismatched.length===2 && mismatched[1]===mismatched[0]+1 &&
      a[mismatched[0]]===b[mismatched[1]] && a[mismatched[1]]===b[mismatched[0]]);
  }
  const [long,short]=a.length>b.length?[a,b]:[b,a];
  for(let i=0;i<long.length;i++) if(long.slice(0,i)+long.slice(i+1)===short) return true;
  return false;
}

export function speechTermSuggestions(text) {
  const input=String(text ?? '');
  if (!input || input.length>300 || /https?:\/\//i.test(input)) return [];
  const result=[];
  for(const token of input.matchAll(acronyms)) {
    const original=token[0], upper=original.toUpperCase();
    if(known.has(upper) || !/^[A-Z]{2,5}$/u.test(upper)) continue;
    const context=input.slice(Math.max(0,token.index-38),token.index+original.length+38);
    // Unknown acronym + one edit + explicit topic clue. If more than one candidate fits, abstain.
    const matches=networkTerms.filter(([label,name])=>{
      const code=label.toUpperCase();
      return oneEdit(upper,code) && (context.includes(name) || nearby.get(code)?.test(context));
    });
    if(matches.length!==1) continue;
    const [replace,name]=matches[0];
    result.push({from:original,replace,name,start:token.index});
    if(result.length>=3) break;
  }
  return result;
}
