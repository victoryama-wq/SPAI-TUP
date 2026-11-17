// Encoder for our own bounded metadata; academic values stay in REST wire form.
function value(v) {
  if(v===null)return {nullValue:null};
  if(typeof v==='string')return {stringValue:v};
  if(typeof v==='boolean')return {booleanValue:v};
  if(typeof v==='number'&&Number.isSafeInteger(v))return {integerValue:String(v)};
  if(Array.isArray(v))return {arrayValue:{values:v.map(value)}};
  if(v&&typeof v==='object')return {mapValue:{fields:fields(v)}};
  throw Error('R04_METADATA_TYPE_INVALID');
}
export const fields=v=>Object.fromEntries(Object.entries(v).map(([k,x])=>[k,value(x)]));
