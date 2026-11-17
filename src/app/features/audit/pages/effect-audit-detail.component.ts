import { DatePipe } from '@angular/common';
import { Component, DestroyRef, ElementRef, inject, input, signal, viewChild } from '@angular/core';
import { httpsCallable } from 'firebase/functions';
import { FIREBASE_FUNCTIONS } from '../../../core/firebase/firebase.tokens';

interface Detail {
  eventId:string;kind:string;operationId:string;label:string|null;destination:string|null;actor:string|null;
  date:string|null;outcome:string;observation:string|null;reason:string|null;evidence:string|null;
}
@Component({
  selector:'spai-effect-audit-detail',
  imports:[DatePipe],
  styleUrl:'./effect-reconciliation.component.css',
  template:`
    <button type="button" class="secondary" aria-haspopup="dialog" (click)="open($event)">Ver detalle de conciliación</button>
    <dialog #dialog aria-label="Detalle de conciliación" (cancel)="close($event)">
      <header><div><span>BITÁCORA · REGISTRO VERIFICADO</span><h3>Detalle de conciliación</h3></div>
        <button type="button" class="secondary" aria-label="Cerrar detalle" (click)="close()">×</button></header>
      <div class="body">
        @if(loading()) { <p role="status">Consultando evidencia autorizada…</p> }
        @if(error()) { <p class="notice error" role="alert">{{error()}}</p> }
        @if(detail();as r){
          <dl>
            <div><dt>Operación</dt><dd>{{operation(r)}}<br>{{r.operationId}}</dd></div>
            <div><dt>Destinatario</dt><dd>{{r.destination || 'No registrado'}}</dd></div>
            <div><dt>Actor</dt><dd>{{r.actor || 'No registrado'}}</dd></div>
            <div><dt>Fecha</dt><dd>{{r.date ? (r.date | date:'dd/MM/yyyy · HH:mm') : 'No registrada'}}</dd></div>
            <div><dt>Desenlace</dt><dd>{{outcome(r)}}</dd></div>
            <div><dt>Motivo</dt><dd>{{r.reason || 'No registrado'}}</dd></div>
            <div><dt>Evidencia registrada</dt><dd>{{r.evidence || 'No registrada'}}</dd></div>
          </dl>
          <p class="notice">Este detalle no vuelve a ejecutar el envío ni la baja en Authentication.</p>
        }
      </div>
      <footer><button type="button" class="secondary" (click)="close()">Cerrar</button></footer>
    </dialog>
  `
})
export class EffectAuditDetailComponent {
  readonly eventId=input.required<string>();
  readonly detail=signal<Detail|null>(null);
  readonly loading=signal(false);
  readonly error=signal('');
  private readonly dialog=viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly fetchDetail=httpsCallable<{action:string;eventId:string},Detail>(inject(FIREBASE_FUNCTIONS),'c05ReconcileEffect',{timeout:15000});
  private sequence=0;
  private opener:HTMLElement|null=null;
  constructor(){inject(DestroyRef).onDestroy(()=>this.sequence++);}
  async open(event:Event){
    const dialog=this.dialog().nativeElement;
    if(dialog.open)return;
    const sequence=++this.sequence,id=this.eventId();
    this.opener=event.currentTarget as HTMLElement;this.detail.set(null);this.error.set('');this.loading.set(true);dialog.showModal();
    try{
      const result=(await this.fetchDetail({action:'auditDetail',eventId:id})).data;
      if(sequence===this.sequence&&id===this.eventId()&&result.eventId===id)this.detail.set(result);
    }catch(e){if(sequence===this.sequence)this.error.set((e as Error).message||'No se pudo consultar el detalle.');}
    finally{if(sequence===this.sequence)this.loading.set(false);}
  }
  close(event?:Event){
    event?.preventDefault();this.sequence++;this.detail.set(null);this.error.set('');this.loading.set(false);
    this.dialog().nativeElement.close();this.opener?.focus();this.opener=null;
  }
  operation(r:Detail){return r.label||(r.kind==='AUTH_DELETE'?'Baja en Authentication':r.kind==='R03_MAIL'?'Aviso académico':'Correo institucional');}
  outcome(r:Detail){
    const text=r.outcome==='CONFIRMED'?'Confirmado':r.outcome==='FAILED'?'No se completó':'No registrado';
    return r.observation==='DECLARACION_RESPONSABLE'?text+' por declaración':text;
  }
}
