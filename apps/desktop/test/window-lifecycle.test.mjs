import desktopLocale from '../renderer/locale.cjs';
const { posText } = desktopLocale;
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import { MAX_QUEUE_DISPLAYS, normalizeCustomerDisplayConfig, normalizeQueueDisplayConfig,
  queueClaimsCustomerDisplay, selectQueueDisplays } from '../src/display-policy.mjs';
const source=readFileSync(new URL('../src/main.mjs',import.meta.url),'utf8').replace(/\r\n/g,'\n');
function body(name) {
  const start=source.indexOf(`function ${name}(`);
  assert.ok(start>=0);
  return (source.slice(start-6,start)==='async ' ? 'async ' : '')+source.slice(start,source.indexOf('\n}\n',start)+3);
}
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
test('permission and token refusals do not manufacture a desktop connectivity recovery',()=>{
  const context=vm.createContext({activePairing:{},randomUUID:()=> '11111111-1111-4111-8111-111111111111',
    pairingTargetKey:()=> 'target',connectionJournal:{append:async()=>{}},
    verifiedConnection:null,connectionNeedsRecoveryTarget:null,scheduleDiagnosticFlush:()=>{}});
  vm.runInContext(body('recordConnectionDiagnostic'),context);
  context.recordConnectionDiagnostic({code:'POS_PERMISSION'});
  context.recordConnectionDiagnostic({code:'POS_AUTHENTICATION'});
  assert.equal(context.connectionNeedsRecoveryTarget,null);
  context.recordConnectionDiagnostic({code:'POS_NETWORK'});
  assert.equal(context.connectionNeedsRecoveryTarget,'target');
});
for(const paired of [true,false]) test(`reopening the cashier works with a surviving utility window (paired=${paired})`,()=>{
  const calls=[],window={isDestroyed:()=>false};
  const context=vm.createContext({posText,mainWindow:null,activePairing:paired?{}:null,
    pendingRefreshRequest:null,startupNavigation:null,mainLoadRecovery:null,app:{isReady:()=>true},
    BrowserWindow:{getAllWindows:()=>[{}]},createMainWindow:()=>{calls.push('create');return window;},
    startPosNavigation:()=>calls.push('pos'),restoreSavedPairing:()=>calls.push('restore')});
  vm.runInContext(`${body('reopenMainWindow')};reopenMainWindow();`,context);
  assert.equal(context.mainWindow,window);
  assert.deepEqual(calls,['create',paired?'pos':'restore']);
});
test('reopening a destroyed cashier does not inherit its unfinished navigation or refresh',()=>{
  const calls=[];
  const oldWindow={isDestroyed:()=>true};
  const newWindow={isDestroyed:()=>false};
  const timer=setTimeout(()=>assert.fail('stale refresh timer fired'),1000);
  const context=vm.createContext({mainWindow:oldWindow,activePairing:{},app:{isReady:()=>true},
    pendingRefreshRequest:{timer},startupNavigation:Promise.resolve(),mainLoadRecovery:Promise.resolve(),
    clearTimeout,createMainWindow:()=>newWindow,
    startPosNavigation:()=>{calls.push('pos');assert.equal(context.startupNavigation,null);
      assert.equal(context.mainLoadRecovery,null);assert.equal(context.pendingRefreshRequest,null);},
    restoreSavedPairing:()=>assert.fail('pairing is already active')});
  vm.runInContext(`${body('reopenMainWindow')};reopenMainWindow();`,context);
  assert.equal(context.mainWindow,newWindow);
  assert.deepEqual(calls,['pos']);
});
test('late close of an old cashier leaves the replacement display windows open',()=>{
  const calls=[];
  const oldWindow={};const newWindow={};
  const context=vm.createContext({mainWindow:newWindow,pendingRefreshRequest:null,pendingUnpair:null,
    startupNavigation:null,mainLoadRecovery:null,clearTimeout,
    clearPosReadiness:()=>{},
    closeCustomerDisplayWindow:()=>calls.push('customer'),
    closeQueueDisplayWindow:()=>calls.push('queue'),
    closePosPopupWindows:()=>calls.push('popups')});
  vm.runInContext(body('handleMainWindowClosed'),context);
  context.handleMainWindowClosed(oldWindow);
  assert.equal(context.mainWindow,newWindow);
  assert.deepEqual(calls,[]);
  context.handleMainWindowClosed(newWindow);
  assert.equal(context.mainWindow,null);
  assert.deepEqual(calls,['customer','queue','popups']);
});
test('cashier-opened /pos popups close with the cashier and on unpair, and only once',async()=>{
  const popup=(name)=>{const w={name,closed:0,destroyed:false,listeners:{},
    isDestroyed:()=>w.destroyed,close:()=>{w.closed++;w.destroyed=true;w.listeners.closed?.();},
    once:(event,fn)=>{w.listeners[event]=fn;}};return w;};
  const make=()=>vm.createContext({posPopupWindows:new Set(),mainWindow:null,pendingRefreshRequest:null,
    pendingUnpair:null,startupNavigation:null,mainLoadRecovery:null,clearTimeout,
    clearPosReadiness:()=>{},
    closeCustomerDisplayWindow:()=>{},closeQueueDisplayWindow:()=>{}});
  const closing=make();
  vm.runInContext(`${body('trackPosPopupWindow')};${body('closePosPopupWindows')};${body('handleMainWindowClosed')}`,closing);
  const cashier={},manual=popup('manual'),board=popup('board'),gone=popup('gone');
  closing.mainWindow=cashier;
  for(const w of [manual,board,gone]) closing.trackPosPopupWindow(w);
  gone.close();
  assert.equal(closing.posPopupWindows.size,2,'a popup closed by the user leaves the set');
  closing.handleMainWindowClosed(cashier);
  assert.deepEqual([manual.closed,board.closed,gone.closed],[1,1,1]);
  assert.equal(closing.posPopupWindows.size,0);

  const unpairPopup=popup('manual');
  const unpairing=vm.createContext({posText,activePairing:{serverUrl:'https://shop.example',token:'FAKE'},
    pairingRestoreError:null,pairingInProgress:false,pairingRevision:0,pairingRestoreRequest:0,
    startupNavigation:null,pendingRefreshRequest:null,posPopupWindows:new Set(),
    verifiedConnection:null,diagnosticFlushTimer:null,
    installApplicationMenu:()=>{},closeCustomerDisplayWindow:()=>{},clearPosReadiness:()=>{},clearTimeout,
    applyPairingPin:()=>{},pairingPersistence:()=>({remove:async()=>{}})});
  vm.runInContext(`${body('trackPosPopupWindow')};${body('closePosPopupWindows')}`,unpairing);
  unpairing.trackPosPopupWindow(unpairPopup);
  const result=await vm.runInContext(`${body('removePairing')};removePairing();`,unpairing);
  assert.equal(result.ok,true);
  assert.equal(unpairPopup.closed,1,'a popup must not keep running on the removed pairing');
});
test('only an installer-named pairing handoff path is consumed (it is deleted after reading)',async()=>{
  const nodePath=await import('node:path');
  const pick=(argument)=>vm.runInNewContext(`${body('pairingHandoffArgument')};pairingHandoffArgument();`,
    {process:{argv:['bms-pos',argument]},path:nodePath.default});
  const dir=nodePath.resolve('/installer-state');
  for(const name of ['pairing-handoff.json','bms-pairing-handoff.json','pairing-handoff-0a1b2c3d4e5f.json'])
    assert.equal(pick(`--pairing-handoff=${nodePath.join(dir,name)}`),nodePath.join(dir,name),name);
  for(const name of ['notes.txt','pairing.json','desktop.ini','pairing-handoff.json.bak','x-pairing-handoff.json'])
    assert.equal(pick(`--pairing-handoff=${nodePath.join(dir,name)}`),null,`${name} must be ignored, never removed`);
  assert.equal(pick('--pairing-handoff=pairing-handoff.json'),null,'relative paths stay refused');
});
test('second launch and macOS activation restore/focus the existing minimized cashier',()=>{
  const calls=[];
  vm.runInNewContext(`${body('reopenMainWindow')};reopenMainWindow();`,{
    app:{isReady:()=>true},mainWindow:{isDestroyed:()=>false,isMinimized:()=>true,
      restore:()=>calls.push('restore'),show:()=>calls.push('show'),focus:()=>calls.push('focus')},
    createMainWindow:()=>assert.fail('must reuse the cashier'),
  });
  assert.deepEqual(calls,['restore','show','focus']);
  assert.match(source,/app\.on\("second-instance", reopenMainWindow\)/);
  assert.match(source,/app\.on\("activate", reopenMainWindow\)/);
});
test('a failed cashier reload shows local recovery without clearing pairing',async()=>{
  const screens=[],diagnostics=[];const paired={serverUrl:'https://shop.example'};
  const window={isDestroyed:()=>false};
  const context=vm.createContext({URL,posText,mainWindow:window,activePairing:paired,
    startupNavigation:null,mainLoadRecovery:null,mainPosNavigationStartedAt:Date.now()-50,
    isPosPath:pathname=>pathname.startsWith('/pos/'),
    recordConnectionDiagnostic:fields=>diagnostics.push(fields),
    certificateMismatchMessage:async()=>null,
    showStartup:async(state,message,target)=>screens.push({state,message,target}),
    console:{error:()=>assert.fail('recovery should load')}});
  vm.runInContext(`${body('handleMainPosLoadFailure')};handleMainPosLoadFailure(mainWindow,-106,'https://shop.example/pos/app',true);`,context);
  await context.mainLoadRecovery;
  assert.equal(screens.length,1);
  assert.equal(screens[0].state,'error');
  assert.equal(screens[0].target,window);
  assert.match(screens[0].message,/เชื่อมต่อหน้าขายไม่สำเร็จ/);
  assert.ok(diagnostics[0].durationMs>=50);
  assert.equal(diagnostics[0].nativeCode,-106);
  assert.equal(context.activePairing,paired);
  assert.match(source,/webContents\.on\("did-fail-load"[\s\S]*?handleMainPosLoadFailure\(window, errorCode, failedUrl, isMainFrame\)/);
});
test('a visible POS control removes the bundled loading cover; a late timeout cannot hide it',async()=>{
  const calls=[],timers=new Map();let nextTimer=0,uiReady=true;
  const paired={serverUrl:'https://shop.example',token:'FAKE'};
  const window={isDestroyed:()=>false,getContentBounds:()=>({x:0,y:0,width:1024,height:700}),
    on:()=>{},removeListener:()=>{},show:()=>calls.push('show'),
    webContents:{getURL:()=> 'https://shop.example/pos/restaurant',executeJavaScript:async()=>uiReady}};
  const covers=[];
  const BrowserWindow=class {constructor(){this.dead=false;covers.push(this);}isDestroyed(){return this.dead;}
    loadFile(){calls.push('loading-file');return Promise.resolve();}showInactive(){calls.push('cover');}
    setBounds(){}once(){}destroy(){this.dead=true;calls.push('cover-closed');}};
  const context=vm.createContext({URL,console,mainWindow:window,activePairing:paired,pairingRevision:4,
    posReadiness:null,mainPosNavigationStartedAt:10,POS_UI_READY_TIMEOUT_MS:45_000,
    POS_UI_EVIDENCE:'evidence',BrowserWindow,LOADING_FILE:'/app/loading.html',getAppLanguage:()=> 'th',
    pairingTargetKey:p=>p?.token ?? null,
    setTimeout:(fn,ms)=>{const id=++nextTimer;timers.set(id,{fn,ms});return id;},
    clearTimeout:id=>timers.delete(id),recordConnectionDiagnostic:()=>assert.fail('no failure'),
    showStartup:()=>assert.fail('ready UI must stay visible')});
  vm.runInContext(`${body('clearPosReadiness')};${body('currentPosReadiness')};${body('pollPosReadiness')};${body('beginPosReadiness')}`,context);
  await context.beginPosReadiness(window,'/pos/restaurant',true);
  await Promise.resolve();
  assert.equal(context.posReadiness,null);
  assert.deepEqual(calls,['loading-file','cover','show','cover-closed']);
  assert.equal(covers[0].dead,true);
  assert.equal(timers.size,0);
  uiReady=false;
});
test('HTTP 200 without visible POS UI reaches bounded local recovery, while a slow UI can recover first',async()=>{
  const screens=[],diagnostics=[],timers=new Map();let nextTimer=0,ready=false;
  const paired={serverUrl:'https://shop.example',token:'FAKE'};
  const window={isDestroyed:()=>false,getContentBounds:()=>({x:0,y:0,width:1024,height:700}),
    on:()=>{},removeListener:()=>{},show:()=>{},
    webContents:{getURL:()=> 'https://shop.example/pos/app',executeJavaScript:async()=>ready}};
  const BrowserWindow=class {constructor(){this.dead=false;}isDestroyed(){return this.dead;}
    loadFile(){return Promise.resolve();}showInactive(){}setBounds(){}once(){}destroy(){this.dead=true;}};
  const context=vm.createContext({URL,console,mainWindow:window,activePairing:paired,pairingRevision:1,
    posReadiness:null,mainPosNavigationStartedAt:0,POS_UI_READY_TIMEOUT_MS:45_000,
    POS_UI_EVIDENCE:'evidence',BrowserWindow,LOADING_FILE:'/app/loading.html',getAppLanguage:()=> 'th',posText,
    pairingTargetKey:p=>p?.token ?? null,
    setTimeout:(fn,ms)=>{const id=++nextTimer;timers.set(id,{fn,ms});return id;},
    clearTimeout:id=>timers.delete(id),recordConnectionDiagnostic:fields=>diagnostics.push(fields),
    showStartup:async(state,message)=>{screens.push({state,message});context.clearPosReadiness();}});
  vm.runInContext(`${body('clearPosReadiness')};${body('currentPosReadiness')};${body('pollPosReadiness')};${body('beginPosReadiness')}`,context);
  await context.beginPosReadiness(window,'/pos/app',true);await Promise.resolve();
  assert.ok(context.posReadiness,'a loaded but blank document remains covered');
  const firstTimeout=[...timers.values()].find(timer=>timer.ms===45_000).fn;
  firstTimeout();await Promise.resolve();
  assert.equal(screens[0].state,'ui-error');assert.match(screens[0].message,/ตรวจรายการล่าสุด/);
  assert.equal(diagnostics[0].code,'POS_UI_NOT_READY');assert.equal(context.activePairing,paired);
  await context.beginPosReadiness(window,'/pos/app',true);await Promise.resolve();
  ready=true;
  const poll=[...timers.values()].find(timer=>timer.ms===250);
  poll.fn();await Promise.resolve();
  assert.equal(context.posReadiness,null);
  firstTimeout();await Promise.resolve();
  assert.equal(screens.length,1,'old timeout cannot replace a ready register');
});
test('stale readiness and timeout cannot change a replacement cashier or pairing',async()=>{
  const screens=[];const oldWindow={isDestroyed:()=>false,webContents:{getURL:()=> 'https://old.example/pos/app',executeJavaScript:async()=>true}};
  const newWindow={isDestroyed:()=>false};
  const oldPairing={serverUrl:'https://old.example',token:'old'};
  const oldState={window:oldWindow,pairing:oldPairing,revision:1,path:'/pos/app',canProbe:true,
    cover:{isDestroyed:()=>false,destroy:()=>screens.push('old cover closed')},timeout:1,poll:2};
  const context=vm.createContext({URL,mainWindow:newWindow,activePairing:{serverUrl:'https://new.example',token:'new'},
    pairingRevision:2,posReadiness:oldState,pairingTargetKey:p=>p?.token ?? null,
    clearTimeout:()=>{},setTimeout:()=>3,POS_UI_EVIDENCE:'evidence',mainPosNavigationStartedAt:0});
  vm.runInContext(`${body('currentPosReadiness')};${body('pollPosReadiness')}`,context);
  assert.equal(context.currentPosReadiness(oldState),false);
  context.pollPosReadiness(oldState);
  await Promise.resolve();
  assert.deepEqual(screens,[]);
  assert.equal(context.posReadiness,oldState);
});
test('full reload first covers the cashier and only reloads its current window',async()=>{
  const calls=[];const window={isDestroyed:()=>false,webContents:{getURL:()=> 'https://shop.example/pos/restaurant',reloadIgnoringCache:()=>calls.push('reload')}};
  const context=vm.createContext({URL,mainWindow:window,activePairing:{serverUrl:'https://shop.example'},
    isPosPath:path=>path.startsWith('/pos'),pendingRefreshRequest:null,posReadiness:null,
    beginPosReadiness:async target=>{calls.push('cover');context.posReadiness={window:target};}});
  vm.runInContext(`${body('reloadMainApplication')};reloadMainApplication();`,context);
  await Promise.resolve();
  assert.deepEqual(calls,['cover','reload']);
  assert.doesNotMatch(body('reloadMainApplication'),/printReceipt|recordPosSale|mutation/);
});
test('renderer crash replaces only the active cashier with local recovery and keeps pairing',async()=>{
  const screens=[],diagnostics=[];const pairing={serverUrl:'https://shop.example',token:'FAKE'};
  const window={isDestroyed:()=>false,webContents:{getURL:()=> 'https://shop.example/pos/restaurant'}};
  const context=vm.createContext({URL,posText,activePairing:pairing,mainWindow:window,
    clearPosReadiness:()=>screens.push('cover-closed'),recordConnectionDiagnostic:fields=>diagnostics.push(fields),
    showStartup:async(state,message,target)=>screens.push({state,message,target}),console:{error:()=>{}}});
  vm.runInContext(body('handleMainRendererGone'),context);
  context.handleMainRendererGone({isDestroyed:()=>false,webContents:window.webContents},{reason:'crashed'});
  assert.deepEqual(screens,[]);
  context.handleMainRendererGone(window,{reason:'crashed'});
  await Promise.resolve();
  assert.equal(diagnostics[0].code,'POS_RENDERER_CRASHED');
  assert.equal(diagnostics[0].route,'/pos/restaurant');
  assert.equal(screens[1].state,'error');
  assert.equal(screens[1].target,window);
  assert.equal(context.activePairing,pairing);
});
test('a pinned server presenting another certificate says so instead of blaming the internet',async()=>{
  const screens=[];const probes=[];const window={isDestroyed:()=>false};
  const context=vm.createContext({URL,posText,mainWindow:window,activePairing:{serverUrl:'https://192.168.1.20:8443'},
    startupNavigation:null,mainLoadRecovery:null,mainPosNavigationStartedAt:Date.now(),
    isPosPath:pathname=>pathname.startsWith('/pos/'),recordConnectionDiagnostic:()=>{},
    certificateMismatchMessage:async()=>{probes.push('probe');return 'CERTIFICATE CHANGED';},
    showStartup:async(state,message)=>screens.push({state,message}),
    console:{error:()=>assert.fail('recovery should load')}});
  vm.runInContext(body('handleMainPosLoadFailure'),context);
  context.handleMainPosLoadFailure(window,-2,'https://192.168.1.20:8443/pos/app',true);
  await context.mainLoadRecovery;
  assert.deepEqual(screens,[{state:'error',message:'CERTIFICATE CHANGED'}]);
  context.mainLoadRecovery=null;
  context.handleMainPosLoadFailure(window,-2,'https://192.168.1.20:8443/pos/app',true,{httpStatus:503,message:'HTTP 503'});
  await context.mainLoadRecovery;
  assert.equal(screens[1].message,'HTTP 503','a server that answered is never reported as a certificate change');
  assert.equal(probes.length,1);
  const source=readFileSync(new URL('../src/main.mjs',import.meta.url),'utf8');
  assert.match(source,/error\?\.serverResponded === true \? null : await certificateMismatchMessage\(\)/,
    'startup failures probe only when the server never answered');
  assert.match(source,/verdict === "mismatch"\s*\? posText\("ใบรับรองของเซิร์ฟเวอร์ร้านไม่ตรงกับที่เครื่องนี้จับคู่ไว้/);
});
test('failed subresources, cancelled or stale navigations never replace the cashier',()=>{
  const screens=[];const window={isDestroyed:()=>false};
  const context=vm.createContext({URL,posText,mainWindow:window,activePairing:{serverUrl:'https://shop.example'},
    startupNavigation:null,mainLoadRecovery:null,isPosPath:pathname=>pathname.startsWith('/pos/'),
    showStartup:async state=>screens.push(state),console:{error:()=>{}}});
  vm.runInContext(body('handleMainPosLoadFailure'),context);
  const fail=(code,url,main=true,target=window)=>context.handleMainPosLoadFailure(target,code,url,main);
  fail(-106,'https://shop.example/pos/app',false);
  fail(-3,'https://shop.example/pos/app');
  fail(-106,'https://other.example/pos/app');
  fail(-106,'https://shop.example/admin');
  context.startupNavigation=Promise.resolve();fail(-106,'https://shop.example/pos/app');context.startupNavigation=null;
  fail(-106,'https://shop.example/pos/app',true,{isDestroyed:()=>false});
  assert.deepEqual(screens,[]);
});
test('main POS HTTP 5xx recovers even when Chromium completes the navigation',async()=>{
  const screens=[];const window={webContents:{id:41},isDestroyed:()=>false};
  const context=vm.createContext({URL,posText,mainWindow:window,activePairing:{serverUrl:'https://shop.example'},
    startupNavigation:Promise.resolve(),mainLoadRecovery:null,mainPosNavigationStartedAt:Date.now()-50,
    recordConnectionDiagnostic:()=>{},
    isPosPath:pathname=>pathname.startsWith('/pos/'),
    showStartup:async(state,message,target)=>screens.push({state,message,target}),
    console:{error:()=>assert.fail('recovery should load')}});
  vm.runInContext(`${body('handleMainPosLoadFailure')};${body('handleMainPosHttpResponse')}`,context);
  const response=(statusCode,resourceType='mainFrame',webContentsId=41,url='https://shop.example/pos/app')=>
    context.handleMainPosHttpResponse(window,{statusCode,resourceType,webContentsId,url});
  response(503,'script');response(503,'mainFrame',42);response(200);response(503,'mainFrame',41,'https://other.example/pos/app');
  assert.deepEqual(screens,[]);
  response(503);
  await context.mainLoadRecovery;
  assert.equal(screens.length,1);
  assert.equal(screens[0].state,'error');
  assert.equal(screens[0].target,window);
  assert.match(screens[0].message,/HTTP 503/);
  assert.match(source,/webRequest\.onCompleted\(\{ urls: \["<all_urls>"\] \}, \(details\) => \{\s+handleMainPosHttpResponse\(window, details\)/);
});
test('Retry waits for an in-flight failed navigation and keeps the saved pairing',async()=>{
  const pending=deferred();let navigations=0;
  const pairing={serverUrl:'https://shop.example'};
  const window={isDestroyed:()=>false,webContents:{getURL:()=>`file:///app/startup.html?state=error`}};
  const context=vm.createContext({mainWindow:window,activePairing:pairing,pairingRevision:4,
    startupNavigation:pending.promise,mainLoadRecovery:null,STARTUP_FILE:'/app/startup.html',
    fileURLToPath:value=>new URL(value).pathname,startPosNavigation:()=>{navigations++;}});
  vm.runInContext(`${body('retryStartupFromRecovery')};retryStartupFromRecovery();`,context);
  assert.equal(navigations,0);
  pending.resolve();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(navigations,1);
  assert.equal(context.activePairing,pairing);
  assert.match(source,/ipcMain\.handle\("bms-pos:retry-startup"[\s\S]*?retryStartupFromRecovery\(\)/);
});
for(const changed of ['screen','pairing','window']) test(`a queued Retry cannot interrupt a newer ${changed}`,async()=>{
  const pending=deferred();let navigations=0,url='file:///app/startup.html?state=error';
  const window={isDestroyed:()=>false,webContents:{getURL:()=>url}};
  const context=vm.createContext({mainWindow:window,activePairing:{serverUrl:'https://shop.example'},
    pairingRevision:4,startupNavigation:pending.promise,mainLoadRecovery:null,
    STARTUP_FILE:'/app/startup.html',fileURLToPath:value=>new URL(value).pathname,
    startPosNavigation:()=>{navigations++;}});
  vm.runInContext(`${body('retryStartupFromRecovery')};retryStartupFromRecovery();`,context);
  if(changed==='screen') url='https://shop.example/pos/app';
  if(changed==='pairing') context.pairingRevision++;
  if(changed==='window') context.mainWindow={isDestroyed:()=>false};
  pending.resolve();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(navigations,0);
});
for(const fail of [true,false]) test(`a late server probe cannot replace a newer setup screen (failure=${fail})`,async()=>{
  const screens=[];let finish,startedResolve;
  const started=new Promise(resolve=>{startedResolve=resolve;});
  const context=vm.createContext({posText,mainWindow:{isDestroyed:()=>false},activePairing:{serverUrl:'https://old.example'},startupNavigation:null,pairingRevision:0,
    showStartup:async(state)=>screens.push(state),
    ensurePairingServerAvailable:()=>new Promise((resolve,reject)=>{finish=()=>fail?reject(Error('offline')):resolve();startedResolve();}),
    showPos:()=>assert.fail('old pairing must not navigate'),reconcileCustomerDisplay:()=>{},console:{error:()=>{}}});
  const operation=vm.runInContext(`${body('startPosNavigation')};startPosNavigation();`,context);
  await started;
  context.activePairing=null;finish();await operation;
  assert.deepEqual(screens,['loading']);
});
test('a pairing verification cannot write after the setup frame changes; simultaneous requests are bounded',async()=>{
  const handlers=new Map();let finish,setup=true,writes=0;
  const context=vm.createContext({posText,ipcMain:{handle:(name,fn)=>handlers.set(name,fn),on:()=>{}},
    pairingInProgress:false,pairingRevision:0,pairingRestoreRequest:0,activePairing:null,isSetupFrame:()=>setup,currentSecureStorageStatus:()=>({ok:true}),
    parsePairingCodeInput:()=>null,applyPairingPin:()=>{},
    parsePairingInput:()=>({ok:true,serverUrl:'https://shop.example',token:'FAKE'}),
    verifyPairing:()=>new Promise(resolve=>{finish=resolve;}),writePairing:()=>{writes++;},
    installApplicationMenu:()=>{},startPosNavigation:()=>{}});
  vm.runInContext(`${body('registerIpc')};registerIpc();`,context);
  const pair=handlers.get('bms-pos:pair');
  const pending=pair({},{});
  assert.equal((await pair({},{})).ok,false);
  setup=false;finish({ok:true});
  assert.equal((await pending).ok,false);assert.equal(writes,0);assert.equal(context.pairingInProgress,false);
});

test('pairing carries frame validity into the disk commit and never navigates after closure', async () => {
  const handlers=new Map(), saving=deferred(), entered=deferred();
  let setup=true, guard, navigations=0;
  const context=vm.createContext({posText,ipcMain:{handle:(name,fn)=>handlers.set(name,fn),on:()=>{}},
    pairingInProgress:false,pairingRevision:0,pairingRestoreRequest:0,activePairing:null,
    isSetupFrame:()=>setup,currentSecureStorageStatus:()=>({ok:true}),
    parsePairingCodeInput:()=>null,applyPairingPin:()=>{},
    parsePairingInput:()=>({ok:true,serverUrl:'https://shop.example',token:'FAKE'}),
    verifyPairing:async()=>({ok:true}),writePairing:(_pairing,current)=>{guard=current;entered.resolve();return saving.promise;},
    installApplicationMenu:()=>{},startPosNavigation:()=>{navigations++;}});
  vm.runInContext(`${body('registerIpc')};registerIpc();`,context);
  const pending=handlers.get('bms-pos:pair')({},{});
  await entered.promise;
  assert.equal(guard(),true);
  setup=false;
  assert.equal(guard(),false);
  // Simulate a rename already committed while the original setup window closed.
  saving.resolve();
  assert.equal((await pending).ok,true);
  assert.equal(navigations,0);
  assert.equal(context.activePairing,null);
  assert.equal(context.pairingInProgress,false);
});

test('a slow disk restore cannot replace a newer pairing',async()=>{
  const read=deferred(),screens=[];
  const newer={serverUrl:'https://new.example',token:'FAKE-new'};
  const context=vm.createContext({posText,mainWindow:{isDestroyed:()=>false},activePairing:null,pairingRestoreError:null,
    pairingRevision:0,pairingRestoreRequest:0,pairingRestoreTask:null,
    configPath:()=>'',decryptedToken:()=>'',readSavedPairing:()=>read.promise,
    pairingPersistence:()=>({read:()=>read.promise}),installApplicationMenu:()=>{},
    startPosNavigation:()=>screens.push('pos'),showSetup:()=>screens.push('setup'),showStartup:()=>screens.push('recovery')});
  const restore=vm.runInContext(`${body('readPairing')};${body('restoreSavedPairing')};restoreSavedPairing();`,context);
  context.pairingRevision++;
  context.activePairing=newer;
  read.resolve({serverUrl:'https://old.example',token:'FAKE-old'});
  await restore;
  assert.equal(context.activePairing,newer);
  assert.deepEqual(screens,[]);
});

test('reopening during installer verification shares the handoff and restores only the newest window',async()=>{
  const handoff=deferred(),entered=deferred();let reads=0,consumed=0;
  const screens=[],pairing={serverUrl:'https://shop.example',token:'FAKE'};
  const context=vm.createContext({posText,mainWindow:{isDestroyed:()=>false},activePairing:null,pairingRestoreError:null,
    pairingRevision:0,pairingRestoreRequest:0,pairingRestoreTask:null,
    readPairing:async()=>{reads++;return {pairing:null,error:null};},
    consumePairingHandoff:()=>{consumed++;entered.resolve();return handoff.promise;},
    applyPairingPin:()=>{},installApplicationMenu:()=>{},startPosNavigation:()=>screens.push(context.mainWindow),showSetup:()=>assert.fail('must restore handoff')});
  vm.runInContext(body('restoreSavedPairing'),context);
  const first=context.restoreSavedPairing();await entered.promise;
  const newWindow={isDestroyed:()=>false};context.mainWindow=newWindow;
  const second=context.restoreSavedPairing();
  handoff.resolve(pairing);await Promise.all([first,second]);
  assert.equal(reads,1);assert.equal(consumed,1);assert.equal(context.activePairing,pairing);
  assert.deepEqual(screens,[newWindow]);
});

test('a stale failed disk read cannot replace a newer recovery outcome',async()=>{
  const old=deferred(),screens=[],pairing={serverUrl:'https://new.example',token:'FAKE'};
  const context=vm.createContext({posText,mainWindow:{isDestroyed:()=>false},activePairing:null,pairingRestoreError:null,
    pairingRevision:0,pairingRestoreRequest:0,pairingRestoreTask:null,
    readPairing:()=>old.promise,showStartup:()=>screens.push('error'),installApplicationMenu:()=>{}});
  vm.runInContext(body('restoreSavedPairing'),context);
  const restoring=context.restoreSavedPairing();
  context.pairingRevision++;context.activePairing=pairing;
  old.resolve({pairing:null,error:{userMessage:'locked'}});await restoring;
  assert.equal(context.activePairing,pairing);assert.equal(context.pairingRestoreError,null);assert.deepEqual(screens,[]);
});

test('change-server denial does not navigate and successful removal targets its original window',async()=>{
  const handlers=new Map(),window={},screens=[];let result={ok:false,error:'Cannot remove'},setup;
  const context=vm.createContext({posText,mainWindow:window,ipcMain:{handle:(name,fn)=>handlers.set(name,fn),on:()=>{}},
    isStartupFrame:()=>true,isPairedCashierFrame:()=>true,removePairing:async()=>result,
    showSetup:async target=>{setup=target;screens.push('setup');}});
  vm.runInContext(`${body('registerIpc')};registerIpc();`,context);
  assert.equal((await handlers.get('bms-pos:change-server')({})).ok,false);assert.deepEqual(screens,[]);
  result={ok:true};assert.equal((await handlers.get('bms-pos:unpair')({})).ok,true);assert.equal(setup,window);
});

test('failed removal preserves the live pairing and returns an actionable failure',async()=>{
  const pairing={serverUrl:'https://shop.example',token:'FAKE'},failure=deferred();
  let reconciled=0;
  const context=vm.createContext({posText,activePairing:pairing,pairingRestoreError:null,pairingInProgress:false,
    pairingRevision:0,pairingRestoreRequest:0,startupNavigation:null,pendingRefreshRequest:null,
    verifiedConnection:{targetKey:'old'},diagnosticFlushTimer:null,
    installApplicationMenu:()=>{},closeCustomerDisplayWindow:()=>{},clearPosReadiness:()=>{},clearTimeout,
    scheduleCustomerDisplayReconcile:()=>reconciled++,
    pairingPersistence:()=>({remove:()=>failure.promise})});
  const removing=vm.runInContext(`${body('removePairing')};removePairing();`,context);
  failure.reject(Error('EACCES'));
  const result=await removing;
  assert.equal(result.ok,false);assert.ok(result.error);
  assert.equal(context.activePairing,pairing);
  assert.equal(reconciled,1);
});

for (const replaced of [false,true]) test(`unpair navigation requires its initiating frame and never replaces a new window (replaced=${replaced})`,async()=>{
  const handlers=new Map(),frame={},window={webContents:{},isDestroyed:()=>false};
  let timeout,navigated=0;
  const context=vm.createContext({posText,mainWindow:window,activePairing:null,pendingUnpair:null,
    ipcMain:{handle:(name,fn)=>handlers.set(name,fn),on:()=>{}},
    isPairedCashierFrame:()=>true,removePairing:async()=>({ok:true}),
    setTimeout:fn=>{timeout=fn;return 1;},clearTimeout:()=>{},console,
    showSetup:async()=>{navigated++;}});
  vm.runInContext(`${body('finishUnpairNavigation')};${body('registerIpc')};registerIpc();`,context);
  const event={sender:window.webContents,senderFrame:frame};
  assert.equal((await handlers.get('bms-pos:unpair')(event,{deferSetup:true})).ok,true);
  assert.equal(navigated,0,'successful removal must wait for renderer cleanup');
  assert.equal((await handlers.get('bms-pos:complete-unpair')({...event,senderFrame:{}})).ok,false);
  assert.equal(navigated,0);
  if(replaced) {context.mainWindow={};timeout();}
  else assert.equal((await handlers.get('bms-pos:complete-unpair')(event)).ok,true);
  assert.equal(navigated,replaced?0:1);
  assert.equal(context.pendingUnpair,null);
});

test('a stale macOS local probe cannot reopen startup or start the old runtime after unpair',async()=>{
  const pending=deferred(),screens=[],started=[];let probes=0;
  const pairing={serverUrl:'http://127.0.0.1:3100'};
  const context=vm.createContext({posText,activePairing:pairing,mainWindow:{isDestroyed:()=>false},pairingRevision:0,
    probePairingServer:()=>++probes===1?pending.promise:Promise.resolve(),isManagedLocalServerUrl:()=>true,process:{platform:'darwin'},
    canRecoverByStartingManagedLocalRuntime:()=>true,showStartup:()=>screens.push('starting'),
    startManagedLocalRuntime:()=>started.push('runtime')});
  const ensuring=vm.runInContext(`${body('ensurePairingServerAvailable')};ensurePairingServerAvailable(activePairing);`,context);
  context.activePairing=null;context.pairingRevision++;
  pending.reject(Error('offline'));await ensuring;
  assert.deepEqual(screens,[]);assert.deepEqual(started,[]);
});

test('display hotplug after closing the cashier does not resurrect a customer window',()=>{
  let created=0,closed=0;
  const context=vm.createContext({posText,activePairing:{},mainWindow:null,customerDisplayConfig:{mode:'auto'},
    offerCustomerDisplaySetup:()=>{},closeCustomerDisplayWindow:()=>closed++,broadcastCustomerDisplayState:()=>{},
    screen:{getAllDisplays:()=>[{},{}]},cashierDisplay:()=>({id:1}),selectCustomerDisplay:()=>({id:2}),
    createCustomerDisplayWindow:()=>created++});
  vm.runInContext(`${body('reconcileCustomerDisplay')};reconcileCustomerDisplay();`,context);
  assert.equal(created,0);assert.equal(closed,1);
});

test('only the cashier main frame can control displays, attention or unpair', async () => {
  const frame = {url:'https://shop.example/pos/app'};
  const sender = {mainFrame:frame};
  const window = {webContents:sender,isDestroyed:()=>false};
  const handlers = new Map();
  let removed=0;
  const context=vm.createContext({posText,URL,mainWindow:window,activePairing:{serverUrl:'https://shop.example'},
    ipcMain:{handle:(name,fn)=>handlers.set(name,fn),on:()=>{}},
    removePairing:async()=>{removed++;return {ok:false};}});
  vm.runInContext(`${body('isPosPath')};${body('isPairedPosFrame')};${body('isPairedCashierFrame')};${body('registerIpc')};registerIpc();`,context);
  const event={sender,senderFrame:frame};
  assert.equal(context.isPairedCashierFrame(event),true);
  for (const denied of [{sender:{mainFrame:frame},senderFrame:frame},
    {sender,senderFrame:{...frame}}, {sender,senderFrame:{url:'https://other.example/pos'}}]) {
    assert.equal(context.isPairedCashierFrame(denied),false);
    assert.equal((await handlers.get('bms-pos:unpair')(denied)).ok,false);
  }
  for (const route of ['manual','queue-board','display']) {
    frame.url=`https://shop.example/pos/${route}`;
    assert.equal(context.isPairedCashierFrame(event),false);
    assert.equal((await handlers.get('bms-pos:unpair')(event)).ok,false);
  }
  assert.equal(removed,0);
});

test('utility windows cannot navigate or redirect into another register, origin or local file',()=>{
  const handlers=new Map();let popup;
  const context=vm.createContext({posText,URL,activePairing:{serverUrl:'https://shop.example'}});
  vm.runInContext(body('secureUtilityWindow'),context);
  context.secureUtilityWindow({webContents:{on:(name,fn)=>handlers.set(name,fn),setWindowOpenHandler:fn=>{popup=fn;}}},'https://shop.example/pos/queue-board');
  for(const kind of ['will-navigate','will-redirect']) {
    for(const url of ['https://shop.example/pos/app','https://shop.example/admin','https://other.example/pos/queue-board','file:///setup.html']) {
      let prevented=false;
      handlers.get(kind)({preventDefault:()=>{prevented=true;}},url);
      assert.equal(prevented,true,url);
    }
    handlers.get(kind)({preventDefault:()=>assert.fail('same utility route allowed')},'https://shop.example/pos/queue-board?desktop=1');
  }
  assert.equal(popup().action,'deny');
});

test('managed display retries a failed page load and stops after closing or unpairing',async()=>{
  const pending=[];const closed=[];let attempts=0,current=true,destroyed=false;
  const window={webContents:{id:42},isDestroyed:()=>destroyed,on:(name,handler)=>{if(name==='closed')closed.push(handler);},
    loadURL:()=>{attempts++;return attempts===1?Promise.reject(Error('offline')):Promise.resolve();}};
  const context=vm.createContext({posText,setTimeout:(handler)=>{pending.push(handler);return pending.length;},
    clearTimeout:()=>{},window,isCurrent:()=>current,utilityHttpRetries:new Map()});
  vm.runInContext(`${body('loadUtilityWithRetry')};loadUtilityWithRetry(window,'https://shop.example/pos/queue-board',isCurrent);`,context);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(attempts,1);
  assert.equal(pending.length,1);
  pending.shift()();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(attempts,2);

  window.loadURL=()=>{attempts++;return Promise.reject(Error('offline again'));};
  context.loadUtilityWithRetry(window,'https://shop.example/pos/queue-board',context.isCurrent);
  await new Promise(resolve=>setImmediate(resolve));
  current=false;
  pending.shift()();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(attempts,3,'unpairing prevents another request');
  current=true;
  context.loadUtilityWithRetry(window,'https://shop.example/pos/queue-board',context.isCurrent);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(attempts,4);
  destroyed=true;for(const handler of closed)handler();
  pending.shift()();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(attempts,4,'closed windows do not retry');
});

test('managed display retries only its own HTTP 5xx page',async()=>{
  const timers=[];let attempts=0;
  const window={webContents:{id:42},isDestroyed:()=>false,on:()=>{},
    loadURL:()=>{attempts++;return Promise.resolve();}};
  const context=vm.createContext({URL,utilityHttpRetries:new Map(),window,
    setTimeout:(handler)=>{timers.push(handler);return timers.length;},clearTimeout:()=>{}});
  vm.runInContext(`${body('loadUtilityWithRetry')};${body('handleUtilityHttpResponse')}`,context);
  context.loadUtilityWithRetry(window,'https://shop.example/pos/display',()=>true);
  const response=(statusCode,resourceType='mainFrame',webContentsId=42,url='https://shop.example/pos/display')=>
    context.handleUtilityHttpResponse({statusCode,resourceType,webContentsId,url});
  response(503,'script');response(200);response(503,'mainFrame',99);
  response(503,'mainFrame',42,'https://shop.example/pos/app');
  response(503,'mainFrame',42,'https://other.example/pos/display');
  assert.equal(timers.length,0);
  response(503);response(503);
  assert.equal(timers.length,1,'two failed responses schedule one retry');
  timers.shift()();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(attempts,2);
  assert.match(source,/handleMainPosHttpResponse\(window, details\);\s+handleUtilityHttpResponse\(details\)/);
});

test('display configuration writes exclude overlapping legacy and combined controls and release on failure',async()=>{
  const handlers=new Map(),gate=deferred();let writes=0;
  const context=vm.createContext({posText,ipcMain:{handle:(name,fn)=>handlers.set(name,fn),on:()=>{}},
    isPairedCashierFrame:()=>true,managedDisplayOperationBusy:false,
    normalizeCustomerDisplayConfig,normalizeQueueDisplayConfig,
    customerDisplayConfig:{mode:'off'},queueDisplayConfig:{mode:'off'},
    writeQueueDisplayConfig:()=>{writes++;return gate.promise;},closeQueuePreviewWindow:()=>{},
    reconcileQueueDisplay:()=>{},currentQueueDisplayState:()=>({})});
  vm.runInContext(`${body('registerIpc')};registerIpc();`,context);
  const save=handlers.get('bms-pos:set-queue-display-config');
  const first=save({}, {mode:'auto'});
  for(const name of ['set-queue-display-config','set-queue-displays-config','set-customer-display-config','set-external-display-role']) {
    assert.equal((await handlers.get(`bms-pos:${name}`)({}, {mode:'off',role:'queue'})).ok,false);
  }
  assert.equal(writes,1);
  gate.resolve();assert.equal((await first).ok,true);
  context.writeQueueDisplayConfig=async()=>{throw Error('disk full');};
  assert.equal((await save({}, {mode:'off'})).ok,false);
  assert.equal(context.managedDisplayOperationBusy,false);
  assert.equal(context.queueDisplayConfig.mode,'auto');
});

test('queue reconciliation opens three independent windows, closes only a removed monitor, and preserves preview',()=>{
  const displays=[{id:10},{id:20},{id:30},{id:40}];
  const windows=new Map();const opened=[],closed=[];
  const preview={isDestroyed:()=>false};
  const context=vm.createContext({activePairing:{},mainWindow:{isDestroyed:()=>false},
    queueDisplayConfig:normalizeQueueDisplayConfig({mode:'auto',displayCount:3}),
    queueDisplayWindows:windows,queuePreviewWindow:preview,screen:{getAllDisplays:()=>displays},
    cashierDisplay:()=>displays[0],customerDisplayTargetId:()=>null,selectQueueDisplays,
    createQueueDisplayWindow:(display)=>{if (!windows.has(String(display.id))) {
      opened.push(display.id);windows.set(String(display.id),{isDestroyed:()=>false});}},
    closeManagedQueueDisplayWindow:(id)=>{closed.push(id);windows.delete(id);},
    closeQueueDisplayWindow:()=>assert.fail('pairing remains active'),broadcastQueueDisplayState:()=>{}});
  vm.runInContext(body('reconcileQueueDisplay'),context);
  context.reconcileQueueDisplay();
  assert.deepEqual(opened,[20,30,40]);assert.deepEqual(closed,[]);
  displays.splice(2,1);
  context.reconcileQueueDisplay();
  assert.deepEqual(closed,['30']);assert.equal(context.queuePreviewWindow,preview);
  displays.splice(2,0,{id:30});
  context.reconcileQueueDisplay();
  assert.deepEqual(opened,[20,30,40,30]);
  context.queueDisplayConfig=normalizeQueueDisplayConfig({mode:'off'});
  context.reconcileQueueDisplay();
  assert.deepEqual([...windows.keys()],[]);assert.equal(context.queuePreviewWindow,preview);
});

test('queue state chooses one deterministic audio owner and keeps missing selected screens visible',()=>{
  const displays=[{id:10},{id:20},{id:30}];
  const windows=new Map([['30',{isDestroyed:()=>false}],['20',{isDestroyed:()=>false}]]);
  const context=vm.createContext({posText,MAX_QUEUE_DISPLAYS,queueDisplayWindows:windows,queuePreviewWindow:null,
    queueDisplayConfig:normalizeQueueDisplayConfig({mode:'selected',targetDisplayIds:['20','30','40'],audioDisplayId:'30'}),
    screen:{getAllDisplays:()=>displays},cashierDisplay:()=>displays[0],
    customerDisplayTargetId:()=>null,selectQueueDisplays,
    displaySummary:(display,index)=>({id:String(display.id),label:`Screen ${index+1}`}),isWaylandSession:()=>false});
  vm.runInContext(body('currentQueueDisplayState'),context);
  const initial=context.currentQueueDisplayState();
  assert.equal(initial.audioDisplayId,'30');
  assert.equal(initial.screens.filter((screen)=>screen.audio).length,1);
  assert.equal(initial.screens.find((screen)=>screen.id==='40').connected,false);
  windows.delete('30');
  const fallback=context.currentQueueDisplayState();
  assert.equal(fallback.audioDisplayId,'20');
  assert.equal(fallback.screens.find((screen)=>screen.id==='20').audio,true);
});

test('multi-queue IPC rejects invalid assignments and atomically releases a conflicting customer screen',async()=>{
  const handlers=new Map(),writes=[];let authorized=true;
  const screens=[{id:10},{id:20},{id:30},{id:40}];
  const context=vm.createContext({posText,MAX_QUEUE_DISPLAYS,
    ipcMain:{handle:(name,fn)=>handlers.set(name,fn),on:()=>{}},
    isPairedCashierFrame:()=>authorized,managedDisplayOperationBusy:false,
    normalizeCustomerDisplayConfig,normalizeQueueDisplayConfig,queueClaimsCustomerDisplay,selectQueueDisplays,
    customerDisplayConfig:normalizeCustomerDisplayConfig({mode:'selected',targetDisplayId:'20'}),
    queueDisplayConfig:normalizeQueueDisplayConfig({mode:'off'}),
    screen:{getAllDisplays:()=>screens},cashierDisplay:()=>screens[0],
    customerDisplayTargetId:()=>context.customerDisplayConfig.mode === 'off' ? null : '20',
    writeManagedDisplayConfigs:async(...args)=>writes.push(args),
    reconcileCustomerDisplay:()=>{},reconcileQueueDisplay:()=>{},
    currentManagedDisplayState:()=>({})});
  vm.runInContext(`${body('registerIpc')};registerIpc();`,context);
  const save=handlers.get('bms-pos:set-queue-displays-config');
  const base={mode:'selected',displayCount:2,targetDisplayIds:['20','30'],audioDisplayId:'30'};
  authorized=false;
  assert.equal((await save({},base)).ok,false);
  authorized=true;
  for(const input of [
    {...base,targetDisplayIds:['20','20']},
    {...base,targetDisplayIds:['10']},
    {...base,targetDisplayIds:['20','30','40','50']},
    {...base,targetDisplayIds:['99']},
    {...base,audioDisplayId:'40'},
    {...base,mode:'auto',displayCount:4,targetDisplayIds:[]},
  ]) assert.equal((await save({},input)).ok,false);
  assert.equal(writes.length,0);
  assert.equal((await save({},base)).ok,true);
  assert.equal(writes.length,1);
  assert.equal(writes[0][0].mode,'off');
  assert.deepEqual(context.queueDisplayConfig.targetDisplayIds,['20','30']);
  assert.equal(context.queueDisplayConfig.audioDisplayId,'30');
  assert.equal(context.customerDisplayConfig.mode,'off');
  screens.splice(2);
  context.customerDisplayConfig=normalizeCustomerDisplayConfig({mode:'auto'});
  assert.equal((await save({}, {mode:'auto',displayCount:1,targetDisplayIds:[],audioDisplayId:null})).ok,true);
  assert.equal(writes[1][0].mode,'off','auto queue setup hands off the only external screen');
  context.queueDisplayConfig=normalizeQueueDisplayConfig({mode:'auto',displayCount:2,audioDisplayId:'30'});
  assert.equal((await save({}, {mode:'auto',displayCount:2,targetDisplayIds:[],audioDisplayId:'30'})).ok,true,
    'retry keeps a saved audio screen that is temporarily disconnected');
  assert.equal((await save({}, {mode:'auto',displayCount:2,targetDisplayIds:[],audioDisplayId:'40'})).ok,false,
    'an unrelated disconnected screen cannot become the audio owner');
  screens.push({id:30},{id:40},{id:50});
  assert.equal((await save({}, {mode:'auto',displayCount:4,targetDisplayIds:[],audioDisplayId:null})).ok,true,
    'four connected external monitors can be requested');
  assert.equal((await save({}, {mode:'selected',displayCount:4,
    targetDisplayIds:['20','30','40','50'],audioDisplayId:'50'})).ok,true,
    'four connected external monitors can be selected with one audio owner');
});

test('queue window presentation is read-only, frame-scoped and assigns audio to one managed window',()=>{
  const managedA={isDestroyed:()=>false,webContents:{}};
  const managedB={isDestroyed:()=>false,webContents:{}};
  const preview={isDestroyed:()=>false,webContents:{}};
  const context=vm.createContext({URL,queueDisplayWindows:new Map([['20',managedA],['30',managedB]]),
    queuePreviewWindow:preview,isPairedPosFrame:()=>true,
    currentQueueDisplayState:()=>({audioDisplayId:'30'})});
  vm.runInContext(body('queueWindowPresentationForEvent'),context);
  const request=(sender,url='https://shop.example/pos/queue-board',subframe=false)=>{
    const frame={url};sender.mainFrame=subframe?{}:frame;
    return context.queueWindowPresentationForEvent({sender,senderFrame:frame});
  };
  assert.deepEqual({...request(managedA.webContents)}, {displayId:'20',audioEnabled:false,preview:false});
  assert.deepEqual({...request(managedB.webContents)}, {displayId:'30',audioEnabled:true,preview:false});
  assert.deepEqual({...request(preview.webContents)}, {displayId:null,audioEnabled:false,preview:true});
  assert.equal(request(managedB.webContents,'https://shop.example/pos/app'),null);
  assert.equal(request(managedB.webContents,'https://shop.example/pos/queue-board',true),null);
  context.isPairedPosFrame=()=>false;
  assert.equal(request(managedB.webContents),null);
});

test('fullscreen authority is limited to a paired managed queue main frame',()=>{
  const managed={isDestroyed:()=>false,webContents:{}};
  const preview={isDestroyed:()=>false,webContents:{}};
  const context=vm.createContext({URL,queueDisplayWindows:new Map([['20',managed]]),
    queuePreviewWindow:preview,isPairedPosFrame:()=>true,
    currentQueueDisplayState:()=>({audioDisplayId:'20'})});
  vm.runInContext(`${body('queueWindowPresentationForEvent')};${body('managedQueueWindowForEvent')}`,context);
  const request=(sender,url='https://shop.example/pos/queue-board',subframe=false)=>{
    const frame={url};sender.mainFrame=subframe?{}:frame;
    return context.managedQueueWindowForEvent({sender,senderFrame:frame});
  };
  assert.equal(request(managed.webContents),managed);
  assert.equal(request(preview.webContents),null);
  assert.equal(request({},'https://shop.example/pos/queue-board'),null);
  assert.equal(request(managed.webContents,'https://shop.example/pos/app'),null);
  assert.equal(request(managed.webContents,'https://shop.example/pos/queue-board',true),null);
  context.isPairedPosFrame=()=>false;
  assert.equal(request(managed.webContents),null);
});

test('assigning a customer monitor releases only that monitor from a three-screen queue',async()=>{
  const handlers=new Map(),writes=[];
  const screens=[{id:10},{id:20},{id:30},{id:40}];
  const context=vm.createContext({posText,ipcMain:{handle:(name,fn)=>handlers.set(name,fn),on:()=>{}},
    isPairedCashierFrame:()=>true,managedDisplayOperationBusy:false,
    normalizeCustomerDisplayConfig,normalizeQueueDisplayConfig,selectQueueDisplays,
    selectCustomerDisplay:(all,cashier,config)=>all.find((display)=>String(display.id)===config.targetDisplayId),
    customerDisplayConfig:normalizeCustomerDisplayConfig({mode:'off'}),
    queueDisplayConfig:normalizeQueueDisplayConfig({mode:'selected',targetDisplayIds:['20','30','40'],audioDisplayId:'30'}),
    screen:{getAllDisplays:()=>screens},cashierDisplay:()=>screens[0],
    writeManagedDisplayConfigs:async(...args)=>writes.push(args),customerDisplayWindowKind:null,
    closeQueuePreviewWindow:()=>{},reconcileCustomerDisplay:()=>{},reconcileQueueDisplay:()=>{},
    currentManagedDisplayState:()=>({})});
  vm.runInContext(`${body('registerIpc')};registerIpc();`,context);
  const result=await handlers.get('bms-pos:set-external-display-role')({},
    {role:'customer',mode:'selected',targetDisplayId:'30'});
  assert.equal(result.ok,true);assert.equal(writes.length,1);
  assert.deepEqual(context.queueDisplayConfig.targetDisplayIds,['20','40']);
  assert.equal(context.queueDisplayConfig.audioDisplayId,null);
  assert.equal(context.customerDisplayConfig.targetDisplayId,'30');
});

test('kitchen journal serializes late writes and continues after a disk error',async()=>{
  const gate=deferred(),started=deferred(),writes=[];
  let renames=0;
  const context=vm.createContext({posText,kitchenJournalWrite:Promise.resolve(),kitchenPrintJournal:{},
    kitchenPrintJournalPath:()=>'/fixture/journal',
    writeFile:async(_path,data)=>{writes.push(JSON.parse(data));if(writes.length===1){started.resolve();await gate.promise;}},
    rename:async()=>{if(++renames===1)throw Error('rename failed');}});
  vm.runInContext(body('saveKitchenJournalEntry'),context);
  const first=context.saveKitchenJournalEntry('one',{status:'PRINTING',at:'1'});
  const failed=assert.rejects(first,/rename failed/);
  await started.promise;
  const second=context.saveKitchenJournalEntry('two',{status:'PRINTING',at:'2'});
  assert.equal(writes.length,1);
  gate.resolve();await failed;await second;
  assert.equal(writes.length,2);
  assert.equal(writes[1].one.status,'PRINTING');
  assert.equal(writes[1].two.status,'PRINTING');
});

test('the device token bridge answers only a top-level paired POS page (recheck 2026-12-07, K6)', async () => {
  const frame = {url:'https://shop.example/pos'};
  const sender = {mainFrame:frame};
  const handlers = new Map();
  const context=vm.createContext({posText,URL,mainWindow:{webContents:sender,isDestroyed:()=>false},
    activePairing:{serverUrl:'https://shop.example',token:'pos_secret'},
    ipcMain:{handle:(name,fn)=>handlers.set(name,fn),on:()=>{}}});
  vm.runInContext(`${body('isPosPath')};${body('isPairedPosFrame')};${body('isPairedCashierFrame')};${body('registerIpc')};registerIpc();`,context);
  const read=handlers.get('bms-pos:get-device-token');
  assert.equal(await read({sender,senderFrame:frame}),'pos_secret');
  assert.equal(await read({sender,senderFrame:{url:'https://shop.example/pos'}}),null,'an embedded same-origin frame gets nothing');
  assert.equal(await read({sender,senderFrame:{url:'https://other.example/pos'}}),null);
});

test('links out of the POS open in the browser only over https or local http (recheck 2026-12-07, K6)', () => {
  const opened=[];
  const context=vm.createContext({URL,shell:{openExternal:async(url)=>{opened.push(url);}}});
  vm.runInContext(`${body('isExternalBrowserTarget')};${body('openExternalHttp')};`,context);
  for (const url of ['https://docs.example/a','http://localhost:3000/admin','http://127.0.0.1/x']) context.openExternalHttp(url);
  for (const url of ['http://shop.example/pos','http://192.168.1.20/admin','file:///C:/x','javascript:alert(1)','smb://host/share']) context.openExternalHttp(url);
  assert.deepEqual(opened,['https://docs.example/a','http://localhost:3000/admin','http://127.0.0.1/x']);
});

test('a one-time code pairs with the shop-CA pin it was redeemed under, and a refused code changes nothing',async()=>{
  const handlers=new Map(),pins=[],written=[];
  const PIN=`sha256/${'A'.repeat(43)}=`;
  let redeem;
  const context=vm.createContext({posText,ipcMain:{handle:(name,fn)=>handlers.set(name,fn),on:()=>{}},
    pairingInProgress:false,pairingRevision:0,pairingRestoreRequest:0,activePairing:null,
    isSetupFrame:()=>true,currentSecureStorageStatus:()=>({ok:true}),
    parsePairingCodeInput:()=>({ok:true,kind:'code',serverUrl:'https://192.168.1.10',code:'pcd_x',caPin:PIN}),
    parsePairingInput:()=>assert.fail('a code is not parsed as a token'),
    redeemPairingCodeWithTrust:async()=>redeem(),applyPairingPin:(pairing)=>{pins.push(pairing?.caPin??null);return false;},
    verifyPairing:async(pairing,fetcher)=>({ok:pairing.token==='pos_new'&&fetcher==='attempt-session'}),
    writePairing:async(pairing)=>{written.push(pairing);},
    flushConnectionDiagnostics:async()=>{},installApplicationMenu:()=>{},startPosNavigation:()=>{}});
  vm.runInContext(`${body('registerIpc')};registerIpc();`,context);
  const pair=handlers.get('bms-pos:pair');

  redeem=()=>({ok:false,confirmCaPin:PIN,fingerprint:'AAAA AAAA AAAA',error:'compare'});
  const plain=(value)=>JSON.parse(JSON.stringify(value));
  assert.deepEqual(plain(await pair({},{})),{ok:false,confirmCaPin:PIN,fingerprint:'AAAA AAAA AAAA',error:'compare'});
  assert.deepEqual(written,[]);
  assert.deepEqual(pins,[],'a refused attempt never touches the paired sessions\' pins');

  redeem=()=>({ok:true,token:'pos_new',fetch:'attempt-session'});
  assert.equal((await pair({},{})).ok,true,'the token is verified through the session that redeemed it');
  assert.deepEqual(plain(written),[{serverUrl:'https://192.168.1.10',token:'pos_new',caPin:PIN}]);
  assert.deepEqual(plain(context.activePairing),{serverUrl:'https://192.168.1.10',token:'pos_new',caPin:PIN,posEntryPath:null});
  assert.deepEqual(pins,[PIN],'only the committed pairing pins the paired sessions');
});


test('paired sessions relaunch only when this run already verified the host under another pin',async()=>{
  const { createCertificatePinning } = await import('../src/cert-pin.mjs');
  const A=`sha256/${'A'.repeat(43)}=`, B=`sha256/${'B'.repeat(43)}=`;
  const context=vm.createContext({URL,certificatePinning:createCertificatePinning(),persistentPinHistory:new Map()});
  vm.runInContext(body('applyPairingPin'),context);
  const apply=(serverUrl,caPin)=>context.applyPairingPin({serverUrl,caPin});
  assert.equal(apply('https://192.168.1.10',A),false,'first pin of this run');
  assert.equal(context.certificatePinning.get('192.168.1.10'),A);
  assert.equal(context.applyPairingPin(null),false,'unpairing clears pins without a relaunch');
  assert.equal(context.certificatePinning.get('192.168.1.10'),null);
  assert.equal(apply('https://192.168.1.10',A),false,'same host, same pin');
  assert.equal(apply('https://192.168.1.10',B),true,'same host, new shop CA');
  assert.equal(apply('https://192.168.1.10',null),true,'same host, now without a pin');
  assert.equal(apply('https://shop.example.com',null),false,'another host');
});

test('a redeemed token survives an unanswered check, while a refused one and an unverified pasted token are not saved',async()=>{
  for (const [codeUsed,verified,saved] of [[true,{ok:false,rejected:false,error:'timeout'},1],[true,{ok:false,rejected:true,error:'401'},0],[false,{ok:false,rejected:false,error:'timeout'},0]]) {
    const handlers=new Map(),written=[];let navigations=0;
    const context=vm.createContext({posText,ipcMain:{handle:(name,fn)=>handlers.set(name,fn),on:()=>{}},
      pairingInProgress:false,pairingRevision:0,pairingRestoreRequest:0,activePairing:null,
      isSetupFrame:()=>true,currentSecureStorageStatus:()=>({ok:true}),
      parsePairingCodeInput:()=>codeUsed?{ok:true,kind:'code',serverUrl:'https://shop.example',code:'pcd_x'}:null,
      parsePairingInput:()=>({ok:true,serverUrl:'https://shop.example',token:'pos_new'}),
      redeemPairingCodeWithTrust:async()=>({ok:true,token:'pos_new',fetch:null}),applyPairingPin:()=>false,
      verifyPairing:async()=>verified,writePairing:async(pairing)=>{written.push(pairing.token);},
      flushConnectionDiagnostics:async()=>{},installApplicationMenu:()=>{},startPosNavigation:()=>{navigations++;}});
    vm.runInContext(`${body('registerIpc')};registerIpc();`,context);
    const result=await handlers.get('bms-pos:pair')({},{});
    assert.equal(result.ok,saved===1,JSON.stringify(verified));
    assert.equal(written.length,saved);assert.equal(navigations,saved);
    if(!saved) assert.equal(result.error,verified.error);
  }
});
