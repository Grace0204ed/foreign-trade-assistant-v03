const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const { app, BrowserWindow, dialog, ipcMain, shell, Menu, net } = require("electron");
const { autoUpdater } = require("electron-updater");
const { getMachineId, getLicenseStatus, activateLicense } = require("./license");
const registerInputFocus=require('./editor-input-focus.cjs')({ipcMain,BrowserWindow});
require('./document-output.cjs')({ipcMain,BrowserWindow,dialog,app,getBatchDirectory:(event,token)=>{const grant=pdfDirectories.get(token);if(!grant||grant.sender!==event.sender.id)throw Error('导出目录授权已失效');return grant.directory;}});
// Some office networks interrupt GitHub release downloads over HTTP/2.
app.commandLine.appendSwitch("disable-http2");

let localServer;
let desktopPort = 18765;
let downloadedUpdateFile = "";
let downloadedUpdateMetadata = null;
let fallbackRelease = null;
const {singleFlight,createDownloader}=require('./update-download.cjs');
let fallbackDownloader;
async function githubUpdateFallback(download=false) {
  const base="https://api.github.com/repos/Grace0204ed/foreign-trade-assistant-v03";
  const headers={"User-Agent":"ForeignTradeAssistant","Accept":"application/vnd.github+json"};
  if(!fallbackRelease){
    fallbackRelease=await require('./github-update').discoverRelease(async url=>{
      const response=await net.fetch(url,{headers,signal:AbortSignal.timeout(20000)});
      if(!response.ok)throw new Error(`更新接口返回 ${response.status}`);
      return response.json();
    },base,app.getVersion(),process.platform,process.arch);
    if(!fallbackRelease){publishUpdateState({status:'current',version:app.getVersion(),message:'当前已是最新正式版'});return {status:'current'};}
  }
  if(!download){publishUpdateState({status:'available',version:fallbackRelease.version,message:`发现新版本 ${fallbackRelease.version}（备用连接）`});return {status:'checked',version:fallbackRelease.version};}
  const {asset,version}=fallbackRelease;
  if(!fallbackDownloader)fallbackDownloader=createDownloader({folder:path.join(dataDir(),'updates'),
    fetchAsset:a=>net.fetch(a.url,{headers:{...headers,Accept:'application/octet-stream'},signal:AbortSignal.timeout(600000)}),
    progress:percent=>publishUpdateState({status:'downloading',percent,message:`正在下载 ${percent}%`})});
  publishUpdateState({status:'downloading',version,percent:0,message:'正在校验缓存或下载安装包…'});
  downloadedUpdateFile=await fallbackDownloader(asset);
  downloadedUpdateMetadata=asset;
  publishUpdateState({status:'downloaded',version,percent:100,message:'更新已下载并通过校验，可以重启安装'});return true;
}
let latestUpdateState = { status: "idle", message: "尚未检查更新" };
const packagedSelfTest = process.env.FTA_PACKAGED_SELF_TEST === "1";
// Keep installed upgrades on the same local data directory as the existing desktop app.
app.setPath("userData", process.env.QUOTE_DATA_DIR || path.join(app.getPath("appData"), "foreign-trade-assistant"));
const ownsInstance = packagedSelfTest || app.requestSingleInstanceLock();
if (!ownsInstance) app.quit();
app.on("second-instance", () => {
  const win=BrowserWindow.getAllWindows()[0];
  if(win){if(win.isMinimized())win.restore();if(!win.isVisible())win.show();win.focus();}
});
function dataDir() { return app.getPath("userData"); }

function runPackagedSelfTest() {
  const Database = require("better-sqlite3");
  const probe = new Database(":memory:");
  const result = probe.prepare("SELECT 1 AS ok").get();
  probe.close();
  if (result?.ok !== 1) throw new Error("SQLite packaged runtime returned an invalid result");
  require("express");
  require("electron-updater");
  process.env.QUOTE_DATA_DIR=dataDir();process.env.FTA_STARTER_PRODUCTS='1';
  const {db}=require('../server/db'),profile=JSON.parse(db.prepare('SELECT data_json FROM company_settings WHERE id=1').get().data_json),catalog=require('../server/starter-products').read();
  for(const key of ['companyNameEn','companyNameZh','companyAddressEn','companyAddressZh','companyPhone','companyEmail','contactPerson'])if(profile[key])throw Error('Fresh installation must have blank company data');
  for(const table of ['quotations','quotation_items','quote_versions','quote_series','customers'])if(db.prepare('SELECT COUNT(*) n FROM '+table).get().n)throw Error('Fresh installation contains business records: '+table);
  if(db.prepare('SELECT COUNT(*) n FROM products').get().n!==catalog.productCount)throw Error('Bundled product catalog was not initialized');
  if(db.prepare("SELECT COUNT(*) n FROM products WHERE image_path LIKE 'data:image/%'").get().n!==catalog.products.filter(p=>p.image_path).length)throw Error('Bundled product images are not portable');
  console.log('FTA_FRESH_DISTRIBUTION_OK products='+catalog.productCount+' history=0 customers=0 company=blank');
  console.log(`FTA_PACKAGED_SELF_TEST_OK electron=${process.versions.electron} modules=${process.versions.modules} arch=${process.arch}`);
}

