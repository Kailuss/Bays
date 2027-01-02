const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),esbuild=require('esbuild');
const root=path.resolve(__dirname,'..');
function host(){
 let stored={'1':{label:'Files',locked:true},'2':{label:'Editors',color:'blue'},'3':{label:'Agent',color:'red'}};
 const groups=[1,2,3].map(viewColumn=>({viewColumn,tabs:[]})),events=[];
 const context={subscriptions:[],workspaceState:{get(){return structuredClone(stored);},async update(k,v){stored=structuredClone(v);}}};
 const vscode={window:{tabGroups:{all:groups,onDidChangeTabGroups(fn){events.push(fn);return{dispose(){}};}}}};
 const code=esbuild.buildSync({entryPoints:[path.join(root,'src/services/ui/GroupCustomizationService.ts')],bundle:true,platform:'node',format:'cjs',external:['vscode'],write:false}).outputFiles[0].text;
 const module={exports:{}};vm.runInNewContext(code,{module,exports:module.exports,require(id){assert.equal(id,'vscode');return vscode;},console});
 const service=new module.exports.GroupCustomizationService(context);
 return {service,groups,get stored(){return stored;},async event(closed=[]){groups.sort((a,b)=>a.viewColumn-b.viewColumn);for(const fn of events)fn({opened:[],closed,changed:groups});await new Promise(r=>setImmediate(r));}};
}
test('native group names, colors and lock preferences follow exact group identities across reordering',async()=>{
 const h=host(),[files,editors,agent]=h.groups;
 files.viewColumn=2;editors.viewColumn=1;await h.event();
 assert.equal(h.service.get(1).label,'Editors','name must move with the native group, not stay in its old column');
 assert.equal(h.service.get(2).label,'Files');assert.equal(h.service.get(2).locked,true);assert.equal(h.service.get(1).locked,undefined);
 assert.equal(h.service.get(3).label,'Agent');assert.equal(agent.viewColumn,3);
});
test('closing a group prunes only its identity and renumbering preserves surviving customizations',async()=>{
 const h=host(),[files,editors,agent]=h.groups;
 h.groups.splice(0,1);editors.viewColumn=1;agent.viewColumn=2;await h.event([files]);
 assert.equal(h.service.get(1).label,'Editors');assert.equal(h.service.get(2).label,'Agent');assert.equal(h.service.get(1).locked,undefined);assert.equal(h.service.get(3),undefined);
 assert.deepEqual(Object.keys(h.stored),['1','2']);
});
