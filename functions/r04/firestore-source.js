'use strict';
const {GoogleAuth}=require('google-auth-library');
const {valid}=require('./firebase-custody');
// Typed REST values preserve timestamps, references, bytes and int64 without
// JavaScript coercion. All pages/subcollections share the server readTime.
function createFirestoreSource({projectId='spai-6ef68',transport}={}){
 valid(projectId==='spai-6ef68','R04_SOURCE_PROJECT_REQUIRED');
 const namespace=`projects/${projectId}/databases/(default)`,prefix=namespace+'/documents/',base='https://firestore.googleapis.com/v1/'+namespace+'/documents';
 const auth=new GoogleAuth({scopes:['https://www.googleapis.com/auth/datastore']});
 async function request(path,method='GET',data){if(transport)return transport(path,method,data);return (await (await auth.getClient()).request({url:base+path,method,data,timeout:20000})).data;}
 const encoded=p=>p.split('/').map(encodeURIComponent).join('/');
 async function pages(get,field){let token;const seen=new Set(),rows=[];do{const p=await get(token);valid(!p.nextPageToken||!seen.has(p.nextPageToken),'R04_REPEATED_CURSOR');rows.push(...p[field]||[]);valid(rows.length<=15000,'R04_INVENTORY_LIMIT');token=p.nextPageToken;if(token)seen.add(token);}while(token);return rows;}
 async function scan(){
  const time=await request(':runQuery','POST',{structuredQuery:{from:[{collectionId:'ciclos'}],limit:1}}),readTime=time.at(-1)?.readTime;
  valid(typeof readTime==='string'&&Number.isFinite(Date.parse(readTime)),'R04_READ_TIME_REQUIRED');
  const rows=[],counts={},seen=new Set();let parents=[''];
  for(let depth=0;parents.length;depth++){
   valid(depth<=20,'R04_INVENTORY_DEPTH');const next=[];
   for(const parent of parents){const parentPath=parent?'/'+encoded(parent):'';
    const ids=await pages(pageToken=>request(parentPath+':listCollectionIds','POST',{readTime,pageSize:250,...(pageToken?{pageToken}:{})}),'collectionIds');
    for(const id of ids){valid(typeof id==='string'&&!id.includes('/'),'R04_COLLECTION_INVALID');const collection=parent?parent+'/'+id:id;let pageCount=0;
     const docs=await pages(pageToken=>{pageCount++;return request(parentPath+'/'+encodeURIComponent(id)+'?'+new URLSearchParams({readTime,showMissing:'true',pageSize:'250',...(pageToken?{pageToken}:{})}));},'documents');counts[collection]=pageCount;
     for(const d of docs){valid(d.name?.startsWith(prefix),'R04_SOURCE_NAMESPACE_MISMATCH');const path=d.name.slice(prefix.length);valid(!seen.has(path)&&path.split('/').length%2===0,'R04_SOURCE_DUPLICATE');seen.add(path);next.push(path);
      rows.push(d.updateTime?{path,exists:true,fields:d.fields||{},createTime:d.createTime,updateTime:d.updateTime}:{path,exists:false});valid(rows.length<=15000,'R04_INVENTORY_LIMIT');}
    }
   }parents=next.sort();
 }return {namespace,readTime,rows:rows.filter(r=>!/^r04_control\/r04-(package|op)-[a-f0-9]+$/.test(r.path)).sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0),pages:counts};
 }
 async function get(path){
  valid(typeof path==='string'&&path.split('/').length%2===0,'R04_PATH_INVALID');
  try{const d=await request('/'+encoded(path));return {path,exists:true,fields:d.fields||{},createTime:d.createTime,updateTime:d.updateTime};}
  catch(e){if(Number(e.code||e.response?.status)===404)return null;throw e;}
 }
 return {namespace,scan,get,request};
}
module.exports={createFirestoreSource};
