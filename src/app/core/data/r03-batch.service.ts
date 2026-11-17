import {computed,effect,inject,Injectable,signal} from '@angular/core';
import {UserSessionService} from '../auth/user-session.service';
import {R03Command,R03OperationsService} from './r03-operations.service';

export type R03BatchState='CONFIRMED'|'REJECTED'|'NOT_ATTEMPTED'|'UNKNOWN'|'IN_PROGRESS';
export interface R03BatchItem {
  id:string;label:string;command:R03Command;state:R03BatchState;detail:string;
  csvBatchId?:string;
  display?:{cycle:string;program:string;group:string;subject:string;teacher:string;moodleId:string;category:string;template:string};
}

@Injectable({providedIn:'root'})
export class R03BatchService {
  private readonly operations=inject(R03OperationsService);
  private readonly session=inject(UserSessionService);
  readonly items=signal<R03BatchItem[]>([]);
  readonly busy=signal(false);
  private owner='';
  readonly canContinue=computed(()=>!this.busy() && !this.operations.unknown() && this.items().some(x=>x.state==='NOT_ATTEMPTED') && !this.items().some(x=>x.state==='UNKNOWN'));

  constructor(){effect(()=>{
    const uid=this.session.session()?.authUid||'';
    if(uid!==this.owner){
      this.owner=uid;this.items.set([]);
      if(uid)try{const saved=JSON.parse(sessionStorage.getItem('spai-r03-batch-'+uid)||'null');
        if(saved?.uid===uid && Array.isArray(saved.items))this.items.set(saved.items.map((x:R03BatchItem)=>({...x,state:x.state==='IN_PROGRESS'?'UNKNOWN':x.state})));
      }catch{/* A corrupt journal never authorizes another mutation. */}
    }
    const result=this.operations.lastResult();
    if(result && result.state!=='UNKNOWN' && this.items().some(x=>x.command.operationId===result.operationId && x.state==='UNKNOWN')){
      this.items.update(items=>items.map(x=>x.command.operationId===result.operationId?{...x,state:result.state==='CONFIRMED'?'CONFIRMED':'REJECTED',detail:result.state==='CONFIRMED'?'Confirmación recuperada. No se repetirá.':'Intento retirado en servidor; no se aplicó.'}:x));
      this.persist();
    }
  });}
  private persist():void{
    if(this.owner)try{sessionStorage.setItem('spai-r03-batch-'+this.owner,JSON.stringify({uid:this.owner,items:this.items()}));}catch{}
  }
  private change(operationId:string,state:R03BatchState,detail:string):void{
    this.items.update(items=>items.map(x=>x.command.operationId===operationId?{...x,state,detail}:x));this.persist();
  }
  async start(items:R03BatchItem[]):Promise<R03BatchItem[]>{
    if(this.busy()||this.items().some(x=>['UNKNOWN','NOT_ATTEMPTED','IN_PROGRESS'].includes(x.state)))throw Error('Primero aclara o continúa el lote anterior. Sus confirmaciones se conservan.');
    this.items.set(JSON.parse(JSON.stringify(items)));this.persist();await this.continue();return this.items();
  }
  async continue():Promise<void>{
    if(this.busy()||this.operations.unknown()||this.items().some(x=>x.state==='UNKNOWN'))return;
    const uid=this.session.session()?.authUid;if(!uid)return;
    this.busy.set(true);
    try{for(const item of this.items()){
      if(item.state!=='NOT_ATTEMPTED')continue;
      if(this.operations.unknown()||this.session.session()?.authUid!==uid)break;
      this.change(item.command.operationId,'IN_PROGRESS','Esperando confirmación.');
      try{
        await this.operations.execute(item.command);
        if(this.session.session()?.authUid===uid)this.change(item.command.operationId,'CONFIRMED','Confirmada por servidor.');
      }catch(error){
        if(this.session.session()?.authUid!==uid)break;
        const unknown=this.operations.unknown()?.command.operationId===item.command.operationId;
        this.change(item.command.operationId,unknown?'UNKNOWN':'REJECTED',unknown?'Resultado desconocido; consulta o recupera este mismo intento.':String((error as Error)?.message||error));
        if(unknown)break;
      }
    }}finally{this.busy.set(false);}
  }
  label(state:R03BatchState):string{return {CONFIRMED:'Confirmada',REJECTED:'Rechazada / retirada',NOT_ATTEMPTED:'No intentada',UNKNOWN:'Resultado desconocido',IN_PROGRESS:'En curso'}[state];}
}
