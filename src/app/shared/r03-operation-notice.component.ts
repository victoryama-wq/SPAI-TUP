import {Component,inject,input,signal} from '@angular/core';
import {R03OperationsService} from '../core/data/r03-operations.service';

@Component({selector:'spai-r03-operation-notice',standalone:true,template:`
  @if(operations.notice()) { <aside role="status" class="feedback">
    <p>{{operations.notice()}}</p>
    @if(operations.unknown();as pending){<small>Operación: {{pending.command.operationId}}</small>
      <div class="recovery-actions">
        <button class="secondary-action" type="button" [disabled]="operations.querying() || operations.submitting()" (click)="operations.queryResult()">Consultar resultado</button>
        @if(pending.replayable){<button class="secondary-action" type="button" [disabled]="operations.querying() || operations.submitting()" (click)="operations.retryUnknown()">Reintentar mismo intento</button>}
        <button class="secondary-action" type="button" [disabled]="operations.querying() || operations.submitting()" (click)="confirmWithdrawal.set(pending.command.operationId)">Retirar intento pendiente</button>
      </div>
      @if(confirmWithdrawal()===pending.command.operationId){<section role="alertdialog" aria-label="Confirmar retirada de intento">
        <p>Si ya se confirmó, se conservará su resultado. Si aún no se aplicó, el servidor impedirá que una llegada tardía lo ejecute. Esta acción no deshace cambios confirmados.</p>
        <button type="button" class="secondary-action" [disabled]="operations.submitting()" (click)="confirmWithdrawal.set('')">Cancelar retirada</button>
        <button type="button" class="primary-action" [disabled]="operations.submitting()" (click)="operations.withdrawUnknown()">Confirmar retirada</button>
      </section>}}
  @if (operations.readRetry()) {
    @if(queryKey()===operations.readRetryKey() && refreshQuery()){
      <button type="button" [disabled]="operations.reading()" (click)="operations.retryRead(refreshQuery(),queryKey())">Reintentar consulta</button>
    } @else {<p>Regresa al apartado de la operación confirmada para actualizar su consulta.</p>}
  }</aside>}
 `,styles:[`.recovery-actions{display:flex;gap:10px;flex-wrap:wrap;margin:10px 0} [role=alertdialog]{padding:16px;border:1px solid #adc7ee;border-radius:10px;background:#f6f9ff} button{margin-right:8px}`]})
export class R03OperationNoticeComponent {
 readonly operations=inject(R03OperationsService);readonly confirmWithdrawal=signal('');
 readonly queryKey=input('');readonly refreshQuery=input<()=>Promise<void>>();
}
