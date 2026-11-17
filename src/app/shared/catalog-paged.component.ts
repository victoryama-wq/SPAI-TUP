import { CommonModule } from '@angular/common';
import { ChangeDetectorRef, Component, DestroyRef, effect, inject, Input, NgZone, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { httpsCallable } from 'firebase/functions';
import { FIREBASE_FUNCTIONS } from '../core/firebase/firebase.tokens';
import { UserSessionService } from '../core/auth/user-session.service';

type Cursor={id:string;value:string;filterHash:string};
type Row=Record<string,unknown>&{id:string};
type Page={rows:Row[];total:number;next:Cursor|null};
type Filters={program?:string;status?:string;prefix?:string};
@Component({selector:'spai-catalog-paged',standalone:true,imports:[CommonModule,FormsModule,RouterLink],
 templateUrl:'./catalog-paged.component.html',styleUrl:'./catalog-paged.component.css'})
export class CatalogPagedComponent {
 @Input({required:true}) kind:'nomenclaturas'|'categorias'|'plantillas'='nomenclaturas';
 private readonly functions=inject(FIREBASE_FUNCTIONS);
 private readonly route=inject(ActivatedRoute);
 private readonly session=inject(UserSessionService);
 private readonly zone=inject(NgZone);
 private readonly changeDetector=inject(ChangeDetectorRef);
 private readonly destroyRef=inject(DestroyRef);
 private owner:object|null=null;
 private generation=0;
 private filters:Filters={};
 private cursors:(Cursor|null)[]=[null];
 readonly rows=signal<Row[]>([]);
 readonly total=signal<number|null>(null);
 readonly next=signal<Cursor|null>(null);
 readonly page=signal(1);
 readonly loading=signal(false);
 readonly error=signal('');
 program='';status='';prefix='';
 constructor(){const routed=this.route.snapshot.data['catalogKind'];if(routed==='nomenclaturas'||routed==='categorias'||routed==='plantillas')this.kind=routed;
  this.destroyRef.onDestroy(()=>++this.generation);effect(()=>{const current=this.session.session();if(current===this.owner)return;
  this.owner=current;++this.generation;this.rows.set([]);this.total.set(null);this.next.set(null);this.cursors=[null];this.page.set(1);
  if(current)void this.load(null);});}
 apply():void{this.filters={...(this.program.trim()?{program:this.program.trim().toUpperCase()}:{}),
  ...(this.status?{status:this.status}:{}),...(this.prefix.trim()?{prefix:this.prefix.trim()}: {})};
  this.cursors=[null];this.page.set(1);void this.load(null);}
 previous():void{if(this.loading()||this.cursors.length<=1)return;this.cursors.pop();this.page.set(this.cursors.length);void this.load(this.cursors.at(-1)||null);}
 following():void{const cursor=this.next();if(this.loading()||!cursor)return;this.cursors.push(cursor);this.page.set(this.cursors.length);void this.load(cursor);}
 retry():void{void this.load(this.cursors.at(-1)||null);}
 private async load(cursor:Cursor|null):Promise<void>{
  const owner=this.session.session(),generation=++this.generation;if(!owner)return;
  this.loading.set(true);this.error.set('');this.rows.set([]);this.total.set(null);this.next.set(null);
  try{const response=(await httpsCallable<Record<string,unknown>,Page>(this.functions,'r05CatalogPage',{timeout:120000})
    ({kind:this.kind,...this.filters,size:10,...(cursor?{cursor}:{})})).data;
   if(generation!==this.generation||owner!==this.session.session())return;
   this.zone.run(()=>{this.rows.set(response.rows);this.total.set(response.total);this.next.set(response.next);this.changeDetector.detectChanges();});
  }catch{if(generation===this.generation&&owner===this.session.session())this.zone.run(()=>{this.error.set('No se pudo completar la consulta autorizada. Revisa los filtros y reintenta.');this.changeDetector.detectChanges();});}
  finally{if(generation===this.generation)this.zone.run(()=>{this.loading.set(false);this.changeDetector.detectChanges();});}
 }
}
