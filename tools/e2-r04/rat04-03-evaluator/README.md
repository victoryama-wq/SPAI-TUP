# RAT04-03 — Evaluador offline, sin capacidad destructiva

Implementa solamente la evaluación de condiciones de [RAT04-03](../../../docs/E2-R04-RAT04-03-DESTRUCCION-POR-COPIA.md). No implementa sus comandos de autorización, ejecución, reserva, reanudación o cierre. El [plan DCOPY](../../../docs/E2-R04-RAT04-03-PRUEBAS-PLANEADAS.md) conserva sus 50 IDs.

## Ejecutar en la candidata separada

Desde la raíz del worktree `SPAI-TUP-R04-RAT04-03-EVALUADOR`:

```powershell
node tools/e2-r04/rat04-03-evaluator/cli.mjs --test
node tools/e2-r04/rat04-03-evaluator/cli.mjs --example
```

Para conservar NUEVOS informes, usar un nombre de ejecución que no exista:

```powershell
node tools/e2-r04/rat04-03-evaluator/cli.mjs --test --record run-mi-verificacion
```

Sólo este último comando crea archivos, bajo `docs/evidence/rat04-03-evaluator/run-mi-verificacion/`. Si ya existe el directorio, falla sin reemplazarlo. No acepta rutas arbitrarias, direcciones de servicios, paquetes reales o parámetros de borrado. No se inicia ningún puerto, emulador ni trabajador. Requiere Node con ESM y `structuredClone`; no necesita instalar dependencias. No compila ni prueba la aplicación Angular.

## Fronteras del código

| Archivo | Capacidad |
| --- | --- |
| `evaluator.mjs` | Función pura `evaluateSimulation(input)`; único import: `node:crypto`. No reloj de sistema, I/O, credenciales, Firestore, Storage ni adaptador. Devuelve manifiesto congelado en memoria. |
| `fixtures.mjs` | Construye exclusivamente objetos ficticios con namespace `fixture:rat04-03`, reloj controlado y declaraciones simuladas. |
| `cases.mjs` | Aserciones dirigidas a condiciones del plan DCOPY. Compara entrada antes/después por estructura y huella. No ejecuta borrados, ni siquiera simulados sobre un almacén. |
| `cli.mjs` | Lee procedencia de Git local y Node. Imprime resultados; opcionalmente crea informes nuevos de forma exclusiva. No inicia servicios ni invoca comandos de red. |

No existe `dryRun=false`, adaptador inyectable, endpoint destructivo o interruptor de ejecución. La simulación no tiene un camino oculto hacia el borrado. La candidata conserva código histórico de otras entregas; **nada de ese código es importado o invocado por esta herramienta**.

## Contrato de entrada v1

- `mode=SIMULATION_ONLY`, `environment=FICTIONAL`, `namespace=fixture:…`, `now` UTC explícito. Una entrada de otro entorno se rechaza.
- `inventory`: páginas enlazadas desde `START` hasta `next=null`, sin bucles, cursores duplicados, páginas omitidas o conteos inconsistentes. Revisión de censo y cobertura declarada para versiones, réplicas, respaldos, temporales, referencias inversas y subcolecciones. **Recorre páginas ficticias; no descubre datos de una BD**.
- Por ejemplar: ID estable, esquema, tipo, ubicación opaca ficticia, generaciones de contenido/física, revisión, huella SHA-256, tamaño, esquema de contenido, referencia/fecha/huella observada de verificación y custodia. La huella observada es un hecho del fixture: no una lectura actual de un archivo real.
- `members`, `primarySubjectId`, `derivedFrom`/`replicaOf`: identidad estructurada y generaciones de asignación/ciclo. La fuente conserva estados y versiones actuales; restauración o generación nueva invalidan el archivo antiguo.
- `policyRef` debe concordar con la fuente contractual. Políticas soportadas: asignación recuperable 90 días desde `deletedAt`, ciclo retirado 60 desde `retiredAt` de retiro completado. Fecha del fichero no interviene; política o fecha desconocida impide elegibilidad. No asume un plazo para copias legadas.
- `principals`, `delegations`, `authorizations`: **catálogo de fixtures, no autenticación real**. La autorización se vincula al principal de sesión ficticio, selección exacta, revisión, generaciones, huellas, motivo y confirmación explícitos. Auxiliar necesita capacidad específica vigente y ámbito de todos los miembros. No se otorgan permisos SPAI ni se escribe un recibo.
- `followups`, `consultations`, `pendingOutcome`, `reservedByOther`: hechos explícitos del snapshot. Se conserva el seguimiento independiente; destino desconocido bloquea. Una consulta vigente/ticket en vuelo bloquea hasta drenaje futuro. Falta de acuse sigue incierta aunque avance el reloj. La herramienta no cambia esos estados.

