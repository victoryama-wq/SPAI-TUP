# R04 / RAT04-03 — Procedimiento técnico de destrucción por copia

**Actualización contractual confirmada por la usuaria · 13/11/2026.** Prevalece sobre las propuestas y los plazos históricos de este documento: cada baja recuperable de asignación tiene **30 días naturales desde su confirmación**; consultar no prorroga, restaurar cancela el trabajo y una nueva baja inicia otros 30 días. Ningún ejecutor anterior puede afectar una restauración o una generación posterior. Al vencimiento corresponde eliminación automática con resultado verificable; un fallo, bloqueo o incertidumbre no es finalización. Se elimina la regla de 90 días, sin excepciones heredadas. No cambian los estados que admiten baja recuperable. El histórico anterior retirado conserva **60 días**, consulta de hasta cinco días dentro de ellos y sus demás reglas; la independencia se comprueba por dependencias reales.

**Bitácora:** registro mínimo durante **10 meses calendario desde cada evento**, con autor, fecha, acción, identificador y resultado verificable. No snapshots, exportaciones ni cargas completas del contenido eliminado. Queda sustituida cualquier propuesta de 24 meses. Los recibos operativos necesarios para exclusión, autoridad y conciliación no se confunden con copias recuperables ni se eliminan por inferencia.

**Custodia decidida:** Sistemas es el área responsable; sus auxiliares son suplentes. La usuaria, autora de SPAI, es auxiliar de Sistemas; no se le atribuye otro cargo. Se usa Firebase del proyecto SPAI para asignaciones y copias necesarias, sin otro proveedor/proyecto/almacenamiento operativo. Código/configuración identifican `spai-6ef68`, Firestore `(default)` y el bucket declarado `spai-6ef68.firebasestorage.app`; declarar el bucket no demuestra que contenga copias. Ubicaciones/versiones deben obtenerse técnicamente, no capturarse por la usuaria. DC-01 queda decidido en responsable/proveedor; DC-02 conserva la verificación técnica pendiente; DC-04 queda decidido para Bitácora, sin autorizar eliminar evidencia histórica protegida.

**Alcance de esta intervención:** misma candidata y misma matriz `outputs/r04-r05-integracion-final-20261112/docs/E2-R04-RECTIFICACION-CONTRACTUAL-2026-11-13.md`. Sólo implementación y comprobación local con datos ficticios; no borrado de datos existentes, configuración institucional, despliegue ni modificación/reinicio de 4225. No constituye aceptación humana ni cierre de R04. Los textos y evidencias fechados que siguen conservan su autoría y describen sus versiones históricas; no reactivan 90 días ni 24 meses.

10 de noviembre de 2026 · America/Cancun. **PROCEDIMIENTO DESTRUCTIVO DISEÑADO, NO HABILITADO NI EJECUTADO. R04 ABIERTO.**

**Entrega posterior:** existe un [evaluador offline de condiciones](E2-R04-RAT04-03-EVALUADOR-LOCAL-2026-11-10.md), SHA `8f01b44a884bb8cd7c2d12ec1f7beeda92642fdb`, exclusivamente con fixtures y sin capacidad destructiva. No implementa los comandos, estados persistentes, reservas ni verificación real de destrucción descritos aquí. Las referencias de esta sección al encargo de «sólo diseño» corresponden a la entrega documental original y se conservan como antecedente.

## 1. Alcance, precedencia y fuentes

**Implementación posterior autorizada sólo como simulación:** [laboratorio RAM del 10/11/2026](E2-R04-RAT04-03-EJECUTOR-MEMORIA-2026-11-10.md), SHA `6fcc1fd2fd70ef85646263bd6df6cac992d77124`. Añade trabajos, reservas, efectos ficticios y verificador sin I/O, en otra candidata. No cambia este contrato, no añade endpoints/adaptadores reales y no acredita persistencia durable ni destrucción. El evaluador permanece intacto; los límites de la entrega documental original no se confunden con esta autorización posterior.

Este contrato técnico propuesto desarrolla la autoridad y los plazos ya aprobados en [la enmienda E2-C04/E2-C05](E2-R04-ENMIENDA-C04-C05-PARA-REVISION.md), especialmente RAT04-03 y «Plazos superpuestos». No vuelve a pedir su ratificación ni concede una autorización concreta de destrucción. La instrucción de esta entrega permite únicamente diseño, contratos y casos planeados. No se habilitan botones, trabajadores, reglas TTL, borrados, limpieza de archivos ni conexiones.

Base documental inspeccionada: rama `codex/r04-rat04-01-local`, HEAD `c41a00b9b2f3b83c76791239dd24fdaa5df1cb98`. Aplicación conservada: `0537bb719c5648372bd596034cceff38402af0e1`, compilación `rat04-01-local-0537bb719c56`. Ninguno es un SHA de implementación de destrucción. Se conservan demos, respaldos y aceptaciones con su autoría y versión originales.

Fuentes leídas, no pruebas nuevas:

