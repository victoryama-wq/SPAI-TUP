'use strict';
// Ordinary Asignaciones only. No profile rewrites, retirement or recovery grant.
const OPERATIVE=['Preparacion','Captura','Captura cerrada'];
function assignmentWindow(cycles){
 const current=cycles.filter(c=>OPERATIVE.includes(c.status));
 const closed=cycles.filter(c=>c.status==='Cerrado').sort((a,b)=>b.code.localeCompare(a.code));
 const valid=cycles.length<=2&&current.length<=1&&cycles.every(c=>typeof c.id==='string'&&/^\d{2}-\d$/.test(c.code)
  &&[...OPERATIVE,'Cerrado'].includes(c.status))&&new Set(cycles.map(c=>c.code)).size===cycles.length
  &&(!current.length||closed.every(c=>c.code<current[0].code));
 const active=valid?current[0]:null,previous=valid?closed[0]:null;
 return {assignmentWindowVersion:1,assignmentReadCycles:[active?.code,previous?.code].filter(Boolean),
  historicalCycleId:previous?.id??null,historicalCycleCode:previous?.code??null};
}
module.exports={assignmentWindow};
