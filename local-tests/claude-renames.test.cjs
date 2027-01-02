const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const vm=require('node:vm');
const esbuild=require('esbuild');
const built=esbuild.buildSync({entryPoints:[path.resolve(__dirname,'../src/services/integration/ClaudeConversationService.ts')],bundle:true,platform:'node',format:'cjs',external:['vscode'],write:false}).outputFiles[0].text;
function fixture(){
 class TabInputWebview{constructor(viewType){this.viewType=viewType;}}
 const viewType='mainThreadWebview-claudeVSCodePanel';
 const tab={label:'digest',input:new TabInputWebview(viewType)};
 const group={viewColumn:1,tabs:[tab]};tab.group=group;
 const vscode={TabInputWebview,window:{tabGroups:{all:[group]}},workspace:{workspaceFolders:[]}};
 const module={exports:{}};
 vm.runInNewContext(built,{module,exports:module.exports,require:id=>id==='vscode'?vscode:require(id),Buffer,TextDecoder});
 const service=new module.exports.ClaudeConversationService();
 const old='Earlier planning conversation with a long title';
 service.candidateTitles=async()=>[{title:old,working:true}];
 const bay={metadata:{id:'chat-fixture',bayType:'webview',viewType,label:old,tooltipText:old},state:{viewColumn:1,integrations:{claude:{working:true}}}};
 return{service,tab,bay,old};
}
test('a renamed native session replaces its previously enriched title even while the old transcript title remains',async()=>{
 const h=fixture();const result=await h.service.enrichLabels([h.bay]);
 assert.equal(h.bay.metadata.label,'digest');
 assert.equal(h.bay.metadata.tooltipText,'digest');
 assert.deepEqual([...result.labels],['chat-fixture']);
 assert.equal(h.bay.state.integrations.claude.working,false,'old-title activity must not be attributed to the renamed session');
});
test('an exact short rename is not expanded to another session sharing its prefix',async()=>{
 const h=fixture();
 h.service.candidateTitles=async()=>[{title:'digest from another session',working:true}];
 await h.service.enrichLabels([h.bay]);
 assert.equal(h.bay.metadata.label,'digest');
 assert.equal(h.bay.state.integrations.claude.working,false);
});
test('a genuinely truncated current title still expands without changing row identity',async()=>{
 const h=fixture(),full='Renamed long session title for the fixture';
 h.tab.label=full.slice(0,24)+'…';
 h.service.candidateTitles=async()=>[{title:h.old,working:false},{title:full,working:true}];
 await h.service.enrichLabels([h.bay]);
 assert.equal(h.bay.metadata.label,full);assert.equal(h.bay.metadata.id,'chat-fixture');
 assert.equal(h.bay.state.integrations.claude.working,true);
 const repeated=await h.service.enrichLabels([h.bay]);assert.equal(repeated.labels.length,0);
});
test('generic or ambiguous native titles do not borrow an old full title or activity',async()=>{
 for(const native of ['Claude Code','Shared prefix…']){
  const h=fixture();h.tab.label=native;
  h.service.candidateTitles=async()=>[{title:h.old,working:true},{title:'Shared prefix one',working:true},{title:'Shared prefix two',working:true}];
  await h.service.enrichLabels([h.bay]);
  assert.equal(h.bay.metadata.label,native);assert.equal(h.bay.state.integrations.claude.working,false);
 }
});
test('successive exact renames track the native tab while transcript titles lag',async()=>{
 const h=fixture();
 for(const name of ['digest','triage','renamed again']){
  h.tab.label=name;await h.service.enrichLabels([h.bay]);assert.equal(h.bay.metadata.label,name);
 }
});
test('a rename while candidate lookup is in flight uses the latest native label',async()=>{
 const h=fixture();let release;
 h.service.candidateTitles=()=>new Promise(resolve=>{release=resolve;});
 const pending=h.service.enrichLabels([h.bay]);h.tab.label='latest native name';
 release([{title:h.old,working:true}]);await pending;
 assert.equal(h.bay.metadata.label,'latest native name');
});