| Fuente existente | Qué aporta / límite |
| --- | --- |
| [Contrato v0.4, E2-D04/C04/C05/C09](ETAPA-2-CONTRATOS-ESTABILIZACION.md) y enmienda posterior | La enmienda prevalece en bajas por estado, 90/60 días, sustitución del antiguo mínimo de cinco años y RAT04-01/02/03. Los textos históricos de v0.4 no reabren decisiones aprobadas. |
| [Matriz vigente](E2-R04-MATRIZ-VALIDACION.md), [balance L04/C01](E2-R04-BALANCE-CIERRE-PENDIENTE-2026-11-10.md) | Destrucción pendiente; laboratorio, aceptación humana y producción separados. |
| [Servicio R04](../functions/r04/service.js), `recoveryHash`, `restore`, baja cargada | Archivo individual en `recuperacion_asignaciones`: `generation`, `revision`, `snapshot`, `originalPath`, `deletedAt`, `retentionDays`, `state`, `requestId` o `moodleRetirementId`. Restaurar conserva el archivo marcado `RESTORED`; no lo destruye. |
| [Plan C05](../tools/e2-r04/c05-plan/plan.mjs), [ejecutor experimental](../tools/e2-r04/c05-plan/retire.mjs) | `copia.json`, `manifiesto.json`, `planId`, `planSha`, `copySha`, corte del origen y comprobación de restauración. Retiro y destrucción son operaciones distintas. El retiro conserva archivos individuales y evidencia. |
| [Consulta RAT04-01](../functions/r04/retired-cycle-query.js), [lector de artefacto](../functions/r04/retired-cycle-artifact.js) | Marcadores `ciclos_retirados/id_*` y `code_*`, trabajo `r04_control/c05-laboratory-job-*`, ventana `consultas_ciclos_retirados/*`. Vencimiento contrastado con `finishedAt`/`retiredAt`; no por fecha del fichero. |
| [Inventario de dependencias](E2-R04-INVENTARIO-DEPENDENCIAS-CICLO-2026-11-09.md), [consulta privada local](E2-R04-C05-RAT04-01-CONSULTA-PRIVADA.md) | Relaciones y límites conocidos. No son un inventario físico exhaustivo de copias, versiones o proveedores. |

**No se enumeraron los archivos privados de las demos ni se les asignaron nuevos IDs.** La sección 2 inventaría las clases de copia encontradas en código y define el registro exigible para cada ejemplar futuro. Un censo de ubicaciones reales requerirá otro encargo no destructivo y el custodio definido.

## 2. Inventario y unidad de destrucción

### 2.1 Tres efectos distintos

| Efecto | Qué acredita | Qué no acredita |
| --- | --- | --- |
| Eliminar una fila/índice | Deja de existir esa representación o enlace. | Que desapareció su `snapshot`, un paquete, versiones o réplicas. No usarlo como implementación de destrucción. |
| Retirar disponibilidad | Nuevas lecturas/restauraciones están bloqueadas para el alcance indicado. | Destrucción de bytes. Mostrar «No disponible», «En proceso» o «Resultado pendiente», según corresponda. |
| Destruir contenido verificado por copia | El destino/versiones exactos identificados ya no conservan contenido recuperable dentro del límite comprobado del almacenamiento. | Destrucción de otras copias, eliminación física universal de soportes, ni retiro del curso Moodle. El nivel de comprobación debe constar. |

### 2.2 Clases que debe cubrir el censo

| Clase | Ancla existente / ubicación identificable | Tratamiento obligatorio |
| --- | --- | --- |
| Individual recuperable o ya restaurada | `recuperacion_asignaciones/{archiveId}` y su `generation`; `snapshot` puede persistir tras restaurar. | Registrar copia y contenido por generación, además de relaciones con solicitud/retiro externo. Nunca usar `originalPath` como destino destructivo: apunta a una posible asignación activa. |
| Paquete de ciclo | Custodia local simulada: directorio resuelto desde `planSha`, `copia.json`; manifiesto original asociado. | Registrar todos los miembros, incluso archivos individuales, datos compartidos copiados y referencias. No inferir que destruir el paquete elimina documentos operativos/globales. |
| Réplica o traslado del paquete | Copia del arnés, copia en raíz de custodia, exportación del entorno u otro destino que contenga sus bytes. | Un ejemplar físico/versionado por ID; relación `replicaOf`/`derivedFrom`. Igual hash no significa misma copia ni permite omitirla. |
| Destino de restauración de ensayo | Base vacía independiente que recibió el artefacto para verificarlo. | Es un derivado con contenido, no sólo una constancia. Inventariar su namespace y rutas/versiones; no borrar una base por prefijo ni reutilizar el destino después de sellarlo sin invalidar el plan. |
| Temporales controlados por SPAI | Extracciones, ficheros de trabajo, cachés persistentes, staging, exportaciones y materializaciones de consulta. | Registrar origen, generación, ubicación, propietario y caducidad propia. Limpieza prevista no es limpieza comprobada. Lecturas en memoria se coordinan mediante sesiones/cerca, no fingiendo un fichero inexistente. |
| Versiones, réplicas y respaldos del almacenamiento | Identificadores del proveedor/custodio, políticas de versiones, restauración puntual, recuperación diferida y snapshots. | Capacidad no determinada hoy. Enumerar o registrar explícitamente cobertura desconocida; impide afirmar destrucción completa. No suponer que `delete` de la versión actual cubre el resto. |
| Checkpoints, evidencia original y respaldos previos | Exportaciones privadas de demos y artefactos de aceptación, donde existan copias de estos contenidos. | Protegidos y fuera de selección en este encargo. Si contienen el dato, anotarlos en el alcance de una futura evaluación: su exclusión impide afirmar destrucción global, aunque se destruyan otras copias autorizadas. No reescribir evidencia histórica. |
| Solicitudes, seguimientos, bitácoras y recibos | `solicitudes_baja_r04`, `retiros_moodle_r04`, `operaciones_r04`, eventos/bitácora y controles C05, entre otros. | Distinguir metadato mínimo de duplicado de contenido. Una instantánea completa encontrada aquí también cuenta como copia; no se oculta bajo la etiqueta «auditoría». Registros administrativos con finalidad vigente no se borran en cascada. |

