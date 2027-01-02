// Normal disposable workbench: real confirmations and serializer/reload ownership.
// Run serially: rendered-control fixtures reserve loopback port 9537.
const {spawn,execFileSync}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),net=require('node:net');
const assert=require('node:assert/strict');
const suite=process.env.BAYS_TEST_FILE||'upstream-sidebar.cjs';
assert.match(suite,/^[a-z0-9-]+\.cjs$/);
const code=process.env.BAYS_CODE_PATH;
assert.ok(code && path.isAbsolute(code) && fs.existsSync(code),'Set BAYS_CODE_PATH to an existing VS Code executable');
// Consent applies only to the new disposable instance, never the user's window.
const allowTestFocus=process.env.BAYS_ALLOW_TEST_FOCUS==='1';
// Without explicit consent, a background launch must start with Code foreground.
if(process.platform==='darwin'){
 const expected=execFileSync('/usr/libexec/PlistBuddy',['-c','Print :CFBundleIdentifier',path.resolve(code,'../../..','Contents/Info.plist')],{encoding:'utf8'}).trim();
 const actual=execFileSync('/usr/bin/osascript',['-l','JavaScript','-e','ObjC.import("AppKit"); $.NSWorkspace.sharedWorkspace.frontmostApplication.bundleIdentifier.js'],{encoding:'utf8'}).trim();
 assert.ok(expected && (actual===expected || allowTestFocus),'Native UI launch refused: target Code must already be the foreground application unless test-window focus was explicitly approved');
}
const root=fs.mkdtempSync(path.join(process.env.BAYS_TEST_TMPDIR||os.tmpdir(),'bays-native-normal-'));
const extensionRoot=path.resolve(process.env.BAYS_EXTENSION_PATH||path.join(__dirname,'..'));
const manifest=JSON.parse(fs.readFileSync(path.join(extensionRoot,'package.json'),'utf8'));
const runner=path.join(root,'extensions',`${manifest.publisher}.${manifest.name}`),result=path.join(root,'result.json');
fs.mkdirSync(runner,{recursive:true});fs.mkdirSync(path.join(root,'workspace'));
manifest.main='native-runner.js';manifest.activationEvents=['*'];
fs.writeFileSync(path.join(runner,'package.json'),JSON.stringify(manifest));
fs.cpSync(path.join(extensionRoot,'dist'),path.join(runner,'dist'),{recursive:true});
for(const name of ['media','l10n','icon.png','package.nls.json'])if(fs.existsSync(path.join(extensionRoot,name)))fs.cpSync(path.join(extensionRoot,name),path.join(runner,name),{recursive:true});
// Test-only environment supplied here, since LaunchServices may not inherit it.
fs.writeFileSync(path.join(runner,'native-runner.js'),`process.env.BAYS_LOCAL_TEST='1';process.env.BAYS_NATIVE_RUNNER_ROOT=${JSON.stringify(root)};const fs=require('node:fs');exports.activate=async context=>{const api=await require(${JSON.stringify(path.join(runner,'dist/extension.js'))}).activate(context);setTimeout(async()=>{try{await require(${JSON.stringify(path.join(__dirname,suite))}).run(require('vscode'));fs.writeFileSync(${JSON.stringify(result)},JSON.stringify({passed:true}));}catch(e){fs.writeFileSync(${JSON.stringify(result)},JSON.stringify({passed:false,error:e.stack||String(e)}));}},1000);return api;};`);
const profile=path.join(root,'profile');
if(process.env.BAYS_ORIGINAL_MANIFEST!=='1'){
 fs.mkdirSync(path.join(profile,'User'),{recursive:true});
 fs.writeFileSync(path.join(profile,'User','settings.json'),JSON.stringify({'bays.nativeGroupProtection':true}));
}
const args=[path.join(root,'workspace'),'--user-data-dir='+profile,'--extensions-dir='+path.join(root,'extensions'),'--remote-debugging-port=9537','--remote-debugging-address=127.0.0.1','--disable-workspace-trust','--skip-welcome','--skip-release-notes','--new-window'];
let child,pid;
if(process.env.BAYS_ORIGINAL_MANIFEST==='1'){
 // Separate companion drives the test; the production manifest and main stay intact.
 fs.copyFileSync(path.join(extensionRoot,'package.json'),path.join(runner,'package.json'));
 const companion=path.join(root,'extensions','bays-test-driver');fs.mkdirSync(companion);
 fs.writeFileSync(path.join(companion,'package.json'),JSON.stringify({name:'bays-test-driver',publisher:'test',version:'1.0.0',engines:{vscode:'^1.85.0'},main:'index.js',activationEvents:['*']}));
 fs.copyFileSync(path.join(runner,'native-runner.js'),path.join(companion,'index.js'));
 fs.writeFileSync(path.join(companion,'index.js'),`process.env.BAYS_NATIVE_RUNNER_ROOT=${JSON.stringify(root)};const fs=require('node:fs');exports.activate=()=>{setTimeout(async()=>{try{await require(${JSON.stringify(path.join(__dirname,suite))}).run();fs.writeFileSync(${JSON.stringify(result)},JSON.stringify({passed:true}));}catch(e){fs.writeFileSync(${JSON.stringify(result)},JSON.stringify({passed:false,error:e.stack||String(e)}));}},1000);};`);
}
const fd=fs.openSync(path.join(root,'host.log'),'w');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 try{
  await new Promise((resolve,reject)=>{const server=net.createServer();server.once('error',reject);server.listen(9537,'127.0.0.1',()=>server.close(resolve));});
  // Only explicit consent removes background dispatch for this fresh instance.
  if(process.platform==='darwin')child=spawn('/usr/bin/open',[...(allowTestFocus?[]:['-g']),'-n','-a',path.resolve(code,'../../..'),'--args',...args],{stdio:['ignore',fd,fd]});
  else{child=spawn(code,args,{stdio:['ignore',fd,fd],env:{...process.env,BAYS_LOCAL_TEST:'1',BAYS_NATIVE_RUNNER_ROOT:root}});pid=child.pid;}
  const start=Date.now();
  while(!fs.existsSync(result)){
   if(process.platform==='darwin' && !pid){
    const rows=execFileSync('/bin/ps',['-axo','pid=,command='],{encoding:'utf8'}).split('\n');
    const owned=rows.filter(row=>row.includes('--user-data-dir='+profile) && row.trim().replace(/^\d+\s+/,'').startsWith(code+' '));
    if(owned.length===1)pid=Number(owned[0].trim().split(/\s+/)[0]);
   }
   if(process.platform!=='darwin' && child.exitCode!==null)throw Error('Isolated host exited: '+child.exitCode);
   if(Date.now()-start>Number(process.env.BAYS_NATIVE_TIMEOUT_MS||180000))throw Error('Native suite timed out; evidence '+root);
   await wait(150);
  }
  const value=JSON.parse(fs.readFileSync(result,'utf8'));
  assert.ok(fs.readFileSync(path.join(runner,'dist/extension.js')).equals(fs.readFileSync(path.join(extensionRoot,'dist/extension.js'))),'fixture runtime must equal declared input');
  console.log(JSON.stringify({suite,root,runtimeInput:extensionRoot,runtimeBytesEqual:true,...value},null,2));
  assert.equal(value.passed,true,value.error);
 }finally{
  if(pid){
   try{process.kill(pid,'SIGTERM');}catch(error){if(error.code!=='ESRCH')throw error;}
   // Wait for this fixture's debugger to release the serial port before exit.
   for(let n=0;n<50;n++){
    const listening=await new Promise(resolve=>{const socket=net.connect(9537,'127.0.0.1');socket.once('connect',()=>{socket.destroy();resolve(true);});socket.once('error',()=>resolve(false));socket.setTimeout(200,()=>{socket.destroy();resolve(false);});});
    if(!listening)break;
    await wait(100);
   }
  }
  fs.closeSync(fd);
 }
})().catch(error=>{console.error(error.stack||error);process.exitCode=1;});
