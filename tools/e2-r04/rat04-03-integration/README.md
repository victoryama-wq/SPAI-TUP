# RAT04-03 · Integración local persistente

**SIMULACIÓN · SIN BORRADO REAL. R04 abierto.** Esta candidata conecta las rutas y
la interfaz del ensayo SPAI ya existente con `PersistentLab`, sin flujo RAM alternativo.
No activa la destrucción en la aplicación Angular operativa ni añade adaptadores de
archivos, Firestore, Storage o proveedores. El marcador ficticio `present` cambia en
SQLite; no representa la eliminación de contenido real.

Base de código: `388d967c07a7c75752e73d340f9678fd7dd6fcbf`; incluye el registro
posterior `b22c678f622ae333549666f6c248830bdef26dbf` y conserva `1315ffa`.
La aceptación `dcopy-ui-local-521b9314082b` permanece en su versión original.

## Rutas y autoridad

Vista de laboratorio: `/bitacora/recuperacion/ensayo` (también `/`). Reutiliza
`rat04-03-ui/{app.js,index.html,style.css,server.mjs}` y el endpoint `service.mjs`,
que ahora remite a la única implementación persistente. El arranque anterior
`rat04-03-ui/run.mjs` remite al arnés nuevo, sin iniciar ni sustituir 4224.

Todas las rutas de datos son `/api` y verifican el token en Authentication emulado,
la cuenta habilitada y el perfil/delegación actuales en Firestore emulado. El cliente
no puede proporcionar actor, worker, adapter, resultado, lease ni una ruta de destino.
La correspondencia corta de capacidades es la del ensayo aceptado, no nuevas
delegaciones de producción. Los fixtures de este bloque pertenecen sólo a ADM.

| Ruta / acción | Permiso actual exigido | Resultado persistente / límite |
| --- | --- | --- |
| GET session, jobs | SUMMARY, rol y ámbito ADM vigentes | Resumen, estado, avance y código de bloqueo; sin motivo privado, manifiesto o recibo completo. |
| GET catalog, plans; POST prepare | PREPARE + DETAIL | Selección explícita, generación y hash. GET nunca crea ni autoriza trabajos. |
| POST authorize | AUTHORIZE + DETAIL, motivo y confirmación | Selección y concesión, manifiesto, trabajo y recibo HTTP se confirman en la misma transacción local. |
| GET jobs/:id/detail | DETAIL y ámbito | Detalle restringido desde el trabajo original, no otra resolución. |
| POST jobs/:id/execute, resume | AUTHORIZE + DETAIL | Misma huella y versión; autoridad vigente antes de cada paso, barrera/cerca del motor. Incertidumbre impide redisparo. |
| POST jobs/:id/reauthorize | AUTHORIZE + DETAIL, motivo y confirmación | Nueva autorización expresa del mismo manifiesto; conserva actor original. No actualiza generaciones para eludir conflictos. |
| POST jobs/:id/verify | AUTHORIZE + DETAIL | Sólo consulta comprobantes simulados exactos. Sin comprobante queda pendiente; no admite declarar un desenlace arbitrario. |
| GET operations/:operationId | AUTHORIZE + DETAIL | Recibo confirmado o resultado desconocido; no ejecuta la operación. |
| GET jobs/:id/query | QUERY y ámbito | Conserva barrera, plazo y disponibilidad del lector ficticio. No se promueve al lector operativo RAT04-01. |
| Acceso directo Firestore | Rules del laboratorio | Sólo resumen autorizado. Manifiestos, autorizaciones, resultados y constancias privados sin lectura/escritura directa. |
| Archivos de control / respaldo por HTTP | Ninguno | No existe endpoint de descarga; servidor con allowlist de tres assets públicos. |

Sistemas DEMO y Auxiliar delegado tienen las capacidades específicas del ensayo.
Auxiliar consulta sólo SUMMARY. Recuperar asignaciones o EDIT no conceden estas
capacidades. El perfil Preparador no puede autorizar. Otro ámbito no accede a ADM.