Las referencias inversas, subcolecciones, páginas sucesivas y familias compartidas forman parte del inventario. Se prueba pertenencia por IDs/campos estructurados y manifiestos; nunca por texto libre, nombre de carpeta o parecido de ID Moodle. Límite alcanzado, página fallida, medio inaccesible o esquema desconocido = inventario incompleto, no cero copias.

### 2.3 Registro propuesto por ejemplar

Los nombres siguientes son **modelo propuesto**, no colecciones ni permisos existentes. `copyId` identifica un ejemplar inmutable; no se reutiliza al reemplazar un archivo. Una modificación material crea otro ejemplar/generación. La revisión administrativa del registro no modifica el contenido original.

| Campo obligatorio | Contrato |
| --- | --- |
| `copyId`, `schemaVersion`, `registryRevision` | ID estable generado en servidor, esquema y revisión del inventario. No deduplicar por ruta o hash. |
| `kind`, `contentGeneration`, `storageGeneration` | Tipo; generación de baja/retiro que contiene; identidad/versionId inmutable del objeto/documento real. En paquetes se enumeran las generaciones de cada miembro. |
| `sourceRefs`, `members`, `derivedFrom`, `replicaOf` | IDs internos de asignaciones/ciclos y sus generaciones, rutas/huellas de los miembros, relación con otras copias y con el manifiesto verificado. Código visible de ciclo no sustituye su ID. |
| `custodyId`, `custodyState`, `locationRef` | Custodio y ubicación privada resuelta en servidor: entorno/namespace/store/objeto/versiones. Sin credenciales, URLs públicas o rutas arbitrarias aportadas por cliente. Estados: `SIMULADA_LOCAL`, `IDENTIFICADA_NO_VERIFICADA`, `VERIFICADA_EN_ALCANCE`, `INACCESIBLE` o `DESCONOCIDA`. |
| `contentDigest`, `digestAlgorithm`, `bytes`, `contentSchema`, `verifiedAt`, `verificationRef` | Huella del contenido exacto y evidencia de lectura/restauración cuando proceda. Hash sin lectura completa no acredita disponibilidad; hash ausente bloquea elegibilidad. |
| `policyId`, `policyVersion`, `retentionStart`, `recoverableUntil`, `policyBasis`, `memberPolicies` | Política por copia y por miembro, fuente contractual de fechas y plazos restantes. Sin política clara no se adopta por defecto la del paquete. |
| `dependencies`, `preservationRefs`, `restrictions` | Compartidas, seguimientos aún necesarios, otras copias válidas, evidencias protegidas y bloqueos. Un derecho a consultar no es una reserva que amplíe retención. |
| `availability`, `destructionState`, `jobRef`, `fenceRevision`, `resultEvidenceRef` | Separar acceso, estado destructivo, trabajo y constancia. La revisión del control permanece fuera del contenido a destruir. |

**Versiones incompatibles o legadas:** no fabricar una `generation`, fecha o custodia a partir del nombre del archivo. Requieren identificación administrativa trazable antes de poder seleccionarse. Este diseño no migra registros existentes.

## 3. Plazos, selección y solapamientos

1. Asignación recuperable: `recoverableUntil = deletedAt contractual + 90 días`. Ciclo retirado: `recoverableUntil = retiredAt contractual + 60 días`, contrastado con el retiro completado. Cálculo en servidor UTC con el día de 24 h ya utilizado por RAT04-01; interfaz en America/Cancun. En la frontera `now >= recoverableUntil` la recuperación/consulta vence, **no se ejecuta un borrado**. Fecha inexistente/contradictoria bloquea elegibilidad.
2. En captura sigue la baja sin recuperación ya acordada. Este procedimiento no crea una copia ni cambia ese flujo. Tampoco borra retroactivamente copias de respaldos anteriores que puedan contener aquella asignación.
3. Recargar, mover/replicar una copia, reanudar el trabajo o abrir consulta no reinicia sus fechas. Una réplica hereda las obligaciones de los contenidos, no noventa/sesenta días nuevos por copiarla. Cada política de respaldo adicional debe estar declarada; no se inventa un vencimiento universal.
4. Ni vencer 60/90 ni sustituir el antiguo mínimo de cinco años autoriza eliminar copias. En el diseño inicial **toda ejecución exige autorización expresa**, también con plazo vencido. Un futuro planificador sólo podrá señalar elegibilidad; un modo destructivo automático necesitaría un contrato y autorización distintos.
5. La pantalla de preparación debe listar ejemplares/versiones, generaciones, contenido afectado, plazos y exclusiones. La confirmación sella esa selección exacta y su huella; sin selección por defecto, sin «todas» que incluya objetos descubiertos después.
6. Un paquete que sea la única copia de una asignación con plazo restante no es elegible salvo que: (a) se autorice anticipadamente **esa asignación y generación de manera expresa**, con ámbito que cubra a sus afectados; o (b) exista una copia independiente íntegra y verificada, accesible con los controles correctos y preservando contenido, IDs, relaciones, seguimiento y plazo restante. Contar otro archivo o tener el mismo hash sin comprobar accesibilidad no satisface (b).
7. Si hay que separar contenido, es una preparación no destructiva previa, con permiso legítimo para leer/copiar. Genera un nuevo artefacto identificado y verificado; **no edita el manifiesto ni el paquete originales**. Después se sella un plan de destrucción que refiere ambos. Antes de destruir se revalida y se protege la copia preservada contra trabajos concurrentes. Si no existe una ruta de recuperación compatible para esa copia independiente, se bloquea; no basta producir un JSON.
8. Varias operaciones que preserven la última copia no pueden autorizarse como si la otra fuera a permanecer: actualizar atómicamente las reservas de preservación por contenido/generación. Destruir dos copias concurrentemente no puede dejar sin recuperación un miembro no autorizado.

