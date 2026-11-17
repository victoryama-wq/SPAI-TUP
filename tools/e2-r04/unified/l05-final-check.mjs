// Checks only the new L05 entry and affected module syntax; no network or demo.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
const root=resolve(fileURLToPath(new URL('../../../',import.meta.url)));
const sha=b=>createHash('sha256').update(b).digest('hex');
const files=['serve-l05-local.mjs','tools/e2-r04/unified/l05-coordinated-entry.mjs',
 'tools/e2-r04/rat04-03-integration/service.mjs','tools/e2-r04/copy-coordination/persistent-bridge.mjs',
 'functions/index.js','functions/r04/copy-coordination.js','functions/r04/copy-records.js',
 'functions/r04/retired-cycle-query.js','functions/r04/service.js'];
const env={...process.env};delete env.SPAI_L05_CONFIRM_REVIEW_START;
const results=[];for(const file of files){const p=spawnSync(process.execPath,['--check',file],{cwd:root,env,encoding:'utf8',windowsHide:true});
 assert.equal(p.status,0,'SYNTAX '+file+' '+p.stderr);results.push({id:'SYNTAX',file,status:'PASS'});}
const guard=spawnSync(process.execPath,['serve-l05-local.mjs'],{cwd:root,env,encoding:'utf8',windowsHide:true});
assert.notEqual(guard.status,0);assert.match(guard.stderr,/L05_INICIO_REQUIERE_AUTORIZACION_Y_GUARDADO/);
results.push({id:'LAUNCH_GUARD',status:'PASS',effect:'sin servicio ni conexión'});
const scoped=spawnSync(process.execPath,['serve-l05-local.mjs'],{cwd:root,env:{...env,SPAI_L05_CONFIRM_REVIEW_START:'SI'},encoding:'utf8',windowsHide:true});
assert.notEqual(scoped.status,0);assert.match(scoped.stderr,/L05_SOLO_COPIA_RECUPERADA/);
results.push({id:'RECOVERED_COPY_GUARD',status:'PASS',effect:'la candidata aislada no abre el entorno activo'});
const unit=spawnSync(process.execPath,['tools/e2-r04/unified/l05-coordinated-entry.spec.mjs'],{cwd:root,env,encoding:'utf8',windowsHide:true});
assert.equal(unit.status,0,'WIRING '+unit.stderr);const observed=JSON.parse(unit.stdout.trim());assert.equal(observed.status,'PASS_LOCAL_WIRING');
results.push({id:'LOCAL_WIRING',status:'PASS',observed});
const sourceHashes={};for(const file of ['serve-l05-local.mjs','tools/e2-r04/unified/l05-coordinated-entry.mjs','tools/e2-r04/unified/l05-coordinated-entry.spec.mjs','tools/e2-r04/unified/l05-final-check.mjs'])sourceHashes[file]=sha(await readFile(join(root,file)));
const buildHash=sha(await readFile(join(root,'browser/main.js')));
assert.equal(buildHash,'4be1a0b4215c18f9bed2444217dda62c49cbd4a42971ba62c3c2da65f321f7b8');
const report={at:new Date().toISOString(),executor:'Codex',candidateBaseFingerprint:'f6a690b111f0b21d858241922bba6009fc90b7ab62bdad46c5ac76aefceb9134',
 note:'Huella de 272 rutas de origen; el adaptador y pruebas nuevas tienen hashes independientes.',sourceHashes,buildMainSha256:buildHash,results,
 demo4225Accessed:false,networkCalls:0,realDestruction:false,humanAcceptance:false,
 limitations:['La comprobación del puente usa un SQLite ficticio y db de prueba, sin lecturas reales de Firestore.','El arranque está bloqueado y no fue probado con la instancia recuperada; no se aplicaron Rules ni servidor en 4225.','Se debe conservar el store adaptado y la custodia de la copia activa; el store de esta candidata usa una carpeta ficticia propia.','No se repitieron las suites anteriores ni se acredita producción o R05.']};
const name='l05-check-'+Date.now()+'.json';await writeFile(join(root,name),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({file:name,checks:results.length,passed:results.length,sourceHashes,buildMainSha256:buildHash,demo4225Accessed:false},null,2));
