import { randomId } from '../utils/random-id';

// The browser stores only an opaque folio, never CSV rows or personal data.
// Reusing it lets the server either replay the same request or reject a changed
// request if an earlier response was lost. Do not send without this journal.
const journalKey=(kind:string,uid:string)=>`spai:r05:batch:${kind}:${uid}`;
export function pendingBatch(kind:string,uid:string):string|null {
  const value=localStorage.getItem(journalKey(kind,uid));
  if(value!==null&&!/^[a-zA-Z0-9_-]{1,128}$/.test(value))throw Error('El folio local del lote no se puede verificar.');
  return value;
}
export function prepareBatch(kind:string,uid:string):string {
  const current=pendingBatch(kind,uid);if(current)return current;
  const id=randomId(),key=journalKey(kind,uid);localStorage.setItem(key,id);
  if(localStorage.getItem(key)!==id)throw Error('No se pudo conservar el folio del lote.');
  return id;
}
export function resolveBatch(kind:string,uid:string,id:string):void {
  const key=journalKey(kind,uid);if(localStorage.getItem(key)===id)localStorage.removeItem(key);
}