Ejemplo normativo: baja individual día 0, retiro del ciclo día 1. Al día 61 el ciclo agota sus 60 días, pero a la asignación le quedan 29. Sin autorización anticipada explícita o copia independiente verificada **se conserva el paquete**. La UI informa el impedimento; no anuncia que la retención de la asignación acabó.

## 4. Matriz de permisos propuesta

Capacidades propuestas para integrar con el modelo vigente: `VIEW_COPY_DESTRUCTION_SUMMARY`, `VIEW_COPY_DESTRUCTION_EVIDENCE`, `PREPARE_COPY_DESTRUCTION`, `AUTHORIZE_COPY_DESTRUCTION`. No se agregaron al código ni a delegaciones. La autoridad funcional para destruir de ADMIN_GENERAL/auxiliar delegado ya está aprobada; sus claves y controles de ejecución requieren implementación posterior.

| Operación | Administración General vigente | Auxiliar `ADMIN_OPERATIVO` | Coordinación / CUSTOM / sólo EDIT o Bitácora |
| --- | --- | --- | --- |
| Consultar resumen de plan/resultado | Con ámbito aplicable y operación autorizada. | Sólo capacidad de resumen y ámbito expresos. | No acceso privado por esos permisos. |
| Consultar evidencia/ubicaciones privadas | Autorización explícita en servidor; ubicación no se muestra en Bitácora general. | Delegación de detalle específica y ámbito de todos los contenidos. Resumen no basta. | Denegado. |
| Preparar inventario/plan | Capacidad de preparación y lectura legítima de las fuentes necesarias. | Delegación específica; preparar no concede confirmar. | Denegado. |
| Autorizar, anticipar o continuar destrucción | Motivo, selección y confirmación; revalidación de ámbito, generación, custodia y política. | Delegación **específica de destrucción**, vigente, con el mismo alcance y requisitos. No se deduce de `RECOVER_DELETED_RECORDS`, `VIEW_RETIRED_CYCLES`, baja cargada o `PURGE_CYCLE`. | Denegado. |
| Ejecutar paso destructivo | No escritura directa desde navegador. Comando de servidor respaldado por autorización vigente. | Misma vía; no se entregan credenciales del almacenamiento. | Denegado. |
| Resolver resultado incierto / cerrar | Autoridad de destrucción vigente y evidencia suficiente; no basta una declaración de éxito. | Misma delegación específica y ámbito; si sólo puede consultar, no resuelve. | Denegado. |
| Trabajador técnico | Identidad de servicio propia y permisos mínimos sobre destinos exactos; transporta la autorización de negocio, no la sustituye. | No aplica como rol humano ni como elevación del auxiliar. | Un administrador de infraestructura tampoco equivale a autorización de negocio. |

Se guarda UID autenticado, nombre/rol al autorizar, delegación/versiones consultadas y ejecutor técnico por separado. No se acepta identidad libre del cliente. En una copia compartida, la autoridad debe cubrir a todos los contenidos afectados; si no puede determinarse, se rechaza sin revelar el contenido ajeno.

Preparación y autorización pueden ser de la misma persona autorizada: RAT04-03 no exige doble aprobación. Si la institución exige separación de funciones, deberá definirla antes de habilitar producción; este documento no la presume ni la usa para ampliar roles. Cambiar de operador al reanudar exige una nueva constancia de autorización vigente sobre **el mismo plan**, no reemplazar la identidad original.

## 5. Contratos de comandos — propuestos, sin endpoints habilitados

Todos son comandos de servidor y consultas autorizadas, no escrituras cliente. Nueva persistencia conceptual: catálogo de copias, planes inmutables, autorizaciones, trabajos/resultados por copia y recibos. Debe quedar fuera de las rutas seleccionadas para destrucción. No se reutiliza el `purgeJobId` de retiro para destruir.

| Comando conceptual | Entrada / precondiciones | Salida y efectos permitidos |
| --- | --- | --- |
| `prepararDestruccion` | IDs de copias candidatos, revisiones esperadas e intención. Actor autorizado; censo completo y política legible. El servidor resuelve ubicaciones, no acepta rutas. | `planId`, `planHash`, inventario sellado, selección, miembros afectados, preservaciones y bloqueos. Sólo preparación; cero destrucción. Plan incompleto no puede autorizarse. |
| `autorizarDestruccion` | `operationId`, `planId`, `planHash`, revisión, copias expresas, `earlyMemberAuthorizations` por ID/generación, motivo y confirmación no preseleccionada. | Constancia inmutable de selección y autoría, `authorizationId`; fecha de servidor. Si cambió algo material, conflicto sin autorización. |
| `iniciarDestruccion` | Autorización, mismo plan, versión esperada. Verificar permisos/preservaciones/custodia; coordinar barreras. | `destructionJobId` estable y lista de pasos. No puede presentarse como destrucción completada. |
| `reanudarDestruccion` | Mismo trabajo/manifiesto y revisión; autorización vigente, identidad técnica y reserva válida. | Continúa sólo pasos pendientes y seguros. No prepara copia nueva del origen parcial ni cambia selección. |
| `consultarResultado` | `operationId` o trabajo/copia; autorización y ámbito actuales. | Recibo, estado y constancias permitidas; no repite ninguna acción. Consultar por un ID conocido no revela existencia o evidencia fuera de ámbito. |
| `conciliarResultado` | Copia/paso exactos, revisión, evidencia verificable del almacenamiento, motivo y desenlace sin preselección. | Registra resultado comprobado o conserva incertidumbre. No reenvía delete automáticamente ni resuelve seguimientos de Moodle/R03. |
| `cancelarAntesDeDestruir` | Trabajo/revisión; no hay despacho irreversible ni resultado incierto. | Cancela el trabajo y libera únicamente sus barreras/reservas. Nunca restaura un contenido ya destruido ni borra recibos. |

