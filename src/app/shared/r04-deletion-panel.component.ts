import {Component,effect,inject,input,output,signal,untracked} from '@angular/core';
import {DatePipe} from '@angular/common';
import {FormsModule} from '@angular/forms';
import {R04DeletionService,DeletionRequest} from '../core/data/r04-deletion.service';
import {UserSessionService} from '../core/auth/user-session.service';
import {hasCapability} from '../features/users/data/module-permission.service';
import {environment} from '../../environments/environment';

@Component({
  selector:'spai-r04-deletion-panel',
  imports:[FormsModule,DatePipe],
  templateUrl:'./r04-deletion-panel.component.html',
  styleUrl:'./r04-deletion-panel.component.css',
  host:{'(document:keydown.escape)':'close()'},
})
export class R04DeletionPanelComponent {
  readonly showGeneralSwitch=input(false);
  readonly generalRequested=output<void>();
  readonly flow=inject(R04DeletionService);
  readonly session=inject(UserSessionService);
  readonly selected=signal<DeletionRequest|null>(null);
  readonly localError=signal('');
  readonly loading=signal(false);
  result='';reason='';confirmed=false;
  readonly simulated = environment.mode === 'local';

  visible(){const u=this.session.session()?.appUser;return u?.baseRole==='COORDINACION_ACADEMICA'||this.resolver();}
  resolver(){return hasCapability(this.session.session()?.appUser,'RESOLVE_ASSIGNMENT_DELETION');}
  constructor(){
    effect(()=>{
      const uid=this.session.session()?.authUid;
      this.selected.set(null);this.result='';this.reason='';this.confirmed=false;
      if(uid&&this.visible())untracked(()=>void this.refresh());
    });
  }
  async refresh(){
    if(this.loading())return;
    this.loading.set(true);
    try{await this.flow.refresh();}catch(e){this.flow.error.set(String((e as Error).message));}
    finally{this.loading.set(false);}
  }
  open(r:DeletionRequest){
    this.selected.set(r);this.result='';this.reason='';this.confirmed=false;this.localError.set('');
  }
  close(){if(!this.flow.busy())this.selected.set(null);}
  onlySpai(){return this.result==='BAJA_SPAI_CONSERVAR_HISTORICO';}
  label(v:string){
    return ({NO_EXISTE_MOODLE:'Verificado: no existe en Moodle',ELIMINACION_CONFIRMADA:'Eliminación en Moodle confirmada por el responsable',PENDIENTE_VERIFICACION_RETIRO:'Pendiente de verificación o retiro',BAJA_SPAI_CONSERVAR_HISTORICO:'Baja sólo en SPAI; conservar histórico y Moodle'} as Record<string,string>)[v]||v;
  }
  statusLabel(v:string){return ({PENDIENTE:'Pendiente',APROBADA:'Aprobada',RECHAZADA:'Rechazada'} as Record<string,string>)[v]||v;}
  async resolve(decision:string){
    const r=this.selected();if(!r)return;const uid=this.session.session()?.authUid;
    try{
      // Keep the displayed assignment revision: never silently rebase a confirmation.
      const ok=await this.flow.execute('r04.delete.resolve',{
        targetId:r.id,expectedRevision:r.revision,expectedAssignmentRevision:r.assignmentRevision,reason:this.reason,
        payload:{decision,...(decision==='REJECT'?{}:{result:this.result,confirmed:this.confirmed,simulated:this.simulated})},
      });
      if(ok&&uid===this.session.session()?.authUid)this.selected.set(null);
    }catch(e){this.localError.set(String((e as Error).message));}
  }
}
