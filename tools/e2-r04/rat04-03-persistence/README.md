# RAT04-03 · Persistencia y reanudación local SIMULADA

Laboratorio aislado, sin servidor HTTP ni puertos. No incorpora adaptadores de eliminación, Firebase, Storage, Authentication, correo o Moodle. No puede convertir la simulación en borrado operativo. Los objetos ficticios sólo tienen identidad, generación, huella y un indicador `present`; ni siquiera sus filas se eliminan.

Base documental conservada: `1315ffa0b72cb09620136ef0c71ba8cb83168ab4`. No modifica el evaluador puro, el simulador RAM ni la aplicación aceptada `dcopy-ui-local-521b9314082b`. Esta carpeta no se integra en las demos.

## Reproducir

Requiere Node con `node:sqlite`; comprobado con **Node 24.22.1 / SQLite 3.53.4**, Windows. Sólo biblioteca estándar y módulos del repositorio: no instalar dependencias ni arrancar emuladores.

```powershell
node tools/e2-r04/rat04-03-persistence/test.mjs
# Para registrar evidencia: árbol limpio y nombre NUEVO, sin sobrescribir ejecuciones:
node tools/e2-r04/rat04-03-persistence/test.mjs --record run-NOMBRE-NUEVO
```

El comando obtiene SHA/rama/estado desde Git, no desde variables de entorno. Cada ejecución crea un namespace UUID y bases propias en `.local/rat04-03-persistence/fixture-UUID/fixture-CASO/control-simulado.sqlite`. No acepta rutas de destino arbitrarias ni reutiliza fixtures existentes. Los archivos locales quedan conservados e ignorados por Git. Sólo `--record` escribe evidencia nueva en `docs/evidence/rat04-03-persistence/run-NOMBRE-NUEVO/`.

## Persistencia y límites de transacción

`store.mjs` usa SQLite en disco, WAL, `synchronous=FULL`, transacciones `BEGIN IMMEDIATE` y espera acotada ante bloqueo. Guarda:

- Control: manifiesto original y huella, selección, autorizaciones y sus snapshots, actor original, identidades/generaciones, barreras, token de cerca, pasos, avance, auditoría y constancia final.
- Objetos **ficticios**: identidad, generación, huella, presencia simulada y contador de efectos simulados.
- Comprobantes **ficticios** del proveedor, estables por intento.

Fases con commits separados: **intención durable → efecto/comprobante simulado → registro de respuesta → verificación → cierre**. El efecto y su comprobante pertenecen al proveedor simulado; registrarlos juntos en esta base no demuestra atomicidad con ningún proveedor externo. Un fallo entre fases conserva la intención y exige comprobar el resultado. Cursor o tiempo no sustituyen los recibos por copia.

`worker.mjs` es un proceso de prueba desechable, sólo IPC. El arnés termina exclusivamente esos hijos mediante `SIGKILL`, observa su salida, abre otro PID y lee la misma base. No importa checkpoints RAM ni vuelve a preparar el trabajo. El reloj de contrato se controla desde el fixture; la terminación/reapertura de procesos es real. Esto **no prueba apagado eléctrico, pérdida/corrupción de disco, reinicio del equipo ni consistencia distribuida**.

## Autoridad, cerca e incertidumbre

- La autorización guardada no es permiso perpetuo. Cada paso compara la autoridad/delegación actual, su vigencia, ámbitos, versión/selección, manifiesto, catálogo y generaciones. Una autorización inválida suspende; un cambio material invalida el plan sin sustituirlo.
- Cambiar operador requiere una nueva autorización explícita, con motivo y confirmación, vinculada a la misma huella y copias. Conserva actor/autorización originales y revoca el token anterior.
- Las identidades/grants son exclusivamente fixtures confiables controlados por el arnés. **No son autenticación real ni una nueva API autorizada por cliente**. `inject` es un control de laboratorio con operaciones enumeradas, sin rutas/SQL/código/adaptadores arbitrarios.
- Dos procesos compiten mediante transacciones por un token monotónico. El ejecutor con token vencido no puede despachar, registrar ni verificar. Expirar su lease sólo permite recuperar coordinación; no libera una incertidumbre ni vuelve a despacharla.
- Una respuesta válida ya emitida puede registrarse después de revocar al actor; eso no concede verificar, cerrar ni ejecutar otra copia. La comprobación actual se exige para continuar.
- Sin comprobante suficiente: `RESULTADO_INCIERTO` / `REQUIERE_CONCILIACION`, barrera conservada. Sin resultado concluyente de todas las seleccionadas, no existe constancia final.
- Un fallo **probado sin efecto** admite otro intento explícito, con la misma identidad/generación y precondiciones vigentes. No hay scheduler de reintento automático.
- El cierre concluyente libera sólo las reservas propias; conserva marcadores de ausencia, identidades de intención y recibos para impedir replay. Las copias independientes preservadas siguen disponibles. Una incertidumbre, revocación o vencimiento no libera la reserva.

La constancia dice **SIMULADA**, `realDestructionCertificate=false` y `destructionOfAllContent=false`: comprobar las seleccionadas no equivale a destruir contenido conservado en otras copias.

## Cobertura y exclusiones

17 casos dirigidos `PERSIST-01`–`17`, vinculados a los DCOPY originales, no 17 nuevos requisitos. Prueban reinicios en fases críticas, respuesta perdida, dos procesos, cerca obsoleta, revocación y nueva autoridad, cambios de generación/contenido/versión, preservaciones, lectores en vuelo y fallo inducido del commit. Las variantes de restauración/consulta son marcadores de fixture: no reejecutan ni integran los comandos académicos de SPAI.

No se amplía a cancelación administrativa, apertura del flujo a operadores reales, escrituras cliente/Rules nuevas, interfaz ni infraestructura. La base local no tiene una política institucional de custodia/backup ni acredita resistencia frente a un administrador que manipule su archivo. Antes de una integración autorizada faltan autenticación de servicio, protección del control, inventario real, todas las rutas/lectores, revocación coordinada y contratos verificables del custodio. El diagnóstico BFCache y sus dos subcasos pendientes quedan intactos.

**R04 permanece abierto. Sin borrado real, conexiones, push, merge, despliegues o cambios en demos.**