`operationId` identifica una operación y sus reintentos; el servidor guarda la huella canónica de sus parámetros. Igual ID con parámetros distintos se rechaza. Un índice por conjunto de copias/generaciones activas evita dos trabajos equivalentes con operationId distintos; las reservas por miembro evitan solapamientos parciales. Reintentos internos **no actualizan** una precondición obsoleta. Una nueva selección/generación requiere nuevo plan y nueva confirmación, nunca sustituir el trabajo parcial.

Resultados semánticos: `CONFIRMADA` significa sólo que el comando indicado fue registrado (p. ej., autorización); no que el contenido desapareció. Sin recibo o con respuesta perdida: `RESULTADO_DESCONOCIDO`, consultar por operationId. Recibo confirmado y refresco fallido: conservar confirmación y reintentar sólo lectura. Errores diferenciados: `NO_AUTORIZADO`, `VERSION_OBSOLETA`, `GENERACION_CAMBIO`, `INVENTARIO_INCOMPLETO`, `COPIA_INACCESIBLE`, `PRESERVACION_REQUERIDA`, `CUSTODIA_NO_ADMITIDA`, `CONSULTA_EN_DRENAJE`, `RESULTADO_INCIERTO`. Un HTTP 403/404 por sí solo no acredita destrucción ni corrección de la política.

## 6. Procedimiento reanudable y estados

### 6.1 Secuencia obligatoria

1. **Preparar.** Censo completo en corte de versión del catálogo y dependencias; resolver políticas y parentesco de copias. Conservar las pruebas de restauración del artefacto original, no repetirlas si siguen válidas. El plan de destrucción es nuevo e inmutable y refiere el manifiesto original; no modifica éste. Si hay copias desconocidas, preservaciones no garantizadas o pendientes sin destino, bloquear.
2. **Autorizar.** Presentar objetivos y generaciones exactos, anticipación por miembro, exclusiones, consecuencia irreversible y nivel de comprobación del medio. Confirmación expresa con motivo, autenticación y delegación vigentes. Registrar autorización/bitácora/recibo juntos. Ningún checkbox preseleccionado.
3. **Reservar y drenar.** En control transaccional, revalidar versiones, permiso y preservaciones; adquirir exclusión por copia y por contenido/generación compartido. Coordinar restauradores, lectores RAT04-01, creadores de copias/derivados, tareas de custodia y ejecutores. Poner disponibilidad en `BLOQUEADA_DESTRUCCION`; cerrar admisión y drenar lecturas ya concedidas. Ruta privilegiada relevante sin barrera impide comenzar.
4. **Despachar por copia.** Persistir intención durable de un paso con ID estable, destino exacto, versión y token de cerca. Revalidar autoridad/generación antes del despacho. Adaptador permite sólo destinos del plan y operaciones condicionales sobre esa versión; sin comodines o borrado recursivo de carpetas/namespace. El inicio de una acción irreversible queda identificado. No existe atomicidad ficticia entre Firestore y otro almacenamiento.
5. **Verificar.** Obtener evidencia autenticada del resultado sobre esa generación: desaparición del contenido seleccionado y tratamiento de versiones/réplicas identificadas, estado de preservaciones y ausencia de afectación a activas. Una aceptación de petición no es verificación final. Registrar recibo, resultado por copia, bitácora mínima y avance en una misma transacción administrativa. Un fallo de este commit tras borrar deja intención incierta recuperable, no autoriza repetir a ciegas.
6. **Reanudar/conciliar.** Cursor es sólo un índice, la fuente de verdad son los pasos y recibos únicos por copia/generación. Tras reiniciar, reconciliar primero los despachados sin resultado; no asumir que no se ejecutaron. Un nuevo trabajador no cambia plan ni copia, sólo el arrendamiento. Si la autorización se revocó, suspender nuevos despachos. Registrar fielmente una respuesta ya emitida no concede permiso para continuar destruyendo.
7. **Cerrar.** Verificación de cobertura completa contra el plan y catálogo cercado. Sólo finalizar si todas las copias seleccionadas y sus derivados/versiones identificados tienen resultado comprobado, las preservaciones siguen válidas y no quedan acciones inciertas. Conservar tombstones/recibos/cercas necesarios para evitar recreación o replay. No liberar plaza de ciclo: ese efecto pertenecía al retiro completado, no a este trabajo.

### 6.2 Estado del trabajo

