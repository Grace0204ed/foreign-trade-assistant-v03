(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.CustomerCountries=api;})(globalThis,function(){
 'use strict';
 const codes='AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'.split(' ');
 const en=new Intl.DisplayNames(['en'],{type:'region'}),zh=new Intl.DisplayNames(['zh-CN'],{type:'region'}),rows=codes.map(code=>({code,en:en.of(code),zh:zh.of(code)}));
 const key=v=>String(v||'').normalize('NFKC').toLowerCase().replace(/[\s.'’(),，（）/_-]/g,'');
 const aliases={'drcongo':'CD','drc':'CD','刚果金':'CD','刚果民主共和国':'CD','democraticrepublicofthecongo':'CD','congokinshasa':'CD','congo':'CG','刚果':'CG','刚果布':'CG','congobrazzaville':'CG','ivorycoast':'CI','cotedivoire':'CI','côtedivoire':'CI','uae':'AE','uk':'GB','usa':'US','russia':'RU','tanzania':'TZ','vietnam':'VN','southkorea':'KR','中国大陆':'CN','中国内地':'CN'};
 const byName=new Map();for(const row of rows)for(const name of [row.code,row.en,row.zh])byName.set(key(name),row.code);
 function code(value){const raw=String(value||'').trim(),exact=byName.get(key(raw))||aliases[key(raw)];if(exact)return exact;const parts=raw.split(/\s*[\/|]\s*/).map(v=>byName.get(key(v))||aliases[key(v)]).filter(Boolean);return new Set(parts).size===1?parts[0]:'';}
 return {rows,code};
});
