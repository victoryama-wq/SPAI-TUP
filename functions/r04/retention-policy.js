'use strict';
const DAY=86400000;
const POLICY='R04-30D-10M-60D';
function instant(value){
  if(typeof value==='string'&&/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(value)){
    const n=Date.parse(value);if(Number.isFinite(n))return n;
  }
  if(value&&typeof value.toMillis==='function')return value.toMillis();
  return null;
}
function recoveryDeadline(archive){
  const n=instant(archive?.deletedAt);return n===null?null:new Date(n+30*DAY).toISOString();
}
// Calendar months, clamped to the final day of the destination month.
function auditDeadline(createdAt){
  const n=instant(createdAt);if(n===null)return null;
  const d=new Date(n),day=d.getUTCDate();d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()+10);
  const last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();
  d.setUTCDate(Math.min(day,last));return d.toISOString();
}
module.exports={DAY,POLICY,instant,recoveryDeadline,auditDeadline};