| Origen → destino | Condición / efecto |
| --- | --- |
| `PREPARANDO` → `BLOQUEADO` o `LISTO_PARA_AUTORIZAR` | Censo/políticas/preservaciones incompletos bloquean; sólo el completo se sella. Un plan sellado no se edita. |
| `LISTO_PARA_AUTORIZAR` → `AUTORIZADO` | Selección, hash, motivo, confirmación y autoridad válidos. |
| `AUTORIZADO` → `DRENANDO` → `EN_EJECUCION` | Cercas, versiones y preservaciones válidas; no quedan lecturas/adaptadores incompatibles en vuelo. |
| `EN_EJECUCION` → `INTERRUMPIDO` | Fallo antes de despacho o fallo conocido sin efecto. Conserva plan/recibos y barreras sobre objetivos en proceso. |
| `EN_EJECUCION` → `REQUIERE_CONCILIACION` | Puede haberse destruido contenido sin recibo concluyente. No libera reserva por tiempo, reinicio o error. |
| Estado no terminal → `SUSPENDIDO_AUTORIZACION` | Revocación/expiración; no nuevos efectos destructivos. Los ya despachados se investigan, no se niegan retroactivamente. |
| Estado previo al primer despacho → `INVALIDADO` / `CANCELADO_SIN_EFECTOS` | Cambio material o cancelación válida. Liberar reservas sólo si se prueba ausencia de operación irreversible/en vuelo. |
| Estado parcial → `BLOQUEADO_PARCIAL` | Cambio de generación, nueva copia, preservación perdida o imposibilidad de continuar. Enumerar qué se destruyó, qué queda y qué se desconoce. No restauración automática ni falsa reversión. |
| `INTERRUMPIDO` / `REQUIERE_CONCILIACION` / `SUSPENDIDO_AUTORIZACION` → `EN_EJECUCION` | Mismo trabajo/plan; conciliación suficiente y nueva autorización si procede, sin duplicar pasos. Si cambió el alcance, conservar el parcial y preparar otro plan para el remanente. |
| `EN_EJECUCION` → `VERIFICANDO` → `COMPLETADO_VERIFICADO` | Cobertura, recibos y preservaciones completos. Cualquier copia incierta o remanente seleccionada impide el cierre. |

Estados por copia: `PENDIENTE` → `RESERVADA` → `DESPACHADA` → `DESTRUCCION_REPORTADA` → `DESTRUIDA_VERIFICADA`. Ramas: `FALLO_SIN_EFECTO`, `RESULTADO_INCIERTO`, `BLOQUEADA_CAMBIO` o `PRESERVADA_FUERA_DE_SELECCION`. Esta última no cuenta como destruida. La comprobación independiente puede establecer `AUSENCIA_PREVIA_VERIFICADA`: satisface ausencia del objetivo sólo con prueba suficiente, pero no atribuye su borrado a este trabajo. No hay transición `RESULTADO_INCIERTO` → destruida por expiración.

`COMPLETADO_VERIFICADO` significa **el alcance explícito de copias seleccionado**, mostrado como tal. Si existen copias preservadas/excluidas, indicar «Copias seleccionadas destruidas; contenido conservado en N copias». Para declarar «destrucción completa del contenido», además se necesita censo completo de todas sus copias bajo control de SPAI, ninguna restante ni incierta, y evidencia del medio para cada una. Un proveedor no verificable impide esa afirmación.

## 7. Carreras, fallos y protección de generaciones

| Situación | Resultado exigido por el diseño |
| --- | --- |
| Restauración gana antes de la reserva destructiva | Cambia estado/revisión de la generación y el plan queda obsoleto. El trabajo anterior no toca `asignaciones/{id}` ni el archivo actualizado. Una futura limpieza de la copia ya restaurada exige otro plan explícito. |
| Destrucción gana la reserva | Restaurar desde esa copia se rechaza con impedimento visible antes de escribir activas. Si la política conserva otra copia, sólo podrá usarse por una ruta autorizada independiente y coordinada; no se elude la reserva. |
| Nueva baja de la misma asignación | Nueva generación y nueva copia. Ni mismo ID Moodle ni misma ruta autorizan a la tarea antigua a borrarlas. Adaptador condicional y comprobación del estado vigente, incluso en respuesta tardía. |
| Dos ejecutores / arrendamiento vencido | Un paso durable único; token monotónico de cerca. La expiración permite recuperar la coordinación, no redisparar un delete incierto. Trabajador antiguo no puede actuar sobre otra versión. Si el medio no permite esto, no habilitar su adaptador. |
| Revocación concurrente | Comprobación y despacho compiten con la revisión de autorización. Si gana revocación, no se despacha. Si el efecto ya fue despachado válidamente, puede ser irreversible: se registra el resultado y se detiene lo siguiente. No prometer cancelar bytes enviados a otro sistema. |
| Respuesta perdida tras borrar | Consultar recibo estable y evidencia del destino. No crear otra operación. Sólo se admite un reintento físico si el adaptador prueba que no hubo efecto o garantiza identidad/versionado/idempotencia exactos; nunca borrar «lo que ahora haya en esa ruta». |
| Objeto reemplazado, hash distinto o nuevo derivado | Antes del despacho: invalidar. Tras efectos parciales: bloquear lo restante, preservar recibos y comunicar parcialidad. No actualizar el plan ni ampliar automáticamente la autorización. |
| Paquete modificado para separar un miembro | No sobrescribirlo. Crear/verificar derivado independiente antes de sellar otro plan. El original queda identificado hasta su destrucción comprobada. |
| Fallo de preservación / dos trabajos consumen la última copia | Reserva compartida de preservación impide destruirla. Si deja de estar accesible antes del despacho, bloquear; si se detecta tras un efecto, incidencia y resultado parcial, nunca éxito total. |
| Seguimiento pendiente sin destino administrativo seguro | Bloquear la copia afectada hasta definir qué datos mínimos permiten continuar el seguimiento. Destrucción no resuelve ni cancela una solicitud de ID, matrícula o retiro Moodle. |

Las barreras se integrarán en los escritores reales del catálogo de copias, restauración individual, consultas paginadas, creación de derivados, reintentos/trabajadores, restauración de respaldos y utilidades privilegiadas. Un lease local no prueba que todos los escritores respeten la cerca. Las protecciones existentes de R02/D1, último histórico y máximo dos no cambian.

## 8. Consulta privada temporal y caches

El `expiresAt` registrado por RAT04-01 sigue siendo `min(openedAt + 5 días, retiredAt + 60 días)`. Destruir, fallar o cancelar no amplía ni reinicia la ventana, ni crea una nueva al volver a entrar.

