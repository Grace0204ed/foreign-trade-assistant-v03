'use strict';
const {spawnSync}=require('node:child_process'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'fta-december-ui-'));
for(const phase of ['write','restore','verify']){const env={...process.env,QUOTE_DATA_DIR:dir,FTA_DECEMBER_PHASE:phase};delete env.ELECTRON_RUN_AS_NODE;const r=spawnSync(require('electron'),[path.join(__dirname,'test-december-ui.cjs')],{env,stdio:'inherit',timeout:240000});if(r.status!==0)process.exit(r.status||1);}
console.log('PASS December UI, real restart and deletion verification; evidence '+dir);