## Persistencia y límites

- `.local/rat04-03-persistence/fixture-*/fixture-*/control-simulado.sqlite` contiene
  planes, trabajos, recibos HTTP, eventos, reservas y objetos ficticios. WAL/FULL,
  transacciones locales y cercas del motor original. No se borra al finalizar el arnés.
- Preparar/autorizar se confirma atómicamente sin cambiar el motor anterior. Dos
  procesos no pueden cruzar sus selecciones ni confirmar dos veces el mismo comando.
- Ejecución, acuse, verificación y cierre son pasos distintos. Una intención durable
  sin evidencia permanece incierta después del reinicio. GET no reanuda; verificar
  no vuelve a despachar. No hay trabajador automático ni recuperación por timeout.
- El operationId de cada confirmación conserva identidad y rechaza parámetros distintos.
  La autorización guardada no sustituye el perfil vigente, versión o generación.
- Una confirmación recibida permanece visible ante fallo de refresco. Actualizar listado
  sólo consulta. Tras pérdida de respuesta se consulta el trabajo/recibo; no se presupone éxito.
- El motor persistente, evaluador y ejecutor RAM conservan sus bytes de `388d967`:
  los 17 casos de persistencia se reutilizan, no se presentan como nueva ejecución.
- El reinicio probado es del proceso HTTP/ejecutor sobre la misma base, con los emuladores
  del ensayo aún vivos. No acredita reinicio de equipo, recuperación de Auth/Firestore,
  pérdida de disco, IAM ni transacción distribuida de autorización/despacho.
- Rules ensayadas: `rat04-03-ui/lab.rules`. No es validación de las Rules desplegadas.
  SQLite no es Firestore: las proyecciones privadas de prueba acreditan la política
  del emulador, no protección de archivos frente a un administrador del sistema operativo.
- El catálogo es ficticio, fijo y pequeño; no descubre copias institucionales. La
  integración con los escritores/lectores Angular y Functions operativos sigue sin
  habilitarse. No añadir un adaptador real por consecuencia de estos PASS locales.
- BFCache mantiene sus dos subcasos pendientes. Los scripts históricos de ese
  diagnóstico sólo corresponden al SHA original; no se vuelven a ejecutar aquí.

## Ejecutar

Requiere Node 24.22.1 (SQLite), dependencias ya instaladas en el checkout hermano
`SPAI-TUP-CONTINUIDAD`, JDK 21 local, emulador Firestore 1.22.0 y Edge/Playwright locales.
No instala ni descarga dependencias. Sólo escucha/conecta en loopback.

```powershell
git rev-parse HEAD
git status --short
node tools/e2-r04/rat04-03-integration/run.mjs --test
# Registrar una ejecución nueva requiere SHA limpio y un nombre de evidencia nuevo:
node tools/e2-r04/rat04-03-integration/run.mjs --test --record run-NOMBRE-NUEVO
# Crea una instancia NUEVA para revisión, nunca recarga datos de una demo existente:
node tools/e2-r04/rat04-03-integration/run.mjs --demo
```

La demo independiente usa **4225** y emuladores propios en puertos libres. Si 4225
está ocupado, el arranque falla; no toma ni detiene el proceso existente. No iniciar
otra demo para simular un reinicio: `--demo` prepara otro namespace ficticio. El arnés
de pruebas sí termina realmente el hijo HTTP y reabre la misma base/escenario, sin
seed; registra ambos PID y la huella. Los emuladores de permisos permanecen vivos.

`running.json`, dentro del directorio local del ensayo, identifica origen, proceso,
puertos, namespace y build. La versión se obtiene de Git, no de una variable libre.
Las pruebas guardan sólo trazas sin tokens ni credenciales. Los comandos HTTP y el
navegador real prueban únicamente diferencias de integración; no la aceptación humana.