Protocolo propuesto: autorización de destrucción → reserva/cambio de `accessEpoch` → denegar aperturas y páginas nuevas → invalidar vistas/cachés controlados → esperar cierre de permisos de lectura en vuelo → despachar destrucción. El lector deberá comprobar cerca, versión y permiso antes y después de leer, y antes de entregar la proyección. Un ticket de lectura es corto, no renovable tras la reserva, y no equivale al derecho de cinco días. La expiración de un ticket sólo sirve para drenar lecturas; no cancela trabajos destructivos inciertos.

La implementación actual revalida autorización/plazo y retira filas mediante sondeo cada 4 s (límite de fallo 6,5 s), pero **no prueba todavía coordinación con destrucción**. Habrá que integrar la cerca y no despachar mientras queden lectores válidos. En UI, vaciar datos y mostrar «Consulta cerrada por destrucción autorizada», no «Ciclo vacío». Al cancelar sin efectos, sólo permitir continuar con autorización vigente y vencimiento original; si expiró, permanece cerrada.

No servir el paquete ni crear URLs de descarga. Si otro custodio usa enlaces/cachés, su revocabilidad y drenaje son requisitos de su adaptador. Un enlace todavía válido o réplica servible bloquea la verificación completa. El diseño puede impedir lecturas futuras y retirar la vista controlada, **no borrar una captura de pantalla o datos ya recibidos en un equipo ajeno**. Documentar ese límite sin prometer revocación retroactiva de información.

## 9. Custodia y nivel de prueba

| Medio / capacidad por concretar | Qué hace falta comprobar antes de habilitarlo |
| --- | --- |
| Archivo local del ensayo | Directorio privado canónico, archivo/versionado inmutable, exclusión de sustituciones y enlaces, inventario de duplicados/temporales y constancia de ausencia. `unlink` sólo acredita ausencia del objeto lógico comprobado; no sanitización física del disco. |
| Documento de base de datos | Borrado condicional de ruta/revisión exacta y lectura autorizada posterior. Revisar subcolecciones, exportaciones, réplica/recuperación diferida del proveedor. No afirmar que desapareció una copia exportada por borrar un documento. |
| Almacenamiento versionado/remoto | Identidad del proveedor, objetos/versiones, réplicas, borrado diferido, retenciones/bloqueos, permisos de enumerar y destruir, consistencia de lecturas, recibos y verificación. Nada de esto está acreditado por la demo. |
| Respaldo inmutable o réplica no eliminable | Registrar copia remanente, restricción y fecha/capacidad de verificación; no eludir controles ni cerrar destrucción total. Decidir custodia adecuada antes de prometer un plazo de destrucción. |
| Cifrado / llaves | No usar destrucción de llave como atajo. Exigir cobertura exclusiva del contenido, todas las réplicas/backups de llaves y validación del método; llave compartida bloquea por daño a datos ajenos. No se elige ese mecanismo en esta entrega. |

Una respuesta «aceptado», una fila desaparecida, un 404 por permisos o la falta de acuse no prueban la eliminación. La verificación debe identificar cuenta/namespace/objeto/versiones, acreditar acceso suficiente y salud del medio, distinguir ausencia de imposibilidad de lectura y conservar el recibo del adaptador. El contrato debe describir exactamente qué prueba lógica/física permite el custodio. Hasta definirlo, estado `CUSTODIA_NO_ADMITIDA` para ejecución real y `ENSAYO_LOCAL` para futuros ensayos autorizados.

## 10. Evidencia mínima y privacidad

Conservar fuera del contenido: `destructionJobId`, `operationId`, referencias opacas de copia/generación, planHash, autorización/actor y ejecutor, fecha de servidor, motivo, método/nivel de verificación, resultado por copia, IDs/huellas de constancias y relaciones con el retiro/baja originales. Identificar quién autorizó y quién comprobó, sin reasignar el actor histórico al usuario que consulta.

Bitácora general recibe un resumen mínimo; detalle de selección/ubicación/comprobantes exige permiso privado. No duplicar snapshot, matrículas, correos, contenidos de cursos, paquete, tokens ni datos sensibles del proveedor en Bitácora. Motivo y comprobante no son campos para adjuntar una copia del contenido: validación/advertencia y acceso restringido. Los hashes tampoco se publican como mecanismo de descubrimiento.

El manifiesto original se conserva inmutable **durante el procedimiento**; si él mismo contiene datos que forman parte del objetivo final, inventariarlo como copia con su propia autorización y conservar después un certificado administrativo reducido (huella, IDs opacos, resultado). No guardar otro manifiesto íntegro encubierto en el certificado. Registros de evidencia/aceptación originales protegidos no se reescriben con esta entrega: si contienen contenido sujeto a destrucción futura, requieren una decisión explícita de custodia/tratamiento y no pueden ignorarse al afirmar totalidad.

No borrar solicitudes/seguimientos necesarios para operar ni completar automáticamente pendientes R03. Mantener marcadores administrativos de ciclo retirado que impiden recreación. Los datos activos restaurados no son un destino de este ejecutor; un intento de destruirlos sería otra operación fuera de RAT04-03. La retención y acceso de certificados administrativos mínimos se decidirán separadamente, sin restablecer por inferencia cinco años ni 90/60 como plazo universal.

## 11. Decisiones pendientes concretas y bloque que habilitan

No están pendientes la autoridad de destrucción anticipada, los 90/60 días, la separación de individuales ni RAT04-01/02. Las siguientes decisiones son de concreción técnica/custodia, no nuevas ratificaciones de esas reglas:

