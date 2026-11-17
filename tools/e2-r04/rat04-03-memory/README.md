# RAT04-03 — Laboratorio de ejecución y verificación EN MEMORIA

Alcance aprobado: almacenamiento y actores ficticios; sin archivos de contenido, Firebase, Storage, red, puertos ni adaptadores intercambiables. El evaluador de `../rat04-03-evaluator/` se conserva sin cambios y sin capacidad destructiva. No se importan servicios de SPAI ni se habilita destrucción operativa.

## Selección previa de cobertura

Se reutiliza la evidencia del evaluador en `docs/evidence/rat04-03-evaluator/run-20261110-local`, SHA `8f01b44a884bb8cd7c2d12ec1f7beeda92642fdb`. No se repite su suite completa.

- Casos antes parciales que pueden completarse **en su alcance de modelo local**: 10, 13, 16, 17, 18, 24, 28, 30, 31, 42, 50. Los casos 05/19/36/44/48 admiten ampliación simulada pero conservan UI o capacidades reales pendientes. 02/03/07/09/14 no requieren repetición general.
- Casos antes sin ejecutar que admiten pruebas del modelo: 15, 21–27, 29, 32–35, 37, 39–41, 46 y 47. Los casos que involucran verificación de almacenamiento o UI no se convierten en PASS de infraestructura.
- 20 (Rules/accesos desplegados), 38 (evento/detalle en interfaz), 43 (fallo de refresco desde interfaz) y 45 (pestaña/caché/URL real) permanecen sin ejecutar. No se intenta sustituirlos con una función pura.

Los resultados se separarán por ID en tres columnas: evaluador previo, ejecutor/verificador simulado y pendiente fuera del laboratorio. No se sumarán ejecuciones como requisitos cerrados.

## Semántica de aislamiento

Una operación atómica es una sección síncrona en un único proceso JavaScript compartido por dos trabajadores. Las carreras se fuerzan con turnos/intercalados controlados y tokens de cerca. Esto prueba el modelo, **no transacciones distribuidas ni leases desplegados**.

Reiniciar un trabajador o reconstruir el laboratorio desde un checkpoint clonado **en memoria** conserva el trabajo. No acredita persistencia después de apagar el proceso/equipo. El checkpoint con contenido nunca se escribe como evidencia; las salidas sólo proyectan identidades, huellas, estados y constancias mínimas.

La autorización permite reservar y cerrar la admisión de la consulta temporal, sin cambiar sus fechas. El evaluador original sigue bloqueando una consulta abierta. El ejecutor admite preparar un trabajo DRENANDO cuando ésa es la única causa, y sólo proyecta la consulta como cerrada después de adquirir su barrera y drenar todos sus tickets. No hay excepción a sus permisos, retención o generaciones.

**SIMULADA** identifica toda constancia. No tiene valor de certificado real. R04 permanece abierto.

## Ejecución reproducible

```powershell
node tools/e2-r04/rat04-03-memory/cli.mjs --test
node tools/e2-r04/rat04-03-memory/cli.mjs --example
node tools/e2-r04/rat04-03-memory/cli.mjs --test --record run-NOMBRE-NUEVO
```

El registro exige un SHA de código con árbol limpio y crea una carpeta nueva exclusivamente; nunca reemplaza una ejecución anterior. El CLI sólo lee Git, código y evidencia previa y escribe nuevos informes. `memory-lab.mjs` no importa I/O: su única dependencia es el evaluador puro. Las pruebas no cargan aplicación, emuladores ni trabajadores reales.

`MemoryLab` contiene el catálogo ficticio, objetos RAM, manifiestos sellados, reservas por ejemplar y miembro, cerca de trabajador, intenciones, pruebas del proveedor ficticio y constancias mínimas. `prepare/reserve/claim/step/verify/close` revalidan el alcance correspondiente. `inject` acepta únicamente fallos enumerados del arnés; no acepta una función de adaptador, ruta, endpoint o modo real. `job` devuelve una proyección clonada y congelada.

## Límites deliberados

- La identidad del actor es un contexto de fixture, no Authentication. El auxiliar recibe explícitamente delegaciones ficticias separadas de destrucción y detalle; un resumen no concede ninguna de ellas.
- El reloj es controlado. Un lease vencido no libera reservas ni permite repetir un resultado incierto. Un cambio del catálogo invalida el plan completo; tras efectos, queda bloqueado parcialmente. Se evita inventar una nueva selección.
- Después de revocar se suspenden nuevos pasos. Cambiar de operador requerirá implementar una constancia nueva sobre el mismo manifiesto: este bloque no concede esa continuación. Consultar el recibo histórico por otro actor vigente y autorizado sí se ensaya.
- El arnés de restauración comprueba la barrera en RAM; no reemplaza ni vuelve a validar la restauración real R04 aceptada. Las consultas son tickets RAM sin DOM, navegador, cachés ni URL de descarga.
- No se valida persistencia durable, proceso distribuido, custodia institucional, Rules, autenticación desplegada, borrado físico ni versiones/retenedores reales. No se habilitan funciones de aplicación ni un ejecutor operativo.
