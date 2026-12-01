'use strict';
const fs=require('fs'),path=require('path');
const columns=['id','category','brand','model','aliases','condition','transport_length','transport_width','transport_height','transport_cbm','dimension_unit','weight','transport_method','reference_price','params','remark','record_type','model_product_id','inventory_code','year','working_hours','specific_price','currency','price_status','transport_data_status','template_name','image_path'];
function portableImage(value){if(!value)return '';if(!/^\/assets\/starter-product-images\/[a-f0-9]{64}\.(png|jpeg|webp)$/.test(value))throw Error('初始产品图片路径无效');const bytes=fs.readFileSync(path.join(__dirname,'..',value.slice(1))),extension=path.extname(value).slice(1);if(require('crypto').createHash('sha256').update(bytes).digest('hex')!==path.basename(value).split('.')[0])throw Error('初始产品图片校验失败');return 'data:image/'+extension+';base64,'+bytes.toString('base64');}
function read(){const catalog=JSON.parse(fs.readFileSync(path.join(__dirname,'..','assets','starter-products.json'),'utf8'));if(catalog.formatVersion!==1||catalog.products.length!==catalog.productCount||new Set(catalog.products.map(p=>p.id)).size!==catalog.productCount)throw Error('初始产品库数据无效');return catalog;}
function seed(db){
 // Called only while creating the first company-settings row. Never run as an
 // upgrade, and never resurrect a library that an existing user has emptied.
 if(['products','quotations','customers'].some(table=>db.prepare('SELECT COUNT(*) n FROM '+table).get().n))return false;
 const catalog=read(),stamp=new Date().toISOString(),insert=db.prepare('INSERT INTO products('+columns.join(',')+',values_json,status,search_text,transport_plans_json,raw_import_text,created_at,updated_at) VALUES('+Array(columns.length+7).fill('?').join(',')+')');
 for(const product of catalog.products){const search=[product.category,product.brand,product.model,product.aliases,product.params,product.remark].filter(Boolean).join(' ').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g,'');insert.run(...columns.map(key=>key==='image_path'?portableImage(product.image_path):product[key]??null),JSON.stringify(product.values||{}),'Active',search,'[]','',stamp,stamp);}
 const settings=JSON.parse(db.prepare('SELECT data_json FROM company_settings WHERE id=1').get().data_json);if(catalog.productHierarchy?.nodes?.length)settings.productHierarchy=catalog.productHierarchy;if(catalog.productSchema?.fields?.length)settings.productSchema=catalog.productSchema;
 db.prepare('UPDATE company_settings SET data_json=? WHERE id=1').run(JSON.stringify(settings));
 db.exec('CREATE TABLE IF NOT EXISTS app_migrations (migration_key TEXT PRIMARY KEY,applied_at TEXT NOT NULL,note TEXT DEFAULT \'\')');db.prepare('INSERT OR IGNORE INTO app_migrations(migration_key,applied_at,note) VALUES(?,?,?)').run('starter-products-v1',stamp,'Product-only starter catalog; no company, customer, draft or quotation data');return true;
}
module.exports={read,seed,columns};
