import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createService,initializeControl} from '../rat04-03-integration/service.mjs';
import {profiles} from '../rat04-03-integration/access.mjs';

const run='fixture-census-'+randomUUID(),scenario='fixture-review';
initializeControl(run,scenario);
const env={auth:{async verifyIdToken(){return{uid:'AG'}},async getUser(){return{disabled:false}}},
  async get(){return{...profiles.AG,active:true,until:Date.now()+86400000,revision:1}}};
let blocked=false,refreshes=0;
const service=await createService(env,{run,scenario,coordinationFactory:()=>({
  async refresh(){refreshes++;if(blocked)throw Error('COPY_PACKAGE_MEMBERS_UNSUPPORTED')},
  selectable(){return true},async bind(){},async status(){return{state:'PREPARED',readers:[]}},
})});
try{
 const catalog=await service.call('fixture','GET','/catalog');
 const candidate=catalog.find(x=>x.selectable);assert(candidate,'NO_SELECTABLE_FIXTURE');
 const plan=await service.call('fixture','POST','/prepare',{operationId:'fixture:test-prepare',copyIds:[candidate.id]});
 blocked=true;
 await assert.rejects(()=>service.call('fixture','POST','/authorize',{operationId:'fixture:test-authorize',planId:plan.id,hash:plan.hash,reason:'Prueba de bloqueo',confirmed:true}),/COPY_PACKAGE_MEMBERS_UNSUPPORTED/);
 assert.equal(Object.keys(service.lab.store.read().jobs).length,0);
 blocked=false;
 const ok=await service.call('fixture','POST','/authorize',{operationId:'fixture:test-authorize',planId:plan.id,hash:plan.hash,reason:'Prueba de bloqueo',confirmed:true});
 assert(ok.id);assert.equal(Object.keys(service.lab.store.read().jobs).length,1);
 const retry=await service.call('fixture','POST','/authorize',{operationId:'fixture:test-authorize',planId:plan.id,hash:plan.hash,reason:'Prueba de bloqueo',confirmed:true});
 assert.equal(retry.id,ok.id);assert.equal(Object.keys(service.lab.store.read().jobs).length,1);
 console.log(JSON.stringify({status:'PASS',cases:['bloqueo-borrador','sin-efectos','autorizacion-valida','reintento-sin-duplicado'],refreshes}));
}finally{service.close()}
