import { CommonModule } from '@angular/common';
import { Component, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { httpsCallable } from 'firebase/functions';
import { UserSessionService } from '../../../core/auth/user-session.service';
import { auditPresentation } from '../../../core/data/audit-display';
import { FIREBASE_FUNCTIONS } from '../../../core/firebase/firebase.tokens';

type Cursor={id:string;createdAt:string;module:string|null;action:string|null;cycle:string|null;from:string|null;to:string|null};
type AuditRow=Record<string,unknown>&{id:string};
type Page={rows:AuditRow[];related:AuditRow[];total:number;next:Cursor|null};
type Filters={module?:string;action?:string;cycle?:string;from?:string;to?:string};

@Component({selector:'app-audit-paged-page',standalone:true,imports:[CommonModule,FormsModule],
  templateUrl:'./audit-paged-page.component.html',styleUrl:'./audit-log-page.component.css'})
export class AuditPagedPageComponent {
  private readonly functions=inject(FIREBASE_FUNCTIONS);
  private readonly session=inject(UserSessionService);
  private owner:object|null=null;
  private generation=0;
  private filters:Filters={};
  private cursors:(Cursor|null)[]=[null];
  readonly rows=signal<AuditRow[]>([]);
  readonly total=signal<number|null>(null);
  readonly next=signal<Cursor|null>(null);
  readonly page=signal(1);
  readonly loading=signal(false);
  readonly error=signal('');
  module='';action='';cycle='';from='';to='';
  constructor(){effect(()=>{const current=this.session.session();if(current===this.owner)return;
    this.owner=current;++this.generation;this.rows.set([]);this.total.set(null);this.next.set(null);this.cursors=[null];this.page.set(1);
    if(current)void this.load(null);});}
  apply():void{
    const from=this.from?new Date(`${this.from}T00:00:00`).toISOString():undefined;
    const to=this.to?new Date(`${this.to}T23:59:59.999`).toISOString():undefined;
    if(from&&to&&from>to){this.error.set('La fecha inicial debe ser anterior a la final.');return;}
    this.filters={...(this.module.trim()?{module:this.module.trim()}:{}),...(this.action.trim()?{action:this.action.trim()}:{}),
      ...(this.cycle.trim()?{cycle:this.cycle.trim()}:{}),...(from?{from}:{}),...(to?{to}:{})};
    this.cursors=[null];this.page.set(1);void this.load(null);
  }
  previous():void{if(this.loading()||this.cursors.length<=1)return;this.cursors.pop();this.page.set(this.cursors.length);void this.load(this.cursors.at(-1)||null);}
  following():void{const cursor=this.next();if(this.loading()||!cursor)return;this.cursors.push(cursor);this.page.set(this.cursors.length);void this.load(cursor);}
  retry():void{void this.load(this.cursors.at(-1)||null);}
  private async load(cursor:Cursor|null):Promise<void>{
    const owner=this.session.session(),generation=++this.generation;if(!owner)return;
    this.loading.set(true);this.error.set('');this.rows.set([]);this.total.set(null);this.next.set(null);
    try{
      const response=(await httpsCallable<Record<string,unknown>,Page>(this.functions,'r05AuditPage',{timeout:120000})
        ({...this.filters,size:10,...(cursor?{cursor}:{})})).data;
      if(generation!==this.generation||owner!==this.session.session())return;
      const context=[...new Map([...response.rows,...response.related].map(row=>[row.id,row])).values()];
      this.rows.set(response.rows.map(row=>auditPresentation(row,context) as AuditRow));this.total.set(response.total);this.next.set(response.next);
    }catch{
      if(generation===this.generation&&owner===this.session.session())this.error.set('No se pudo completar la consulta autorizada. Reintenta; no se muestra una página parcial.');
    }finally{if(generation===this.generation)this.loading.set(false);}
  }
}
