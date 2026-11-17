// Local metadata coordination around the EXISTING SQLite marker executor.
// No real storage adapter. Academic content and archive bytes are read only.
import coordinatorModule from '../../../functions/r04/copy-coordination.js';
import {digest} from '../rat04-03-evaluator/evaluator.mjs';
import {copyFor,member,allCopies} from '../rat04-03-evaluator/fixtures.mjs';
const {createCopyCoordinator}=coordinatorModule;
const check=(v,code)=>{if(!v)throw Error(code);};
const physical=c=>`${c.namespace}|${c.locationId}|${c.storageGeneration}`;
const binding=(run,scenario,j)=>digest({schema:1,run,scenario,jobId:j.id,operationId:j.operationId,manifestHash:j.planHash});
export function persistentCoordination(db,options={}) {
  return ({lab,run,scenario})=>{
    const readExecutor=async id=>{
      const j=lab.store.read().jobs[id];if(!j)return null;
      check(digest(j.plan)===j.planHash,'COPY_MANIFEST_CHANGED');
      const verified=!!j.receipt&&Object.values(j.steps).every(s=>{const proof=lab.store.proof(s.attemptId),o=lab.store.object(s.key),c=j.plan.targets.find(c=>c.copyId===s.copyId);
        return s.state==='DESTRUIDA_VERIFICADA_SIMULADA'&&proof?.label==='SIMULADA'&&proof.outcome==='EFFECT_PROVEN'
          &&proof.jobId===id&&proof.stepId===s.stepId&&proof.manifestHash===j.planHash&&proof.key===s.key
          &&proof.generation===c.storageGeneration&&proof.digest===c.contentDigest&&o?.present===0&&o.digest===proof.digest
          &&j.authorizations.some(a=>a.id===proof.authorizationId);});
      return {binding:binding(run,scenario,j),manifestHash:j.planHash,
        targets:j.plan.targets.map(c=>({copyId:c.copyId,bindingHash:c.sourceBinding?.bindingHash})).sort((a,b)=>a.copyId.localeCompare(b.copyId)),
        verified,receiptHash:j.receipt?digest(j.receipt):null};
    };
    // Derived markers have to be explicitly supplied by trusted fixture setup.
    // Neither a request body nor a filesystem path can supply this evidence.
    const readDerived=async id=>lab.store.read().integration.derivedMarkers?.[id]??null;
    const coordinator=createCopyCoordinator(db,{...options,readExecutor,readDerived});
    const who=p=>({uid:p.uid});
    async function refresh(p){
      const census=await coordinator.inventory(who(p));
      const previous=lab.store.read();
      if(previous.integration.coordinationInventoryHash===census.inventoryHash)return census;
      check(!Object.values(previous.jobs).some(j=>!j.receipt),'COPY_CENSUS_CHANGED_WITH_ACTIVE_JOB');
      const subjects={},copies=[];
      // The engine uses integer generations for fictitious markers. The exact
      // original opaque generations AND complete binding are in every target,
      // hashed into its immutable manifest and revalidated against the source.
      for(const d of census.copies.filter(x=>!x.parentCopyId)){
        const cycle=d.kind==='CYCLE_PACKAGE',id=(cycle?'cycle:':'assignment:')+d.subjectId;
        subjects[id]={id,kind:cycle?'CYCLE':'ASSIGNMENT',generation:1,version:1,
          state:d.state==='RESTORED'?'RESTORED':cycle?'RETIRED':'REMOVED',scopes:d.programs,
          startAt:d.retainedFrom,startBasis:cycle?'retiredAt':'deletedAt',policyId:cycle?'cycle-60-v1':'assignment-90-v1',
          contentDigest:d.contentHash,relationshipsDigest:d.bindingHash,
          ...(cycle?{retirementComplete:true,operational:false,protectedLast:false}:{priorAcademicState:'EN_REVISION'})};
      }
      for(const d of census.copies){
        let parent=d;const seen=new Set();
        while(parent.parentCopyId){check(!seen.has(parent.copyId),'COPY_DERIVED_RELATION_UNKNOWN');seen.add(parent.copyId);
          parent=census.copies.find(c=>c.copyId===parent.parentCopyId);check(parent,'COPY_DERIVED_RELATION_UNKNOWN');}
        const primary=subjects[(parent.kind==='CYCLE_PACKAGE'?'cycle:':'assignment:')+d.subjectId];
        const members=[member(primary)];
        for(const m of d.members){const s=subjects['assignment:'+m.subjectId];check(s,'COPY_INDEPENDENT_SOURCE_REQUIRED');
          const independent=census.copies.find(c=>c.copyId===m.independentCopyId);
          check(independent?.generation===m.generation&&independent.contentHash===m.contentHash,'COPY_MEMBER_CHANGED');members.push(member(s));}
        copies.push(copyFor(primary,d.copyId,{kind:d.kind,members,contentDigest:d.contentHash,
          locationId:'marker-'+d.bindingHash,verification:{status:'VERIFIED_SIMULATED',observedDigest:d.contentHash,verifiedAt:d.retainedFrom,referenceId:'fixture:source-'+d.copyId},
          protectedEvidence:!!d.protectedEvidence,sourceBinding:d,
          ...(d.parentCopyId?{derivedFrom:d.parentCopyId}:{})}));
      }
      lab.store.transaction(s=>{
        check(!Object.values(s.jobs).some(j=>!j.receipt),'COPY_CENSUS_CHANGED_WITH_ACTIVE_JOB');
        const f=s.fixture;f.subjects={...f.subjects,...subjects};f.inventory={...f.inventory,revision:f.inventory.revision+1,
          expectedCount:copies.length,pages:[{cursor:'START',next:null,status:'OK',copies}]};
        s.integration.coordinationInventoryHash=census.inventoryHash;s.integration.clockBase=Date.now();s.integration.started=Date.now();f.now=new Date().toISOString();
        // Insert markers only; never reset a prior simulated effect or receipt.
        for(const c of copies)lab.store.db.prepare('INSERT OR IGNORE INTO objects VALUES(?,?,?,?,0)').run(physical(c),c.storageGeneration,c.contentDigest,1);
      });return census;
    }
    async function bind(p,id){
      const j=lab.store.read().jobs[id];check(j?.plan.targets.every(c=>c.sourceBinding),'COPY_LEGACY_JOB_UNBOUND');
      return coordinator.prepare(who(p),{jobId:id,manifestHash:j.planHash,copyIds:j.plan.copyIds,executorBinding:binding(run,scenario,j)});
    }
    async function before(p,id,phase){
      await bind(p,id);const j=lab.store.read().jobs[id];
      if(phase==='reserved'){
        // Reuse ORIGINAL authority, targets and reason. A new UI click is not a
        // new manifest and cannot quietly expand the original selection.
        await coordinator.reserve(who(p),{jobId:id,manifestHash:j.planHash,confirmed:true,reason:j.plan.reason,earlyMembers:[]});
      }else{
        // The SQLite intent/fence remains authoritative about redispatch. The
        // mirror stays uncertain across steps until ALL original proofs settle.
        await coordinator.validateStep(who(p),id,{verification:true});
        if(phase==='effect')await coordinator.uncertain(who(p),id);
      }
    }
    async function settle(p,id){await bind(p,id);return coordinator.settle(who(p),id);}
    async function status(p,id){
      const j=lab.store.read().jobs[id];
      if(!j?.plan.targets.every(c=>c.sourceBinding))return {state:'LEGACY_UNBOUND',readers:[],notice:'Trabajo anterior conservado; no vinculado al censo nuevo.'};
      try{return await coordinator.status(who(p),id);}catch(e){if(e.message==='COPY_JOB_MISSING')return{state:'BINDING_PENDING',readers:[]};throw e;}
    }
    return {refresh,bind,before,settle,status,coordinator,
      selectable:c=>!!c.sourceBinding&&c.kind!=='INDIVIDUAL'&&!c.protectedEvidence&&c.sourceBinding.state!=='RESTORED',
      async cancelReader(p,id,b){const s=await status(p,id);check(s.readers.some(r=>r.ticketId===b.ticketId),'COPY_READER_OUTSIDE_JOB');
        return coordinator.cancelReader(who(p),b);}};
  };
}
