const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),vm=require('node:vm'),esbuild=require('esbuild');
const built=esbuild.buildSync({entryPoints:[path.resolve(__dirname,'../src/services/core/bay/BayEventService.ts')],bundle:true,platform:'node',format:'cjs',external:['vscode'],write:false}).outputFiles[0].text;
function host(){
 const native=[1,2].map(viewColumn=>({viewColumn,tabs:[]}));
 const groups=native.map(g=>({id:g.viewColumn,viewColumn:g.viewColumn,nativeGroup:g,isActive:g.viewColumn===1}));
 let reconciles=0,notifications=0;
 const vscode={window:{tabGroups:{all:native,activeTabGroup:native[0]}}};
 const module={exports:{}};vm.runInNewContext(built,{module,exports:module.exports,require:id=>id==='vscode'?vscode:require(id)});
 const state={getGroups:()=>groups,notifyActiveChange(){notifications++;}};
 const service=new module.exports.BayEventService(state,{}, {},{}, {syncActiveState:()=>({hasChanges:false})},()=>{reconciles++;},async task=>task());
 return {native,groups,service,get reconciles(){return reconciles;},get notifications(){return notifications;}};
}
test('changed-only native group movement schedules a full identity/row reconciliation',()=>{
 const h=host();h.native[0].viewColumn=2;h.native[1].viewColumn=1;
 h.service.handleGroupChanges({opened:[],closed:[],changed:h.native});
 assert.equal(h.reconciles,1);assert.equal(h.notifications,0);
});
test('unchanged group identity keeps active-only events on the narrow update path',()=>{
 const h=host();h.service.handleGroupChanges({opened:[],closed:[],changed:[h.native[0]]});
 assert.equal(h.reconciles,0);
});