| ID | Falta decidir / propuesta segura mientras tanto | Responsable / condición para resolver |
| --- | --- | --- |
| DC-01 | **Decidido:** Sistemas, con auxiliares suplentes; Firebase del proyecto SPAI. Firestore y bucket declarado identificados desde configuración. | Pendiente comprobación técnica de recursos existentes y permisos. No pedir nombres de objetos/versiones manuales ni configurar otro almacenamiento. |
| DC-02 | Adaptador Firestore con recurso, generación lógica, updateTime, transacción condicionada, recibo y verificación implementado localmente. Versiones, réplicas, PITR, backups, holds y objetos Storage reales no comprobados. | Hace falta acceso autorizado de sólo lectura a metadatos de Firestore/Storage y evidencia del escritor de derivados. Hasta entonces no certificar destrucción de todas las copias ni borrar marcadores como si fueran archivos. |
| DC-03 | Claves finales de delegación y quién puede concederlas, ámbitos/validez y eventual separación institucional de funciones. Propuesta de sección 4 no amplía ninguna delegación existente. | Seguridad/propietaria: correspondencia explícita con R01 y roles aprobados. Antes del primer uso debe existir concesión específica comprobable. |
| DC-04 | **Decidido para Bitácora:** autor, fecha, acción, identificador, resultado verificable; 10 meses desde el evento; sin contenido eliminado. Sustituye 24 meses. | Checkpoints históricos y evidencia protegida existentes siguen conservados; su identificación, dependencia y autorización específica no se infieren de la eliminación del padre. |
| DC-05 | Ubicación y ruta compatible de recuperación de individuales separados del paquete; cobertura de dependencias y acceso después del retiro. | Diseño local: artefacto independiente verificable y uso seguro, respetando histórico de sólo lectura. Sin ello se bloquea la rama de preservación, no se pierde el plazo individual. |

**Orden posterior recomendado, no autorizado aquí:** (1) registro/censo y previsualización no destructiva; (2) autorización, reservas/generaciones y coordinación con restauración/consulta; (3) adaptador exclusivamente simulado con resultados confirmados/fallidos/inciertos y recibos; (4) pruebas dirigidas planeadas; (5) revisión de UI y cierre del bloque local. Adaptadores institucionales, scheduler destructivo y producción requieren trabajo y autorización separados. No se trasladan a «infraestructura» funciones locales aún por construir.

## 12. Trazabilidad y validación de esta entrega

| Diseño | Requisitos existentes | Pruebas planeadas relacionadas |
| --- | --- | --- |
| Inventario, identidad, copias y resultados honestos (§2, 5, 9) | C04/C05; R04-17/18/19/20/34/37/48/50 | DCOPY-01–07, 32–37 |
| Plazos y anticipación por miembro (§3) | RAT04-03; R04-36/37/49/50 | DCOPY-08–15 |
| Autoridad/privacidad (§4, 5, 10) | C01/C04/C09; R04-03/06/37/43/48 | DCOPY-16–20, 38–40 |
| Reanudación, generaciones y evidencia (§5–7) | C04/C05/C08; R04-08/09/12/15/28–35/48/50 | DCOPY-21–31, 41–43 |
| Consulta privada y aislamiento (§8) | RAT04-01/02; R04-25/27/45/46 | DCOPY-44–48 |
| Custodia y pendientes (§9–11) | C05; R04-19/20/21/37/49/50; balance C01/P01 | DCOPY-03–07, 32–37, 49–50 |

La [matriz de casos DCOPY](E2-R04-RAT04-03-PRUEBAS-PLANEADAS.md) es un plan de **50 casos NO EJECUTADOS**, no cincuenta PASS ni cincuenta nuevos requisitos R04. Las evidencias previas y sus autores no cambian. No se probaron almacenamiento, interfaz, autorización ni destrucción durante esta entrega; sólo se revisó consistencia documental. No se habilitó ninguna acción ni se declara cierre local/global o preparación para producción.

Control documental realizado: 50 IDs DCOPY únicos y completos; 53 IDs R04 únicos conservados en la sección vigente; destinos de enlaces locales existentes en los ocho documentos de esta entrega; diff sin errores de formato. No se validaron por ello las pruebas enlazadas ni sus anclas de interfaz. Las guías de contratos utilizadas ayudaron a separar precondiciones, autorización, efectos, incertidumbre y evidencia; no se instaló ni se conectó Postman ni otro servicio.

## 13. Ampliación posterior: persistencia local exclusivamente simulada

El encargo posterior del 10/11/2026 implementó la persistencia/reanudación en una candidata separada: [informe PERSIST](E2-R04-RAT04-03-PERSISTENCIA-LOCAL-2026-11-10.md), SHA `388d967c07a7c75752e73d340f9678fd7dd6fcbf`, 17 casos dirigidos PASS. Usa SQLite local y procesos independientes; los efectos y sus comprobantes siguen siendo ficticios, sin adaptadores de borrado. La base documental `1315ffa0b72cb09620136ef0c71ba8cb83168ab4` y la UI aceptada de `521b9314082b` no fueron sustituidas.

Esta ampliación realiza localmente los controles de §§5–7: manifiesto original persistido, intención/resultado separados, autoridad vigente distinta del registro original, nueva autorización del mismo plan, reserva durable, cerca obsoleta rechazada y resultado incierto tras reinicio. No cambia los contratos ni valida IAM, custodia, apagado eléctrico/disco o transacciones distribuidas. Los pendientes DC-01–05 y la integración operativa siguen abiertos; §8 sólo recibe prueba de marcadores de lectores, no integración de pestañas/archivos reales. La autorización de esta entrega no habilita destrucción, cancelaciones o retiro operativo en demos.
