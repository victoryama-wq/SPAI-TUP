const $=id=>document.getElementById(id);
let token=sessionStorage.getItem('fixture-token'),caps=[],activeQuery=null,resumeQuery=null,queryPending=false,queryTimer=null,requestEpoch=0,confirmation=null;
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function api(path,method='GET',body){
  const r=await fetch('/api'+path,{method,cache:'no-store',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
  const v=await r.json();if(!r.ok)throw Error(v.code);return v;
}
function message(t){$('message').textContent=t;}
function clearPrivate(reason,preserveQuery=false){
  // Preserve only the opaque query ID, never its rows, response or permission.
  resumeQuery=preserveQuery?(activeQuery||resumeQuery):null;
  requestEpoch++;activeQuery=null;queryPending=false;clearInterval(queryTimer);queryTimer=null;$('modal').close();$('content').replaceChildren();$('actions').replaceChildren();if(reason)message(reason);
}
function modal(title,html,buttons){clearPrivate();$('title').textContent=title;$('content').innerHTML=html;
  for(const b of buttons){const el=document.createElement('button');el.textContent=b.name;el.className=b.style||'';el.onclick=async()=>{el.disabled=true;try{await b.run();}catch(e){let p=$('modalError');if(!p){p=document.createElement('p');p.id='modalError';p.className='error';$('content').append(p);}p.textContent=e.message;}finally{el.disabled=false;}};$('actions').append(el);}
  $('modal').showModal();
}
const cancel={name:'Cancelar',run:()=>clearPrivate()};
function keepReceipt(j){confirmation=j.commandReceipt||j.receipt;$('receipt').hidden=false;$('receipt').textContent=`Confirmación SIMULADA recibida · ${confirmation.operationId} · ${confirmation.state||j.state}. No es un certificado de destrucción real.`;}
async function refresh(){try{const p=await api('/session');caps=p.caps;const rows=await api('/jobs');render(rows);$('plans').replaceChildren();
  if(caps.includes('PREPARE')&&caps.includes('DETAIL'))for(const plan of await api('/plans'))if(!plan.authorizedOperation){const el=document.createElement('button');el.textContent='Retomar selección '+plan.id;el.onclick=()=>authorizePlan(plan);$('plans').append(el);}
  message('Consulta confirmada. Sólo resultados simulados.');}catch(e){message(confirmation?'Confirmación conservada. Falló la actualización visual; utiliza Actualizar listado para reintentar sólo la consulta.':'No se pudo consultar: '+e.message);}}
function render(rows){$('rows').innerHTML='<table><thead><tr><th>OPERACIÓN</th><th>ESTADO SIMULADO</th><th>ACTOR</th><th>ACCIONES</th></tr></thead><tbody>'+rows.map(j=>`<tr data-job="${esc(j.jobId)}"><td>${esc(j.jobId)}</td><td><span class="pill">${esc(j.state)}</span><p>${j.progress} / ${j.total} copias verificadas</p>${j.pendingEvidence?'<p>Resultado pendiente de verificación. No repetir ejecución.</p>':''}${j.block?`<p>${esc(j.block)}</p>`:''}</td><td>${esc(j.actor)}</td><td>${caps.includes('DETAIL')?'<button data-action="detail">Ver detalle</button>':'Resumen autorizado'}${caps.includes('AUTHORIZE')&&j.state==='AUTORIZADO'?'<button data-action="execute">Ejecutar simulación</button>':''}${caps.includes('AUTHORIZE')&&!j.pendingEvidence&&['INTERRUMPIDO','EN_EJECUCION'].includes(j.state)?'<button data-action="resume">Reanudar simulación</button>':''}${caps.includes('AUTHORIZE')&&['VERIFICANDO','REQUIERE_CONCILIACION','EN_EJECUCION','INTERRUMPIDO'].includes(j.state)?'<button data-action="verify">Verificar evidencia</button>':''}${caps.includes('AUTHORIZE')&&!['COMPLETADO_VERIFICADO_SIMULADO','INVALIDADO','BLOQUEADO_PARCIAL'].includes(j.state)?'<button data-action="reauthorize">Actualizar autorización</button>':''}</td></tr>`).join('')+'</tbody></table>';
  for(const b of $('rows').querySelectorAll('button'))b.onclick=()=>act(b.dataset.action,b.closest('tr').dataset.job).catch(e=>message(e.message));
}
async function act(action,id){
  if(action==='query'){await query(id);return;}
  const j=await api('/jobs/'+id+'/detail');
  const info=`<div class="copy"><strong>Copias seleccionadas</strong>${j.plan.targets.map(c=>`<p>${esc(c.copyId)} · generación ${c.contentGeneration} · versión física ${c.storageGeneration}</p>`).join('')}<small>Preservadas: ${esc(j.plan.preservationIds.join(', '))}</small></div><dl><dt>Operación</dt><dd>${esc(j.operationId)}</dd><dt>Estado</dt><dd>${esc(j.state)}</dd><dt>Motivo autorizado</dt><dd>${esc(j.plan.reason)}</dd></dl>`;
  if(action==='detail'){modal('Detalle privado · Simulado',info+`<p>Huella del manifiesto: ${esc(j.manifestHash)}</p><pre>${esc(JSON.stringify(j.receipt||j.steps,null,2))}</pre>`,[cancel]);return;}
  const operationId='fixture:ui-'+crypto.randomUUID();
  modal(action==='verify'?'Verificar evidencia · Sin repetir ejecución':action==='reauthorize'?'Autorizar el mismo manifiesto':'Continuar simulación persistente',info+'<div class="notice">No elimina archivos ni datos reales. Verificar no repite la ejecución. Un resultado incierto sigue pendiente sin evidencia concluyente.</div><label for="reason">Motivo obligatorio</label><textarea id="reason" maxlength="500"></textarea><label><input type="checkbox" id="confirm">Confirmo esta operación sobre el mismo trabajo y generaciones.</label>',[cancel,{name:'Confirmar '+(action==='verify'?'verificación':action==='reauthorize'?'autorización':'simulación'),style:'primary',run:async()=>{
    const result=await api('/jobs/'+id+'/'+action,'POST',{operationId,version:j.version,hash:j.manifestHash,reason:$('reason').value,confirmed:$('confirm').checked});clearPrivate();
    if(result.operationUnknown){await refresh();message('Resultado desconocido. Consulta el trabajo; no vuelvas a ejecutarlo automáticamente.');return;}
    keepReceipt(result);await refresh();
  }}]);
}
async function query(id){
  clearPrivate();resumeQuery=id;
  if(document.hidden)return;
  if(!navigator.onLine){message('Sin conexión: datos privados retirados hasta nueva validación.');return;}
  const epoch=requestEpoch;queryPending=true;message('Validando autorización vigente de la consulta…');
  let q;try{q=await api('/jobs/'+id+'/query');}catch(e){if(epoch===requestEpoch){queryPending=false;message('Consulta cerrada o no autorizada: '+e.message);}return;}
  if(epoch!==requestEpoch||document.hidden||!navigator.onLine)return;
  modal('Consulta privada · Sólo lectura',`<p>Vencimiento original: ${esc(q.until)}</p><div id="privateRows">${q.rows.map(r=>`<div class="copy">${esc(r.name)}<p>${esc(r.assignment)}</p></div>`).join('')}</div><small>Sin descarga. No es posible revocar capturas o bytes ya recibidos fuera de esta vista.</small>`,[cancel]);
  activeQuery=id;resumeQuery=id;message('Consulta privada validada · Sólo lectura.');
  const openedEpoch=requestEpoch;
  queryTimer=setInterval(async()=>{const current=activeQuery;if(!current)return;try{await api('/jobs/'+current+'/query');}catch(e){if(activeQuery===current&&requestEpoch===openedEpoch)clearPrivate('Consulta cerrada o no autorizada: '+e.message,true);}},1000);
}
function resumePrivate(){if(resumeQuery&&!activeQuery&&!queryPending&&!document.hidden)void query(resumeQuery);}
async function prepare(){
  const copies=await api('/catalog'),operationId='fixture:ui-'+crypto.randomUUID();
  modal('Seleccionar copias ficticias','<p>El vencimiento no autoriza destruir. Elige expresamente el alcance; I se conserva.</p>'+copies.map(c=>`<label class="copy"><input data-copy="${esc(c.id)}" type="checkbox">${esc(c.id)} · generación ${c.generation} · versión física ${c.storageGeneration}</label>`).join(''),[cancel,{name:'Revisar selección',run:async()=>{
    const copyIds=[...$('content').querySelectorAll('[data-copy]:checked')].map(e=>e.dataset.copy);if(!copyIds.length)throw Error('Selecciona expresamente una copia.');
    const plan=await api('/prepare','POST',{copyIds,operationId});authorizePlan(plan);
  }}]);
}
function authorizePlan(plan){
  const op='fixture:ui-'+crypto.randomUUID();
  modal('Autorizar alcance · Simulación',`<div class="copy">${plan.copies.map(c=>`${esc(c.id)} · generación ${c.contentGeneration} · versión física ${c.storageGeneration}`).join('<br>')}<p>Preservación: ${esc(plan.preserved.join(', '))}</p></div><div class="notice">Sólo efectos ficticios. El control se guarda en disco; no se borran archivos ni datos reales.</div><label for="reason">Motivo obligatorio</label><textarea id="reason" maxlength="500"></textarea><label><input type="checkbox" id="confirm">Confirmo únicamente estas copias y generaciones ficticias.</label>`,[cancel,...(caps.includes('AUTHORIZE')?[{name:'Autorizar simulación',style:'danger',run:async()=>{
    const j=await api('/authorize','POST',{planId:plan.id,hash:plan.hash,operationId:op,reason:$('reason').value,confirmed:$('confirm').checked});clearPrivate();keepReceipt(j);await refresh();
  }}]:[])]);
}
async function session(){try{const p=await api('/session');caps=p.caps;$('identity').textContent=p.name;$('login').hidden=true;$('workspace').hidden=false;$('new').hidden=!caps.includes('PREPARE');await refresh();}catch(e){$('identity').textContent='Acceso no autorizado';$('login').hidden=false;$('workspace').hidden=true;}}
$('enter').onclick=async()=>{const r=await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:$('account').value})});token=(await r.json()).token;sessionStorage.setItem('fixture-token',token);await session();};
$('new').onclick=prepare;$('refresh').onclick=refresh;$('logout').onclick=()=>{clearPrivate();sessionStorage.removeItem('fixture-token');token=null;confirmation=null;$('receipt').hidden=true;$('workspace').hidden=true;$('login').hidden=false;$('rows').replaceChildren();};
$('close').onclick=()=>clearPrivate();$('modal').addEventListener('cancel',()=>clearPrivate());
document.addEventListener('visibilitychange',()=>{if(document.hidden)clearPrivate('Vista privada retirada. Se validará la autorización al regresar.',true);else resumePrivate();});
window.addEventListener('offline',()=>clearPrivate('Sin conexión: datos privados retirados hasta nueva validación.',true));
window.addEventListener('online',resumePrivate);
window.addEventListener('pagehide',()=>clearPrivate(undefined,true));
window.addEventListener('pageshow',e=>{if(e.persisted){clearPrivate('Validando autorización tras volver del historial…',true);resumePrivate();}});
fetch('/version',{cache:'no-store'}).then(r=>r.json()).then(v=>$('version').textContent=v.build+' · '+v.sha);
if(token)session();
