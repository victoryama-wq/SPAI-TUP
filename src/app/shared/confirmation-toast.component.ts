import {Component,effect,input,signal} from '@angular/core';

@Component({
  selector:'spai-confirmation-toast',
  template:`@if(visible()){<aside class="confirmation-toast" role="status"><span>{{message()}}</span><button type="button" aria-label="Cerrar aviso" (click)="visible.set(false)">×</button></aside>}`,
  styles:[`
    .confirmation-toast{position:fixed;right:1rem;bottom:1rem;z-index:1100;display:flex;align-items:flex-start;gap:1rem;box-sizing:border-box;width:max-content;max-width:min(520px,calc(100vw - 2rem));padding:1rem;border:1px solid #a7e7c6;border-radius:12px;background:#effcf5;color:#145d46;box-shadow:0 8px 24px #0f234326;overflow-wrap:anywhere}
    button{flex-shrink:0;border:0;background:transparent;color:inherit;font-size:1.5rem;line-height:1;cursor:pointer}
  `]
})
export class ConfirmationToastComponent{
  readonly message=input('');readonly eventKey=input(0);readonly visible=signal(false);
  constructor(){effect(onCleanup=>{
    const message=this.message();this.eventKey();this.visible.set(Boolean(message));
    if(!message)return;
    const timer=setTimeout(()=>this.visible.set(false),20_000);
    onCleanup(()=>clearTimeout(timer));
  });}
}