async function startLocalServer() {
  if(localServer?.listening){
    const currentAddress=localServer.address();
    if(currentAddress){desktopPort=currentAddress.port;return;}
  }
  localServer=null;
  process.env.QUOTE_DATA_DIR=dataDir();
  if(app.isPackaged)process.env.FTA_STARTER_PRODUCTS='1';
  const {startServer}=require("../server/index");
  try { localServer=await startServer(desktopPort); }
  catch(error) {
    if(error.code!=="EADDRINUSE")throw error;
    // Never load an older service accidentally when a development copy is still running.
    localServer=await startServer(0);
  }
  let address=localServer?.address();
  if(!localServer?.listening||!address){
    try{localServer?.close();}catch(_){/* ignore stale server */}
    localServer=await startServer(0);
    address=localServer.address();
  }
  if(!address)throw new Error("本地服务启动后未能取得监听端口");
  desktopPort=address.port;
}
async function createWindow() {
  await startLocalServer();
  const win = new BrowserWindow({
    width:1360,height:900,minWidth:1000,minHeight:700,
    title:"外贸助手",show:false,icon:path.join(__dirname,"../assets/app-icon.png"),
    webPreferences:{preload:path.join(__dirname,"preload.js"),contextIsolation:true,nodeIntegration:false}
  });
  let closeAllowed=false, closePending=false;
  registerInputFocus(win);
  win.on('close',event=>{
    if(closeAllowed)return;
    event.preventDefault();if(closePending)return;closePending=true;
    (async()=>{
      const saved=await win.webContents.executeJavaScript('(async()=>window.prepareLeaveWork?await window.prepareLeaveWork():true)()');
      if(!saved)throw Error('自动保存尚未成功，窗口和内容已保留');
      await win.webContents.executeJavaScript('(async()=>{if(window.flushPendingWork)await window.flushPendingWork();})()');
      closeAllowed=true;win.close();
    })()
      .catch(error=>dialog.showErrorBox('未能保存最后的工作','窗口已保留，请重试保存后再退出。\n'+error.message))
      .finally(()=>{closePending=false;});
  });
  win.once("ready-to-show",()=>win.show());
  win.webContents.once("did-finish-load",()=>{if(!win.isVisible())win.show();});
  win.webContents.on("before-input-event",(event,input)=>{
    if(input.type==="keyDown"&&input.key==="F5"){
      event.preventDefault();
      win.webContents.executeJavaScript('(async()=>{if(window.flushPendingWork)await window.flushPendingWork();})()')
        .then(()=>win.webContents.reloadIgnoringCache()).catch(error=>dialog.showErrorBox('刷新前保存失败',error.message));
    }
  });
  await win.loadURL(`http://127.0.0.1:${desktopPort}/index.html`);
}

async function createActivationWindow() {
  const win = new BrowserWindow({
    width:780,height:800,minWidth:560,minHeight:680,resizable:true,maximizable:true,
    title:"激活外贸助手",show:false,icon:path.join(__dirname,"../assets/app-icon.png"),
    webPreferences:{preload:path.join(__dirname,"preload.js"),contextIsolation:true,nodeIntegration:false}
  });
  win.once("ready-to-show",()=>win.show());
  await win.loadFile(path.join(__dirname,"activation.html"));
}

function developmentLicenseBypass() {
  return !app.isPackaged && process.env.FTA_LICENSE_BYPASS === "1";
}

async function openLicensedApplication() {
  if (developmentLicenseBypass() || getLicenseStatus(dataDir(), app.getVersion()).licensed) return createWindow();
  return createActivationWindow();
}

