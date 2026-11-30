'use strict';
const Countries=require('../assets/customer-countries'),{parsePhoneNumberFromString}=require('libphonenumber-js/max');
const parse=v=>{try{return JSON.parse(v||'{}')}catch{return{}}};
function normalize(row){
 const issues=[],country=Countries.code(row.country),raw=String(row.phone||'').trim();let phone='',email=String(row.email||'').trim().toLowerCase();
 if(!country)issues.push('请补充明确的国家/地区');
 if(raw){const cleaned=raw.replace(/^(?:tel|phone|whatsapp|电话|手机)\s*[:：]?\s*/i,'').replace(/\(0\)/g,'').replace(/^00/,'+');let p;try{p=parsePhoneNumberFromString(cleaned,{defaultCountry:country||undefined,extract:false});if(!p?.isValid()&&!cleaned.startsWith('+'))p=parsePhoneNumberFromString('+'+cleaned.replace(/[\s()-]/g,''),{extract:false});}catch{}if(p?.isValid()&&!p.ext)phone=p.number.slice(1);else issues.push('请核对手机号及国际区号');}else issues.push('请补充手机号');
 if(email&&(!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(email)||/^[=+\-@]/.test(email)))issues.push('请核对邮箱，或留空');
 return {...row,phone:phone||raw,email,country:country?country.toLowerCase():String(row.country||''),issues,ready:!issues.length};
}
function review(input){
 const normalized=input.map(normalize),rows=[],groups=new Map();
 for(const row of normalized){if(!row.ready){rows.push(row);continue;}const key=row.phone+'|'+row.country;const group=groups.get(key)||[];group.push(row);groups.set(key,group);}
 let duplicateCount=0;
 for(const group of groups.values()){
  const emails=[...new Set(group.map(r=>r.email).filter(Boolean))],keep=emails.length?emails:[''];
  for(const email of keep){const candidates=group.filter(r=>r.email===email||!r.email),source=candidates.find(r=>r.email===email)||candidates[0];rows.push({...source,email,sourceCount:candidates.reduce((n,r)=>n+(r.sourceCount||1),0),notice:emails.length>1?'同一号码有不同邮箱，分别保留':''});}
  duplicateCount+=group.length-keep.length;
 }
 rows.sort((a,b)=>String(b.updatedAt||'').localeCompare(String(a.updatedAt||''))||String(a.name||'').localeCompare(String(b.name||''),'zh-CN'));
 return {rows,duplicateCount,readyCount:rows.filter(r=>r.ready).length,pendingCount:rows.filter(r=>!r.ready).length};
}
function collect(db){
 const customers=new Map(db.prepare('SELECT * FROM customers').all().map(c=>[String(c.id),c])),records=db.prepare("SELECT id,customer_id,buyer_json,quote_date,updated_at,status,CASE WHEN json_valid(settings_snapshot_json) THEN json_extract(settings_snapshot_json,'$._quoteMeta.documentType') END document_type FROM quotations WHERE COALESCE(status,'') NOT IN ('Deleted','Void') ORDER BY updated_at DESC").all().filter(r=>!r.document_type||['quotation','invoice'].includes(r.document_type));
 if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='quote_versions'").get())records.push(...db.prepare("SELECT id,customer_id,buyer_json,updated_at,status FROM quote_versions WHERE status NOT IN ('Deleted','Void') ORDER BY updated_at DESC").all());
 return review(records.flatMap(r=>{const b=parse(r.buyer_json),c=customers.get(String(r.customer_id))||{},custom=parse(c.custom_fields_json);if(b.identity==='none')return[];const phone=b.phone||b.whatsapp||c.phone||c.whatsapp_number||'',email=b.email||custom.email||'',country=b.country||c.country||'';if(!phone&&!email)return[];return [{id:r.id,name:b.contact||b.name||b.company||c.name||'未填写姓名',phone,email,country,updatedAt:r.updated_at,sourceCount:1}];}));
}
function csv(rows){const result=review(rows);if(result.pendingCount)throw Error('所选名单中有'+result.pendingCount+'条资料待补全，请核对手机号、邮箱和国家');if(!result.rows.length)throw Error('请先选择客户');return {csv:'phone,email,country\r\n'+result.rows.map(r=>[r.phone,r.email,r.country].map(v=>'"'+String(v).replace(/"/g,'""')+'"').join(',')).join('\r\n')+'\r\n',count:result.rows.length};}
function install(app,db,requireLogin,requireAdmin){
 app.get('/api/admin/meta-customers',requireLogin,requireAdmin,(req,res)=>{try{res.json({ok:true,...collect(db)})}catch(e){res.status(500).json({ok:false,message:'客户名单读取失败：'+e.message})}});
 app.post('/api/admin/meta-customers/export',requireLogin,requireAdmin,(req,res)=>{try{const rows=req.body?.rows;if(!Array.isArray(rows)||rows.length>10000)throw Error('一次最多导出10000条客户，请分批选择');const result=csv(rows);res.json({ok:true,...result,fileName:'Meta_Quoted_Customers_'+new Date().toISOString().slice(0,10)+'.csv'})}catch(e){res.status(400).json({ok:false,message:e.message})}});
}
module.exports={install,collect,normalize,review,csv};
