'use strict';
// Explicit maintainer export: read only product records and product configuration.
// Never copy the application database, browser state, company profiles or history.
const fs=require('fs'),path=require('path'),crypto=require('crypto'),Database=require('better-sqlite3');
function exportCatalog(source,root=path.resolve(__dirname,'..')){
 const db=new Database(path.resolve(source),{readonly:true,fileMustExist:true}),digest=value=>crypto.createHash('sha256').update(value).digest('hex');
 try{
  const rows=db.prepare("SELECT * FROM products WHERE status NOT IN ('Deleted','Void') ORDER BY id").all(),settings=JSON.parse(db.prepare('SELECT data_json FROM company_settings WHERE id=1').get().data_json),ids=new Map(rows.map(p=>[p.id,'starter-p-'+digest(p.id).slice(0,24)]));
  const imageRoot=path.join(root,'assets','starter-product-images');fs.mkdirSync(imageRoot,{recursive:true});const images=new Set();
  const privateKey=key=>/^_quote|^(?:buyer|customer|bank|payment|receiving|account|contact|phone|email|whatsapp|wechat|alipay|signing|signature|stamp|seal|companySnapshot|templateSnapshot|rawImport)/i.test(key);
  const clean=value=>Array.isArray(value)?value.map(clean):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).filter(([key])=>!privateKey(key)).map(([key,v])=>[key,clean(v)])):value;
  const image=value=>{if(!value)return '';const match=String(value).match(/^data:image\/(png|jpe?g|webp);base64,([a-z0-9+/=\r\n]+)$/i);if(!match)throw Error('Product image must be a portable embedded image');const bytes=Buffer.from(match[2],'base64'),name=digest(bytes)+'.'+(match[1].toLowerCase()==='jpg'?'jpeg':match[1].toLowerCase());fs.writeFileSync(path.join(imageRoot,name),bytes);images.add(name);return '/assets/starter-product-images/'+name;};
  const columns=['category','brand','model','aliases','condition','transport_length','transport_width','transport_height','transport_cbm','dimension_unit','weight','transport_method','reference_price','params','remark','record_type','inventory_code','year','working_hours','specific_price','currency','price_status','transport_data_status','template_name'];
  const products=rows.map(p=>{const values=clean(JSON.parse(p.values_json||'{}'));delete values.amount;delete values.qty;delete values.image;delete values.imageDataUrl;delete values.productImage;return {id:ids.get(p.id),...Object.fromEntries(columns.map(k=>[k,p[k]??null])),model_product_id:ids.get(p.model_product_id)||'',image_path:image(p.image_path),values};});
  const hierarchy=clean(settings.productHierarchy||{});hierarchy.deletedProductIds=[];hierarchy.legacyBindings=Object.fromEntries(Object.entries(hierarchy.legacyBindings||{}).filter(([id])=>ids.has(id)).map(([id,v])=>[ids.get(id),v]));
  const catalog={formatVersion:1,productCount:products.length,imageCount:images.size,products,productHierarchy:hierarchy,productSchema:clean(settings.productSchema||{})};
  fs.writeFileSync(path.join(root,'assets','starter-products.json'),JSON.stringify(catalog));
  // Only remove obsolete files in this generated asset directory.
  for(const name of fs.readdirSync(imageRoot))if(/^[a-f0-9]{64}\.(png|jpeg|webp)$/.test(name)&&!images.has(name))fs.unlinkSync(path.join(imageRoot,name));
  return {products:products.length,images:images.size,bytes:fs.statSync(path.join(root,'assets','starter-products.json')).size};
 }finally{db.close();}
}
module.exports=exportCatalog;
if(require.main===module){const source=process.argv[2];if(!source)throw Error('Pass the source product database explicitly');console.log(JSON.stringify(exportCatalog(source)));}