function publishUpdateState(payload) {
  latestUpdateState = { ...latestUpdateState, ...payload, updatedAt: new Date().toISOString() };
  try {
    fs.mkdirSync(dataDir(), { recursive: true });
    fs.appendFileSync(path.join(dataDir(), "update.log"), `${latestUpdateState.updatedAt} ${JSON.stringify(latestUpdateState)}\n`);
  } catch (_) { /* update logging must never block the application */ }
  BrowserWindow.getAllWindows().forEach(win=>{if(!win.isDestroyed())win.webContents.send("app-update-state",payload);});
}
function configureUpdater() {
  autoUpdater.autoDownload=false;
  autoUpdater.autoInstallOnAppQuit=false;
  autoUpdater.allowPrerelease=false;
  autoUpdater.disableDifferentialDownload=true;
  autoUpdater.on("checking-for-update",()=>publishUpdateState({status:"checking",message:"正在检查更新…"}));
  autoUpdater.on("update-available",info=>publishUpdateState({status:"available",version:info.version,message:`发现新版本 ${info.version}`}));
  autoUpdater.on("update-not-available",info=>publishUpdateState({status:"current",version:info.version,message:"当前已是最新正式版"}));
  autoUpdater.on("download-progress",progress=>publishUpdateState({status:"downloading",percent:Math.round(progress.percent||0),transferred:progress.transferred,total:progress.total,message:`正在下载 ${Math.round(progress.percent||0)}%`}));
  autoUpdater.on("update-downloaded",info=>{
    downloadedUpdateFile=String(info?.downloadedFile||"");
    downloadedUpdateMetadata=info.files?.find(file=>String(file.url).endsWith('.exe'))||info.files?.[0]||info;
    publishUpdateState({status:"downloaded",version:info.version,downloadedFile:downloadedUpdateFile,message:"更新已下载，可以重启安装"});
  });
  autoUpdater.on("error",error=>publishUpdateState({status:"error",message:`更新失败：${error.message}`}));
}

async function installDownloadedUpdate() {
  publishUpdateState({status:'downloaded',message:'正在进行安装前自检，请稍候…'});
  try{
    await require('./update-preflight.cjs').runPreflight({installer:downloadedUpdateFile,metadata:downloadedUpdateMetadata,
      installDirectory:path.dirname(process.execPath),dataDirectory:dataDir(),currentVersion:app.getVersion(),pid:process.pid});
  }catch(error){publishUpdateState({status:'error',message:error.message});throw error;}
  // Finish pending recovery writes before an installer can terminate the app.
  for(const win of BrowserWindow.getAllWindows())if(!win.isDestroyed())await win.webContents.executeJavaScript('(async()=>{if(window.flushPendingWork)await window.flushPendingWork();})()');
  if (downloadedUpdateFile && fs.existsSync(downloadedUpdateFile)) {
    // Start setup only after this process releases its executable and SQLite files.
    const {launchInstall}=require('./update-install.cjs');
    try{
      await launchInstall({dataDirectory:dataDir(),installer:downloadedUpdateFile,version:latestUpdateState.version,
        installDirectory:path.dirname(process.execPath),pid:process.pid,sourceVersion:app.getVersion(),metadata:downloadedUpdateMetadata});
    }catch(error){publishUpdateState({status:'error',message:error.message});throw error;}
    publishUpdateState({status:"installing",message:"安装辅助程序已就绪，正在关闭软件；随后会打开安装向导，请查看进度并完成安装。"});
    // Already flushed above. Avoid running the ordinary unsaved-work close dialog again.
    setTimeout(()=>{for(const win of BrowserWindow.getAllWindows())win.destroy();app.quit();},500);
    return { method:"verified-installer" };
  }
  throw Error('安装包已不存在，请重新下载更新；软件未关闭');
}
function startupError(error){
  fs.mkdirSync(dataDir(),{recursive:true});
  fs.appendFileSync(path.join(dataDir(),"startup-error.log"),new Date().toISOString()+" "+(error.stack||error)+"\n");
  dialog.showErrorBox("外贸助手启动失败","未能启动本地服务，历史数据未删除。\n"+error.message+"\n日志位置："+dataDir());
  app.quit();
}

function sendMenuAction(action) {
  const win = BrowserWindow.getAllWindows()[0];
  if (win && !win.isDestroyed()) win.webContents.send("desktop-menu-action", action);
}

function installChineseMenu() {
  Menu.setApplicationMenu(null);
}