Los IDs de custodio/ubicación y las capacidades propuestas sólo tienen sentido dentro de estos fixtures. No sustituir este catálogo por peticiones cliente y llamarlo autorización de servidor.

## Resultados y reglas

Cada copia seleccionada devuelve:

- `ELEGIBLE_EN_SIMULACION`: las condiciones declaradas del snapshot pasan. No constituye autorización, reserva ni preparación para producción.
- `BLOQUEADA`: existe una prohibición concreta (selección obsoleta, permiso, restauración, generación, preservación, consulta, incertidumbre, etc.).
- `REQUIERE_INFORMACION`: faltan datos necesarios y no se conoce además una prohibición. Si concurren ambos tipos, prevalece BLOQUEADA y se muestran todas las causas.

Un ámbito no autorizado produce denegación sin inventario ni detalle de copias. Las no seleccionadas se enumeran como conservadas, **no como destruidas ni automáticamente seleccionadas**. No se genera un certificado de destrucción global.

El plazo vencido sólo determina `retention.expired`. Siempre hace falta autorización expresa en el fixture. Para P que contiene A todavía protegida, se exige:

1. A y su generación/versión/huella expresamente incluidas en `earlyMembers`; o
2. I independiente, no seleccionada ni reservada por otro trabajo, íntegra/accesible, con política de acceso compatible, mismos IDs/relaciones/plazo y ruta de recuperación compatible simulada.

Se incluye en el manifiesto la obligación de **reservar I y revalidar toda la decisión antes de una ejecución futura**. Dos evaluaciones sobre snapshots no prueban una reserva transaccional ni la carrera DCOPY-15.

La consulta conserva su ventana `min(firstOpenedAt+5 días, retiredAt+60 días)`. No se amplía, cierra ni cancela aquí. Vencida con lectura aún en vuelo sigue bloqueada. Un lector no coordinado o URL no revocable también bloquea.

El manifiesto incluye inventario, selección, autorización ficticia, plazos de cada miembro, preservaciones, causas, huella, `simulationId` determinista y revalidaciones futuras. `simulationId` **no es** `destructionJobId` ni prueba idempotencia de trabajos persistentes.

## Cobertura honesta

Se ejecutan subconjuntos pertinentes de 28 IDs planeados. Los restantes 22 permanecen NO_EJECUTADO. De los 28, 21 son PARCIALES respecto del caso completo: no se atribuyen pruebas de UI, servidor, Rules, concurrencia, almacenamiento o ejecutor que no existen en este bloque. `results.json` conserva variantes y evidencias; `results.md` relaciona los 50 IDs y sus límites.

No se ejecutan suites anteriores, recorridos humanos ni pruebas de demos. No se modifica R01/R02/R03 ni se declara aceptación nueva de R04.

## Aclaraciones previas de alcance

No se encontró contradicción entre el encargo y las reglas aprobadas. Se mantiene la siguiente distinción:

- «No implementado» en el procedimiento original describe el **procedimiento destructivo**, que sigue sin habilitarse. Ahora existe sólo este evaluador.
- Los casos DCOPY que hablan de destruir, despachar, reservar o revocar lecturas no se convierten en PASS completos al evaluar sus precondiciones.
- Se comprueba una instantánea ficticia. La hora de evaluación controlada no se anuncia como fecha autenticada de servidor; Git/Node y fecha real de ejecución se registran por separado.
- No se implementó UI ni endpoint; por eso no se utilizan emuladores, Postman, túneles o un puerto nuevo. La salida legible es Markdown y la inspeccionable JSON.

## Pendientes separados

**Locales:** catálogo persistido autorizado, censado real de fuentes, comandos administrativos, reservas y barreras atómicas, recibos, concurrencia, drenaje, conciliación durable y ejecutor específico (sólo bajo otro encargo). Todos permanecen fuera de esta herramienta.

**Custodia DC-01–05:** custodio/ubicaciones, método de destrucción y cobertura de réplicas, correspondencia de delegaciones, retención de constancias y ruta independiente de recuperación.

**Infraestructura:** IAM/Rules, lectores privilegiados, almacenamiento/versiones/respaldos reales y verificación de efectos. Ninguno se prueba por fixture ni por un HTTP 403/404.

**R04 permanece abierto.** No hay autorización de destrucción ni de producción.
