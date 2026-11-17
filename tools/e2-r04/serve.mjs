import {createServer} from 'node:http';
import {readFileSync,existsSync,statSync} from 'node:fs';
import {resolve,extname,sep} from 'node:path';
const slot=process.env.SPAI_LOCAL_TEST_SLOT,uiReview=slot==='r04-ui-review',reconciliation=slot==='r04-conciliation',c05=slot==='c05-operations';
const rat=slot==='rat04-01',audit=slot==='c05-audit',port=rat?4223:audit?4222:c05?4221:uiReview?4220:reconciliation?4218:4217;
const root=resolve(import.meta.dirname,'../..'),base=resolve(root,'dist/spai-'+(rat?'rat04-01':audit?'c05-audit':c05?'c05-operations':uiReview?'r04-ui-review':reconciliation?'r04-conciliation':'r04'),'browser'),version=JSON.parse(readFileSync(resolve(base,'demo-version.json'),'utf8'));
const mime={'.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.ico':'image/x-icon','.woff2':'font/woff2'};
createServer((req,res)=>{
 if(!['127.0.0.1:'+port,'localhost:'+port].includes(req.headers.host)||req.headers['x-forwarded-host']){res.writeHead(403).end();return;}
 if(!['GET','HEAD'].includes(req.method)){res.writeHead(405).end();return;}
 let path;try{path=decodeURIComponent(new URL(req.url,'http://127.0.0.1:'+port).pathname);}catch{res.writeHead(400).end();return;}
 const file=resolve(base,'.'+path);if(file!==base&&!file.startsWith(base+sep)){res.writeHead(403).end();return;}
 res.setHeader('cache-control','no-store');
 if(existsSync(file)&&statSync(file).isFile()){res.setHeader('content-type',mime[extname(file)]||'application/octet-stream');res.end(readFileSync(file));return;}
 if(extname(path)){res.writeHead(404).end();return;}
 res.setHeader('content-type','text/html;charset=utf-8');res.end(readFileSync(resolve(base,'index.local.html'),'utf8').replace('<body>',`<body><div role="status" style="text-align:center;background:#fff0bc;padding:8px">R04 · ${version.compilation} · Datos ficticios · Aceptación pendiente</div>`));
}).listen(port,'127.0.0.1',()=>console.log('Candidata R04 http://127.0.0.1:'+port+' · '+version.sha));