if(ownsInstance)app.whenReady().then(() => {
  if (packagedSelfTest) {
    runPackagedSelfTest();
    app.exit(0);
    return;
  }
  installChineseMenu();configureUpdater();
  const installResult=require('./update-install.cjs').readInstallResult(dataDir(),app.getVersion());
  if(installResult)publishUpdateState(installResult);
  return openLicensedApplication();
}).catch(error=>{
  if (packagedSelfTest) {
    console.error("FTA_PACKAGED_SELF_TEST_FAILED", error?.stack || error);
    app.exit(1);
    return;
  }
  startupError(error);
});

app.on("window-all-closed", () => {
  if (localServer) { localServer.close(); localServer=null; }
  if (process.platform !== "darwin") app.quit();
});

app.on("activate", () => {
  if (ownsInstance && BrowserWindow.getAllWindows().length === 0) openLicensedApplication().catch(startupError);
});

ipcMain.handle("get-license-status",()=>getLicenseStatus(dataDir(),app.getVersion()));
ipcMain.handle('get-publisher-contact',()=>require('./publisher-contact').read());
ipcMain.handle('save-publisher-contact',(event,value)=>{
  // Publisher-only: never permit buyers to change contact/payment destinations.
  if(app.isPackaged)throw Error('发行版不能修改发布者收款资料');
  const sender=new URL(event.sender.getURL());
  if(sender.origin!==`http://127.0.0.1:${desktopPort}`||sender.pathname!=='/index.html')throw Error('请在发布者设置中修改');
  return require('./publisher-contact').write(value);
});
ipcMain.handle("activate-license",(_event,activationCode)=>{
  try { return {ok:true,...activateLicense(dataDir(),app.getVersion(),activationCode)}; }
  catch(error){return {ok:false,machineId:getMachineId(),message:error.message};}
});
ipcMain.handle("complete-activation",async(event)=>{
  const status=getLicenseStatus(dataDir(),app.getVersion());
  if(!status.licensed)throw new Error(status.message||"授权验证失败");
  const activationWindow=BrowserWindow.fromWebContents(event.sender);
  await createWindow();
  if(activationWindow&&!activationWindow.isDestroyed())activationWindow.close();
  return true;
});

ipcMain.handle("select-pdf-path", async () => {
  const result = await dialog.showSaveDialog({
    title: "Export PDF / 导出 PDF",
    defaultPath: path.join(app.getPath("desktop"), "quotation.pdf"),
    filters: [{ name: "PDF", extensions: ["pdf"] }]
  });
  return result.canceled ? null : result.filePath;
});

