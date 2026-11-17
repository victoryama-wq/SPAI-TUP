import {createHash} from 'node:crypto';
export function c05ReviewRows(original){
  const at='2026-11-09T17:05:00.000Z';
  const sha=id=>createHash('sha256').update(id).digest('hex');
  const rows=original.filter(({path,data})=>{
    if(path.startsWith('ciclos/'))return ['27-1','26-2'].includes(data.code);
    if(path.startsWith('grupos/')||path.startsWith('asignaciones/'))return ['27-1','26-2'].includes(data.cycleCode||data.cycle);
    return !['notificaciones/demo-aviso','solicitudes_sistemas/demo-reapertura'].includes(path);
  }).map(({path,data})=>({path,data:path==='ciclos/demo-27-1'?{...data,id:'demo-27-1',revision:1}:data}));
  const add=(path,data)=>rows.push({path,data});
  add('r04_control/c05-laboratory-fence',{state:'FINISHED',token:'c05-review-fixture'});
  add('ciclo_control/operativo',{state:'READY',code:'27-1',cycleId:'demo-27-1',status:'Captura',revision:1});
  add('ciclos_retirados/code_26-1',{code:'26-1',cycleId:'c05-retirado'});
  add('ciclos_retirados/id_c05-retirado',{code:'26-1',cycleId:'c05-retirado'});
  const aux=rows.find(r=>r.path.startsWith('delegaciones/')&&r.data.userId==='demo-auxiliar');
  if(aux)Object.assign(aux.data,{status:'ACTIVE',permissions:{...aux.data.permissions,bitacora:'VIEW'},
    scope:{...aux.data.scope,cycles:['*'],programs:['*']}});
  else{
    const profile=rows.find(r=>r.path==='usuarios/demo-auxiliar');
    profile.data={...profile.data,delegationId:'c05-lector'};
    add('delegaciones/c05-lector',{id:'c05-lector',status:'ACTIVE',userId:'demo-auxiliar',
      permissions:{dashboard:'VIEW',bitacora:'VIEW'},scope:{programs:['*'],cycles:['*'],teachers:[],fields:[]},capabilities:[]});
  }
  for(const [name,status,title] of [['revision','REQUIERE_REVISION','Aviso para tu recorrido'],['navegador','REQUIERE_REVISION','Aviso para prueba automática'],
    ['conocido','CONFIRMED','Aviso con acuse'],['fallido','FAILED','Aviso rechazado']]){
    const noticeId='c05-review-'+name,operationId='c05-effect-legacy-'+sha(noticeId);
    add('notificaciones/'+noticeId,{title,message:'Datos ficticios de C05',target:'SISTEMAS',emailRecipients:['pruebas@example.invalid'],
      emailStatus:status,readBy:[],createdAt:at,entity:'docentes',entityId:'demo-docente-1'});
    add('r04_control/'+operationId,{kind:'LEGACY_MAIL',status,noticeId,operationId,attemptId:'intento-'+name,startedAt:at,
      error:status==='REQUIERE_REVISION'?'Acuse no recibido (fixture)':null});
  }
  for(const [id,name] of [['C05REVISION','MATERIA C05 PARA TU REVISIÓN'],['C05NAVEGADOR','MATERIA C05 PRUEBA AUTOMÁTICA']])
    add('asignaturas/'+id,{subjectId:id,name,normalizedName:name.toLowerCase(),status:'Activo',origin:'MANUAL',
      createdAt:at,updatedAt:at,createdBy:'demo-sistemas',createdByName:'Sistemas DEMO'});
  for(const section of ['71','72']){
    const groupCode='88',fullGroup='27-1 ADM '+groupCode+' '+section;
    add('grupos/'+fullGroup.replace(/[^A-Z0-9]+/g,'_'),{fullGroup,groupCode,section,cycleCode:'27-1',programAbbreviation:'ADM',
      programName:'Programa ADM DEMO',modality:'Escolarizado',shift:'Matutino',academicArea:'Campus TUP',status:'Activo',updatedAt:at,createdAt:at});
  }
  return rows;
}
