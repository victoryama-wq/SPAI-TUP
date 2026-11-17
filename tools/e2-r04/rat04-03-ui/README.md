# RAT04-03 · Rules e interfaz de laboratorio

**Candidata persistente posterior:** la interfaz y las mismas rutas HTTP ahora usan
`../rat04-03-integration/service.mjs`, sin alternativa RAM. `run.mjs` remite al
[arnés de integración](../rat04-03-integration/README.md), Node 24 y demo independiente
4225. Lo que sigue describe la versión histórica aceptada `521b9314082b`, preservada
en su checkout y evidencia; no ejecutar los diagnósticos históricos BFCache contra
esta nueva candidata ni interpretar el nuevo arnés como repetición de esos casos.

**SIMULACIÓN SIN BORRADO REAL.** Candidata aislada, no integración habilitada en la aplicación operativa. No cambia Functions, `firestore.rules` raíz, el evaluador ni el ejecutor RAM anteriores. No añade adaptadores de destrucción. El servidor nuevo usa **ese mismo MemoryLab**, no un sustituto que sólo devuelve respuestas de éxito.

## Contrato y alcance

Casos originales en `docs/E2-R04-RAT04-03-PRUEBAS-PLANEADAS.md`: 20 (vías directas), 38 (privacidad), 43 (confirmación/refresco) y 45 (consulta offline/oculta/caché). La matriz de permisos y §§5/8/10 del procedimiento son la fuente de verdad. Las claves cortas de este laboratorio son una correspondencia explícita, **no delegaciones agregadas a la demo**:

| Clave local | Operación / capacidad contractual |
| --- | --- |
| SUMMARY | VIEW_COPY_DESTRUCTION_SUMMARY; resumen sin ubicación, snapshot, motivo ni comprobante privado |
| DETAIL | VIEW_COPY_DESTRUCTION_EVIDENCE; detalle privado con ámbito vigente |
| PREPARE | PREPARE_COPY_DESTRUCTION; selección sin ejecutar ni autorizar |
| AUTHORIZE | AUTHORIZE_COPY_DESTRUCTION; autorización expresa, solicitar ejecución RAM y verificar/cerrar |
| QUERY | Consulta privada RAT04-01 específica del fixture; no descarga |

Las cuentas ficticias se crean en **Authentication Emulator**. El servidor verifica su token y usuario vigente; lee permisos/ámbito/revisión de Firestore en cada petición. No acepta un actor libre del cliente. AG y AD tienen concesiones específicas; AC sólo resumen; AR sólo recuperación; N sólo EDIT; PREP puede preparar pero no autorizar; OTHER tiene otro ámbito. Ni SUMMARY ni DETAIL conceden AUTHORIZE. No existe ruta para elevar capacidades desde el navegador.

`lab.rules` aplica en un Firestore aislado, no en las demos: sólo permite `get` de resúmenes con autorización vigente y cobertura del ámbito completo. Todas las escrituras cliente y todas las lecturas directas del catálogo, control, manifiestos, autorizaciones, resultados, constancias, paquetes y evidencias están denegadas, incluso a AG. Las proyecciones privadas se obtienen por el comando autorizado; nunca por un enlace al paquete.

## API local exclusiva

- `POST /api/login`: inicio ficticio contra Auth Emulator; token efímero. No es un login de producción.
- `GET /api/session`, `/api/jobs`: autorización vigente de resumen.
- `POST /api/prepare`: PREPARE+DETAIL, selección explícita P/g1. Genera plan sellado. No ejecución.
- `POST /api/authorize`: AUTHORIZE+DETAIL, mismo actor/revisión, plan/hash, operationId, motivo y confirmación expresa. Reintento exacto devuelve el mismo trabajo; parámetros diferentes se rechazan.
- `GET /api/jobs/:id/detail`: DETAIL y ámbito. Motivo, manifiesto y recibo original, no identidad del lector como autor.
- `POST /api/jobs/:id/execute`: AUTHORIZE vigente y misma revisión; el servidor usa identidad técnica `fixture:worker-server`. No acepta destino, adaptador ni fallo del cliente. Sólo cambia un valor RAM.
- `POST /api/jobs/:id/verify`: AUTHORIZE vigente, verificador del modelo; constancia sólo si todas las copias seleccionadas son concluyentes. No reenvía la ejecución.
- `GET /api/jobs/:id/query`: QUERY, barrera/ventana comprobada antes y después. Proyección ficticia, sin paquete.

