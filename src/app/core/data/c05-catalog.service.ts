import { inject, Injectable } from '@angular/core';
import { httpsCallable } from 'firebase/functions';
import { environment } from '../../../environments/environment';
import { FIREBASE_FUNCTIONS } from '../firebase/firebase.tokens';
import { randomId } from '../utils/random-id';

// Release builds must never fall back to the legacy client deletion path.
// Availability is not authorization: the server still validates actor and policy.
export const c05Candidate = () => (environment as {protectedOperations?:boolean}).protectedOperations === true ||
  environment.mode === 'local' && window.location.hostname === '127.0.0.1' && (['4221','4222'].includes(window.location.port) || (window.location.port==='4225' && (environment as {consolidatedLocal?:boolean}).consolidatedLocal===true));
type Target = {id:string;updatedAt:string};
@Injectable({providedIn:'root'})
export class C05CatalogService {
  private readonly csvCallable = httpsCallable<Record<string,unknown>,{state:string;id:string;operation:string;updatedAt:string;receiptId:string}>(
    inject(FIREBASE_FUNCTIONS),'c05CatalogOperation',{timeout:25000});
  async importTeacherCsv(input:Record<string,unknown>) {
    if (!c05Candidate()) throw Error('La importación protegida no está disponible.');
    const result=(await this.csvCallable({action:'teacher.importCsv',...input})).data;
    if(result.state!=='CONFIRMED'||result.id!==input['id']||!result.receiptId)throw Error('No se recibió una confirmación de la fila. Reintenta con esta misma vista previa.');
    return result;
  }
  private readonly callable = httpsCallable<Record<string,unknown>,{state:string;releasedMoodleUser:boolean;releasedMoodleNumber?:number}>(
    inject(FIREBASE_FUNCTIONS),'c05CatalogOperation',{timeout:25000});
  async execute(action:string,kind:string,items:Target[],extra:Record<string,unknown>={}) {
    if (!c05Candidate() || items.some(r=>!r?.id || !r.updatedAt)) throw Error('Actualiza la lista antes de confirmar.');
    const result=(await this.callable({action,kind,operationId:randomId(),items:items.map(({id,updatedAt})=>({id,updatedAt})),...extra})).data;
    if (result.state!=='CONFIRMED') throw Error('No se recibió una confirmación de servidor.');
    return result;
  }
}
