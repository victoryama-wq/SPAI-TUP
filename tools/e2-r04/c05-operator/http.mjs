// Intentionally absent from functions/index.js. Local emulator-only callable adapter.
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
const origin='http://127.0.0.1:4217';
export async function listen(server,port){await new Promise((ok,no)=>{server.once('error',no);server.listen(port,'127.0.0.1',ok)});return server;}
export function callableServer({auth,operator,cycleContext,calls=[],reviewOrigin=origin,handlers={}}){
  if(![origin,'http://127.0.0.1:4225'].includes(reviewOrigin))throw Error('Origen de revisión local no autorizado.');
  if(process.env.FIREBASE_AUTH_EMULATOR_HOST!=='127.0.0.1:25099'||process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:24080')throw Error('Only the owned L03 emulators are supported.');
  return createServer(async(req,res)=>{
    res.setHeader('Cache-Control','no-store');res.setHeader('Content-Type','application/json');
    res.setHeader('Access-Control-Allow-Origin',reviewOrigin);res.setHeader('Access-Control-Allow-Headers','authorization,content-type');
    if(req.headers.origin&&req.headers.origin!==reviewOrigin){res.writeHead(403).end();return;}
    if(req.method==='OPTIONS'){res.writeHead(204).end();return;}
    try{
      if(req.method!=='POST')throw Object.assign(Error('Sólo POST.'),{code:'invalid-argument'});
      const token=await auth.verifyIdToken((req.headers.authorization||'').replace(/^Bearer /,''));
      const name=req.url.split('?')[0].split('/').at(-1);
      let bytes='';for await(const part of req){bytes+=part;if(bytes.length>16384)throw Object.assign(Error('Entrada demasiado grande.'),{code:'invalid-argument'});}
      const data=JSON.parse(bytes).data,principal={uid:token.uid};
      calls.push({name,uid:token.uid,action:data?.action,operationId:data?.operationId,at:new Date().toISOString()});
      let result;
      if(name==='c05RetirementOperator')result=await operator.execute(principal,data);
      else if(name==='cycleContext')result=await cycleContext(principal);
      else if(Object.hasOwn(handlers,name))result=await handlers[name](principal,data);
      else throw Object.assign(Error('Ruta local no habilitada.'),{code:'not-found'});
      res.end(JSON.stringify({result}));
    }catch(e){
      const known=['unauthenticated','permission-denied','invalid-argument','already-exists','not-found','failed-precondition','aborted','unavailable','internal'];
      const code=known.includes(e.code)?e.code:e.code?.startsWith('auth/')?'unauthenticated':e.noEffects?'failed-precondition':'internal';
      res.writeHead(code==='unauthenticated'?401:code==='permission-denied'?403:400).end(JSON.stringify({error:{status:code.toUpperCase().replaceAll('-','_'),message:e.message,details:{reason:e.code??'LOCAL_ERROR',noEffects:e.noEffects===true}}}));
    }
  });
}
export function staticServer(build){
  build=resolve(build);
  return createServer(async(req,res)=>{try{
    const path=decodeURIComponent(new URL(req.url,origin).pathname),file=resolve(build,'.'+path);
    if(file!==build&&!file.startsWith(build+sep)){res.writeHead(403).end();return;}
    let bytes;try{bytes=await readFile(file)}catch{if(extname(path)){res.writeHead(404).end();return;}bytes=await readFile(resolve(build,'index.html'));}
    res.setHeader('Cache-Control','no-store');res.setHeader('Content-Type',({'.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.png':'image/png'}[extname(file)]||'text/html'));res.end(bytes);
  }catch{res.writeHead(404).end();}});
}
