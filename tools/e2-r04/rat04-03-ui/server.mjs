import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { resolve, extname, sep } from 'node:path';
import { here,build,sha } from './environment.mjs';
export async function serve(env,service,port=0,spai=null){
  if(spai && (port!==4225 || !existsSync(resolve(spai.root,'index.html'))))throw Error('CONSOLIDATED_BUILD_4225_REQUIRED');
  const server=createServer(async(req,res)=>{
    res.setHeader('Cache-Control','no-store, max-age=0');res.setHeader('Pragma','no-cache');
    res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    if(spai)res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self' http://127.0.0.1:61099 http://127.0.0.1:60080 http://127.0.0.1:57001 http://127.0.0.1:61199; img-src 'self' data: blob:; font-src 'self'; frame-src 'none'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'");
    const json=(status,v)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(v));};
    try{
      if(req.headers.host!==`127.0.0.1:${server.address().port}`)throw Object.assign(Error('HOST_DENIED'),{status:403});
      if(req.method==='POST'&&req.headers.origin&&req.headers.origin!==`http://${req.headers.host}`)throw Object.assign(Error('ORIGIN_DENIED'),{status:403});
      let raw='';for await(const b of req){raw+=b;if(raw.length>8000)throw Object.assign(Error('BODY_TOO_LARGE'),{status:413});}
      const body=raw?JSON.parse(raw):{};
      if(req.url==='/api/login'&&req.method==='POST'){
        if(spai)throw Object.assign(Error('USE_SPAI_SESSION'),{status:403});
        if(!Object.hasOwn(service.profiles,body.id))throw Error('FIXTURE_ACCOUNT_REQUIRED');
        return json(200,{token:await env.login(body.id)});
      }
      if(req.url==='/version'&&req.method==='GET')return json(200,spai?{...spai.version,build:spai.version.compilation,notice:'SPAI CONSOLIDADO · SIMULACIÓN SIN BORRADO REAL'}:{build,sha,notice:'SIMULACIÓN SIN BORRADO REAL'});
      if(spai&&req.url==='/api/retired-fixture/delete'&&req.method==='POST'){
        if(typeof spai.fixtureCycleDeletion!=='function')throw Object.assign(Error('ELIMINACION_NO_DISPONIBLE'),{status:403});
        const token=(req.headers.authorization||'').replace(/^Bearer /,'');
        return json(200,await spai.fixtureCycleDeletion(token,body));
      }
      if(req.url?.startsWith('/api/')){
        const token=(req.headers.authorization||'').replace(/^Bearer /,'');
        return json(200,await service.call(token,req.method,req.url.slice(4),body));
      }
      if(spai && req.method==='GET' && req.url==='/ensayo-privado'){
        res.writeHead(302,{Location:'/bitacora/recuperacion'});return res.end();
      }
      if(spai && ['GET','HEAD'].includes(req.method)){
        const pathname=decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname);
        if(pathname.includes('..')||pathname.includes('\\')||pathname.includes('\0'))return json(400,{code:'INVALID_PATH'});
        const candidate=resolve(spai.root,'.'+pathname);
        if(!candidate.startsWith(resolve(spai.root)+sep)&&candidate!==resolve(spai.root))return json(403,{code:'PATH_DENIED'});
        let file=candidate;
        if(!existsSync(file)||!statSync(file).isFile()){
          // No SPA fallback for files: never expose sources, SQLite or backups.
          if(extname(pathname))return json(404,{code:'FILE_NOT_AVAILABLE'});
          file=resolve(spai.root,'index.html');
        }
        const types={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2','.webp':'image/webp','.ico':'image/x-icon'};
        if(!types[extname(file)])return json(404,{code:'FILE_NOT_AVAILABLE'});
        res.writeHead(200,{'Content-Type':types[extname(file)]});return res.end(req.method==='HEAD'?undefined:readFileSync(file));
      }
      const file={'/':'index.html','/bitacora/recuperacion/ensayo':'index.html','/app.js':'app.js','/style.css':'style.css'}[req.url];
      if(req.method!=='GET'||!file)return json(404,{code:'NO_DOWNLOAD_OR_PACKAGE_ENDPOINT'});
      res.writeHead(200,{'Content-Type':file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html'});res.end(readFileSync(resolve(here,file)));
    }catch(e){json(e.status||409,{code:e.message});}
  });
  await new Promise((ok,no)=>{server.once('error',no);server.listen(port,'127.0.0.1',ok);});
  return {server,origin:`http://127.0.0.1:${server.address().port}`,stop:()=>new Promise(ok=>server.close(ok))};
}