Los comandos se serializan dentro de este único proceso. Esto **no demuestra** durabilidad, transacción distribuida ni integración con todos los escritores de SPAI. Firestore guarda proyecciones administrativas; el trabajo sigue en RAM. Reiniciar el laboratorio no constituye reanudación durable. Cada trabajo de UI tiene su propio fixture RAM; la exclusión global entre trabajos es evidencia del laboratorio de memoria anterior, no una propiedad adicional demostrada por esta pantalla.

## Interfaz y resultado incierto

Modales de selección, autorización, ejecución y verificación separados. Ninguna selección/confirmación preseleccionada. Constancia identificada SIMULADA. Recibo recibido + fallo de listado conserva confirmación y ofrece únicamente GET para refrescar. Un paso que queda incierto se refleja también en el listado, no mantiene el estado anterior. Un error no produce una constancia completa.

Consulta: respuestas `no-store`, sin paquetes, sin Service Worker ni contenido en local/session storage. Sólo el token efímero usa sessionStorage. `offline`, `visibilitychange`, `pagehide` y retorno `pageshow.persisted` retiran la vista; sondeo cada segundo revalida la consulta. Las solicitudes tardías no reinsertan contenido tras cierre. El arnés distingue evento de ciclo de vida simulado de cambio real de pestaña/BFCache. No promete borrar capturas ni bytes ya recibidos fuera de la vista controlada.

## Reproducir sin descargas

Desde esta candidata, con Node/JDK y dependencias **ya instaladas** en el checkout hermano SPAI-TUP-CONTINUIDAD:

```powershell
& '../SPAI-TUP-CONTINUIDAD/tools/runtime/node-v22.14.0-win-x64/node.exe' tools/e2-r04/rat04-03-ui/run.mjs --test
# Sólo desde un commit limpio; nombre de salida nuevo, sin sobrescribir evidencia:
& '../SPAI-TUP-CONTINUIDAD/tools/runtime/node-v22.14.0-win-x64/node.exe' tools/e2-r04/rat04-03-ui/run.mjs --test --record run-NOMBRE
# Revisión independiente, nunca 4220–4223:
& '../SPAI-TUP-CONTINUIDAD/tools/runtime/node-v22.14.0-win-x64/node.exe' tools/e2-r04/rat04-03-ui/run.mjs --demo
```

`--test` asigna puertos privados libres y detiene sólo sus procesos. `--demo` usa **127.0.0.1:4224**; si está ocupado falla sin sustituir servicios. Proyecto fijo `demo-spai-dcopy-ui`, host fijo loopback. No se importan/exportan demos ni se descargan paquetes. Es necesario permitir conexiones loopback al JDK en Windows; un fallo de arranque no es fallo de Rules.

El arnés conserva traza exacta por petición autenticada reinstalando **las mismas Rules del laboratorio**, sin restablecer datos. Reutiliza el clasificador de R02: diagnóstico genérico sólo aceptado con raíz falsa exacta, ausencia de causa de ejecución, control positivo pertinente y contrato. No borra ni silencia diagnósticos del log. No ejecuta suites R02 ni reabre su cierre.

## Límites que siguen pendientes

### DCOPY-45: navegador real, sin repetir comandos

```powershell
# 4224 debe estar libre; falla sin sustituir un servicio existente.
& '../SPAI-TUP-CONTINUIDAD/tools/runtime/node-v22.14.0-win-x64/node.exe' tools/e2-r04/rat04-03-ui/browser45.mjs
# Evidencia vinculada a HEAD limpio, directorio nuevo:
& '../SPAI-TUP-CONTINUIDAD/tools/runtime/node-v22.14.0-win-x64/node.exe' tools/e2-r04/rat04-03-ui/browser45.mjs --record run-NOMBRE
```