function safePdfFileName(name) {
  const value = String(name || "quotation.pdf")
    .replace(/[\\/:*?"<>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return value.toLowerCase().endsWith(".pdf") ? value : `${value || "quotation"}.pdf`;
}

ipcMain.handle('export-catalog-pdf',async(event,html)=>{
  const parent=BrowserWindow.fromWebContents(event.sender);
  const result=await dialog.showSaveDialog(parent,{title:'导出产品目录 PDF',defaultPath:path.join(app.getPath('desktop'),'产品目录.pdf'),filters:[{name:'PDF',extensions:['pdf']}]});
  if(result.canceled||!result.filePath)return null;
  const preview=await require('./catalog-output.cjs')(BrowserWindow,html,parent);
  try{const {pdf}=await require('./electronic-pdf.cjs').renderElectronic(preview);fs.writeFileSync(result.filePath,pdf);return result.filePath;}finally{preview.destroy();}
});
ipcMain.handle('print-catalog',async(event,html)=>{
  const preview=await require('./catalog-output.cjs')(BrowserWindow,html,BrowserWindow.fromWebContents(event.sender));
  try{return await new Promise((resolve,reject)=>preview.webContents.print({silent:false,printBackground:true},(success,reason)=>success?resolve(true):reason==='cancelled'?resolve(false):reject(Error(reason||'打印未完成'))));}finally{preview.destroy();}
});

ipcMain.handle("export-current-pdf", async (event, fileName) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const result = await dialog.showSaveDialog(win, {
    title: "Export PDF / 导出 PDF",
    defaultPath: path.join(app.getPath("desktop"), safePdfFileName(fileName)),
    filters: [{ name: "PDF", extensions: ["pdf"] }]
  });
  if (result.canceled || !result.filePath) return null;
  return writeWindowPdf(win,result.filePath,false);
});

async function writeWindowPdf(win,filePath,exclusive) {
  await win.webContents.executeJavaScript(`(async()=>{
    await document.fonts.ready;
    const visibleImages=[...document.images].filter(img=>img.src&&getComputedStyle(img).display!=="none");
    await Promise.all(visibleImages.map(img=>img.complete&&img.naturalWidth>0?Promise.resolve():
      Promise.race([img.decode?.()||new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=reject}),new Promise(resolve=>setTimeout(resolve,5000))]).catch(()=>{})));
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  })()`);
  const {pdf} = await require('./electronic-pdf.cjs').renderElectronic(win);
  fs.writeFileSync(filePath, pdf, exclusive?{flag:'wx'}:undefined);
  return filePath;
}
const pdfDirectories=new Map();
ipcMain.handle('select-pdf-directory',async event=>{
  const win=BrowserWindow.fromWebContents(event.sender);
  const result=await dialog.showOpenDialog(win,{title:'选择批量PDF导出文件夹',properties:['openDirectory','createDirectory']});
  if(result.canceled||!result.filePaths[0])return null;
  const token=require('crypto').randomUUID();pdfDirectories.set(token,{sender:event.sender.id,directory:result.filePaths[0]});
  event.sender.once('destroyed',()=>{for(const [key,value]of pdfDirectories)if(value.sender===event.sender.id)pdfDirectories.delete(key);});
  return token;
});
ipcMain.handle('export-batch-pdf',async(event,token,fileName)=>{
  const grant=pdfDirectories.get(token);if(!grant||grant.sender!==event.sender.id)throw new Error('请重新选择导出文件夹');
  const win=BrowserWindow.fromWebContents(event.sender),name=safePdfFileName(fileName);
  for(let index=0;index<10000;index++){
    const target=path.join(grant.directory,index?name.replace(/\.pdf$/i,' ('+index+').pdf'):name);
    if(fs.existsSync(target))continue;
    try{return await writeWindowPdf(win,target,true);}catch(error){if(error.code!=='EEXIST')throw error;}
  }
  throw new Error('同名文件过多，请选择其他文件夹');
});
ipcMain.handle('finish-pdf-batch',(event,token)=>{if(pdfDirectories.get(token)?.sender===event.sender.id)pdfDirectories.delete(token);});

ipcMain.handle("open-data-dir", async () => {
  await shell.openPath(dataDir());
  return dataDir();
});

ipcMain.handle("select-restore-db", async () => {
  const result = await dialog.showOpenDialog({
    title: "Restore Database / 恢复数据库",
    filters: [{ name: "SQLite Database", extensions: ["sqlite", "db"] }],
    properties: ["openFile"]
  });
  return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle("select-import-json", async () => {
  const result = await dialog.showOpenDialog({
    title: "Import Data / 导入数据",
    filters: [{ name: "JSON", extensions: ["json"] }],
    properties: ["openFile"]
  });
  return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle("get-app-version",()=>({version:app.getVersion(),platform:process.platform,arch:process.arch,packaged:app.isPackaged}));
ipcMain.handle("get-update-state",()=>latestUpdateState);
ipcMain.handle("check-for-updates",singleFlight(async()=>{
  if(!app.isPackaged)return {status:"development",message:"开发模式不执行在线更新"};
  if(['downloading','downloaded','installing'].includes(latestUpdateState.status))return latestUpdateState;
  fallbackRelease=null;
  publishUpdateState({status:'checking',message:'正在检查更新…'});
  try {return await githubUpdateFallback();}
  catch(apiError){
    try{const result=await autoUpdater.checkForUpdates();return {status:'checked',version:result?.updateInfo?.version||''};}
    catch(error){const message=`检查更新失败：${apiError.message}；备用连接：${String(error.message).split('\n')[0]}`;publishUpdateState({status:'error',message});throw new Error(message);}
  }
}));
ipcMain.handle("download-update",singleFlight(async()=>{
  if(!app.isPackaged)throw new Error("开发模式不能下载安装包");
  try {
    if(fallbackRelease)return await githubUpdateFallback(true);
    for(let attempt=1;attempt<=3;attempt++){
      try { await autoUpdater.downloadUpdate();return true; }
      catch(error){
        if(attempt===3){await githubUpdateFallback();return githubUpdateFallback(true);}
        publishUpdateState({status:"downloading",message:`下载连接中断，正在重试（${attempt}/3）…`});
        await new Promise(resolve=>setTimeout(resolve,1000*attempt));
      }
    }
  }
  catch(error){publishUpdateState({status:"error",message:`下载更新失败：${error.message}`});throw error;}
}));
ipcMain.handle("install-update",singleFlight(()=>{
  if(!app.isPackaged)throw new Error("开发模式不能安装更新");
  return installDownloadedUpdate();
}));

