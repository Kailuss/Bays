const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const vm=require('node:vm');const esbuild=require('esbuild');
const root=path.resolve(__dirname,'..'),key='bays.nativeStickyLeases.v1';
function host(saved=[],setup=()=>{}){
 let stored=structuredClone(saved),setting='keyboardAndMouse',onPin;
 const calls=[],events=[];
 class TabInputText{constructor(uri){this.uri={toString:()=>uri};}}
 class TabInputNotebook extends TabInputText{};class TabInputTextDiff{};class TabInputNotebookDiff{};class TabInputWebview{};
 const a={label:'a',isPinned:false,input:new TabInputText('file:///a')},b={label:'b',isPinned:true,input:new TabInputText('file:///b')};
 const group={viewColumn:1,tabs:[b,a],activeTab:a},other={viewColumn:2,tabs:[]};const groups=[group,other];let active=group;
 const context={subscriptions:[],workspaceState:{get(k){assert.equal(k,key);return structuredClone(stored);},async update(k,v){assert.equal(k,key);stored=structuredClone(v);}}};
 const subscribe=fn=>{events.push(fn);return{dispose(){events.splice(events.indexOf(fn),1);}};};
 const vscode={TabInputText,TabInputNotebook,TabInputTextDiff,TabInputNotebookDiff,TabInputWebview,workspace:{getConfiguration(){return{get(){return setting;}};}},window:{tabGroups:{all:groups,get activeTabGroup(){return active;},onDidChangeTabs:subscribe,onDidChangeTabGroups:subscribe}},commands:{async executeCommand(id,arg){calls.push(id);if(id==='workbench.action.openEditorAtIndex'){group.activeTab=group.tabs[arg];return;}assert.ok(['workbench.action.pinEditor','workbench.action.unpinEditor'].includes(id),'no close/reopen/process operations');group.activeTab.isPinned=id==='workbench.action.pinEditor';if(onPin)onPin();events.slice().forEach(fn=>fn());}}};
 const code=esbuild.buildSync({entryPoints:[path.join(root,'src/platform/nativeTabProtection.ts')],bundle:true,platform:'node',format:'cjs',external:['vscode'],write:false}).outputFiles[0].text;
 const module={exports:{}};vm.runInNewContext(code,{module,exports:module.exports,require(id){assert.equal(id,'vscode');return vscode;},setTimeout});
 setup({group,other,groups,a,b});
 const service=new module.exports.NativeTabProtection(context);
 return{service,group,groups,other,a,b,calls,context,get stored(){return stored;},set setting(v){setting=v;},set onPin(v){onPin=v;},set active(v){active=v;},async event(){events.slice().forEach(fn=>fn());await new Promise(r=>setImmediate(r));}};
}
test('sticky lease applies protection and restores exact original sticky flags without closing/reopening',async()=>{const h=host();await h.service.set(h.group,true);assert.ok(h.group.tabs.every(t=>t.isPinned));assert.equal(h.stored.length,1);await h.service.set(h.group,false);assert.equal(h.a.isPinned,false);assert.equal(h.b.isPinned,true);assert.equal(h.stored.length,0);});
test('reconstructed service restores original flags from durable recovery metadata',async()=>{const first=host();await first.service.set(first.group,true);const next=host(first.stored);next.a.isPinned=true;await next.service.set(next.group,false);assert.equal(next.a.isPinned,false);assert.equal(next.b.isPinned,true);});
test('unsupported close policy and ambiguous duplicate sticky states refuse before changing tabs',async()=>{const h=host();h.setting='keyboard';await assert.rejects(h.service.set(h.group,true),/keyboardAndMouse/);assert.equal(h.calls.length,0);const duplicate=host();duplicate.a.input=duplicate.b.input;await assert.rejects(duplicate.service.set(duplicate.group,true),/Duplicate/);assert.equal(duplicate.calls.length,0);});
test('native focus race stops further mutation and retains recoverable original states',async()=>{const h=host();h.onPin=()=>{h.active=h.other;};await h.service.set(h.group,true);assert.equal(h.stored[0].items.find(x=>x.key.endsWith('file:///a')).pinned,false);h.active=h.group;h.onPin=undefined;await h.service.set(h.group,false);assert.equal(h.a.isPinned,false);});
test('moving a protected native group updates its lease instead of leaving an old-column owner',async()=>{const h=host();await h.service.set(h.group,true);h.group.viewColumn=2;h.other.viewColumn=1;await h.event();assert.equal(h.stored.length,1,'a move must not leave duplicate recovery records');assert.equal(h.stored[0].column,2);await h.service.set(h.group,false);assert.equal(h.stored.length,0);});
test('closing a native group removes its recovery lease rather than reassigning it to a later group',async()=>{const h=host();await h.service.set(h.group,true);h.groups.splice(0,1);await h.event();assert.equal(h.stored.length,0);});
test('reload binds durable identities before native move and opt-out Unlock restores originals',async()=>{
 const first=host();await first.service.set(first.group,true);
 const h=host(first.stored);h.a.isPinned=true;
 h.group.viewColumn=2;h.other.viewColumn=1;await h.event();
 assert.equal(h.service.hasLease(h.group),true,'opt-out must still select native recovery');
 assert.equal(h.stored[0].column,2);
 await h.service.set(h.group,false);
 assert.equal(h.a.isPinned,false);assert.equal(h.b.isPinned,true);assert.equal(h.stored.length,0);
});
test('reload binds ownership before an earlier native group closes and columns renumber',async()=>{
 const setup=({group,other,groups})=>{group.viewColumn=2;other.viewColumn=1;groups.reverse();};
 const first=host([],setup);await first.service.set(first.group,true);
 const h=host(first.stored,setup);h.a.isPinned=true;
 h.groups.splice(h.groups.indexOf(h.other),1);h.group.viewColumn=1;await h.event();
 assert.equal(h.stored.length,1);assert.equal(h.stored[0].column,1);
 await h.service.set(h.group,false);
 assert.equal(h.a.isPinned,false);assert.equal(h.b.isPinned,true);assert.equal(h.stored.length,0);
});
test('restored ambiguous duplicate resources and opaque contexts retain metadata and refuse recovery',async()=>{
 const first=host();await first.service.set(first.group,true);
 for(const mode of ['duplicate-group','duplicate-tab','opaque']){
  let saved=structuredClone(first.stored);
  if(mode==='opaque')saved[0].items=[{key:'Object:terminal',pinned:false}];
  const h=host(saved,({group,other,a})=>{
   if(mode==='duplicate-group')other.tabs=[{...a}];
   if(mode==='duplicate-tab')group.tabs.push({...a});
   if(mode==='opaque')group.tabs=[{label:'terminal',input:{},isPinned:true}];
  });
  h.group.viewColumn=2;h.other.viewColumn=1;await h.event();
  assert.equal(h.service.hasLease(h.group),true);
  await assert.rejects(h.service.set(h.group,false),/not guessed/);
  assert.equal(h.calls.length,0);assert.deepEqual(h.stored,saved);
 }
});
test('replacement of a restored group never inherits its original sticky flags',async()=>{
 const first=host();await first.service.set(first.group,true);
 const h=host(first.stored),replacement={...h.group,tabs:h.group.tabs.map(t=>({...t,isPinned:true}))};
 h.groups[0]=replacement;h.active=replacement;await h.event();
 await assert.rejects(h.service.set(replacement,false),/not guessed/);
 assert.equal(h.calls.length,0);assert.equal(h.stored.length,1);
});
test('unmatched restored group refuses rather than unpinning unrelated resources',async()=>{const h=host([{column:1,items:[{key:'TabInputText:file:///unrelated',pinned:false}]}]);await assert.rejects(h.service.set(h.group,false),/no longer matches/);assert.equal(h.calls.length,0);});