Usa Chrome instalado en Windows, perfil temporal propio y ventana visible. Se conecta por CDP con `noDefaults: true`: no emula foco/visibilidad ni dispara eventos sintéticos. Los puertos aleatorios de depuración y emuladores son internos; la única superficie web es 4224. No abre ni modifica los perfiles personales. Dejar abierta la ventana durante el ensayo.

El fixture Q45 es nuevo, sólo lectura y sin autorización destructiva. No invoca preparación, autorización, confirmación, reserva, ejecución ni verificación. Su servidor rechaza métodos distintos de GET salvo el login ficticio. Compara el estado de copias/trabajos antes y después y registra peticiones sin tokens. Las alteraciones de permiso/plazo son controles privados del proceso sobre Q45, nunca endpoints.

Al ocultar o desconectar se elimina el contenido privado; sólo queda el ID opaco de consulta en memoria. Al volver se muestra validación, se solicita una nueva lectura autorizada y sólo su respuesta vigente repuebla la vista. Cancelar expresamente no reabre la consulta. No se conserva el contenido en almacenamiento del navegador ni se relajan las cabeceras `no-store`.

La evidencia registra `visibilitychange` confiable, `pagehide/pageshow.persisted`, identidad del documento, navegación y motivos `backForwardCacheNotUsed`. Una navegación con documento nuevo —incluida la página de error offline— no cuenta como BFCache: se emite `PENDIENTE_BFCACHE`, aunque no se expongan datos. La salida 0 significa cero aserciones fallidas; no significa cobertura completa de DCOPY-45.

### Diagnóstico acotado de exclusión BFCache

`bfcache-diagnostic.mjs` no repite los seis escenarios de `browser45.mjs`. Compara páginas públicas mínimas y los dos retornos pendientes de SPAI, usando un destino HTTP 200 local entre sitios en vez de `about:blank`. No cambia cabeceras ni aplicación; comprueba los blobs contra `521b9314082be67f3e7b65b2406dcea0c7890751`. Usa puertos internos efímeros, emuladores y perfil propios, cerrados al terminar; no detiene ni sustituye 4224. El laboratorio 4224 debe seguir disponible en la versión de referencia.

```powershell
& '../SPAI-TUP-CONTINUIDAD/tools/runtime/node-v22.14.0-win-x64/node.exe' tools/e2-r04/rat04-03-ui/bfcache-diagnostic.mjs --record run-NUEVO-NOMBRE
```

HEAD limpio y nombre de evidencia no utilizado. No repetir sin una hipótesis nueva: en Chrome 157.0.8103.40 se reprodujo la exclusión por documento y respuesta JS `no-store`, incluso después de corregir el destino de navegación. Las observaciones de controles públicos no aprueban los subcasos de SPAI; ambos permanecen `PENDIENTE_BFCACHE`. Véase `docs/E2-R04-DCOPY-45-DIAGNOSTICO-BFCACHE-2026-11-10.md` para trazas, presión de memoria observada en el control offline y procedimiento de continuación sin debilitar seguridad.

La alternativa única `--edge` usa Edge ya instalado y limita los controles a dos. Exige primero BFCache efectivo **de SPAI con permiso vigente**, antes de ejecutar revocación o desconexión; si no se restaura, registra `PENDIENTE_ENTORNO_REPRODUCIBLE`. Si el contexto se cierra antes, el informe conserva la interrupción y salida 1, sin inventar resultados de la aplicación. La ejecución acotada y su único reintento se conservaron; no continuar buscando navegadores: `docs/E2-R04-DCOPY-45-CIERRE-DIAGNOSTICO-2026-11-10.md`. Los dos subcasos siguen pendientes de entorno reproducible. 4224 conserva `dcopy-ui-local-521b9314082b`; sólo se consultó su versión y no se repitieron sus interacciones ni los seis PASS anteriores.

Integración duradera con la aplicación, cambio autorizado de operador, registro transaccional completo, proveedores, IAM/Storage reales, versiones/réplicas, custodia institucional y verificación de destrucción real. No se conectan servicios externos. No aceptación humana nueva, producción ni cierre R04.
