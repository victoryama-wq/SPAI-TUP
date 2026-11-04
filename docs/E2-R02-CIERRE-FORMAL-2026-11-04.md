# E2-R02 — Cierre formal y registro de aceptación

**Fecha de cierre:** 4 de noviembre de 2026, America/Cancun.  
**Propietaria:** Lizett Mendez.  
**Estado de E2-R02:** **CERRADO funcionalmente y validado técnicamente en entorno local.**  
**Producción:** **PENDIENTE / BLOQUEADA.** Este cierre no autoriza despliegues, conexiones a Firebase real, Moodle, SAEKO ni una migración.

## Declaración de cierre

La propietaria confirma la aceptación funcional previamente registrada de E2-R02 y, en esta fecha, confirma además que el complemento **Eliminar usuario** fue validado de forma separada. Con la evidencia técnica local vinculada, E2-R02 deja de estar pendiente de cierre formal.

Esta declaración no convierte a la propietaria en ejecutora de las pruebas de Rules. La aceptación humana reconoce el recorrido funcional y la evidencia técnica registrada conserva su autoría y alcance propios.

## Evidencia que sustenta el cierre

| Alcance | Resultado aceptado | Evidencia vinculada |
| --- | --- | --- |
| Ciclos, Captura, Especiales, dos ciclos, históricos y renovación aislada | Aceptación humana de escenarios A/B el 29/10/2026 | [ACEPTACION-FUNCIONAL-E2-R02-2026-10-29.txt](ACEPTACION-FUNCIONAL-E2-R02-2026-10-29.txt) |
| Refresco posterior a operación, restricciones de Asignaciones y presentación de Bitácora | Aceptación humana el 30/10/2026 | [ACEPTACION-FUNCIONAL-E2-R02-2026-10-30.txt](ACEPTACION-FUNCIONAL-E2-R02-2026-10-30.txt) y [E2-R02-REFRESCO-2026-10-30.md](E2-R02-REFRESCO-2026-10-30.md) |
| Reglas de seguridad R02 | 23 PASS, 0 FAIL, 0 INCONCLUSIVE_EVALUATOR; código de salida 0 | [E2-R02-CIERRE-RULES-2026-10-30.md](E2-R02-CIERRE-RULES-2026-10-30.md) y [matriz](evidence/r02-rules-close-20261030/MATRIZ.md) |
| Ocho incumplimientos históricos de R02 | Resueltos en el gate local: dos PASS previos y seis diagnósticos de Rules cerrados con controles positivos, negativos y trazas | [matriz de Rules](evidence/r02-rules-close-20261030/MATRIZ.md) |
| Complemento Eliminar usuario | Validación funcional humana separada confirmada el 04/11/2026; evidencia técnica preservada: 2 Rules PASS y 10 comprobaciones Functions | [E2-R02-CIERRE-RULES-2026-10-30.md](E2-R02-CIERRE-RULES-2026-10-30.md) y [E2-R02-COMPLEMENTO-2026-10-23.md](E2-R02-COMPLEMENTO-2026-10-23.md) |

La aplicación aceptada para el cierre de R02 es el SHA **`819e80b3bbcef27279c69608b89f5de8f685ccd0`**, compilación **`r02-refresh-819e80b3bbce`**. La referencia documental y de conservación posterior es la rama `codex/e2-r02-cierre-rules-20261030` en el SHA **`b340a1c905b5942263eaa01510f2420967ec48e5`**. No se confunden ambos identificadores.

## Alcance que queda cerrado

- Transiciones autorizadas, unicidad operativa, concurrencia, versiones, idempotencia y atomicidad del ciclo, conforme a la evidencia local de R02.
- Bloqueo de captura ordinaria fuera de `CAPTURA` y excepción acotada de Especiales.
- Consulta histórica de solo lectura, incluido el selector **CICLO DE CONSULTA** dentro del panel azul, a la derecha de **ESTADO**.
- Límite de dos ciclos, rechazo de eliminar históricos con dependencias y eliminación aislada de un histórico elegible.
- Refresco de Ciclos y Asignaciones después de una operación confirmada, sin recarga manual ni reapertura indebida del modal de Captura.
- Bitácora de operaciones nuevas con actor, transición, fecha/hora y motivo de reapertura cuando está disponible en el registro.
- Complemento separado de baja de usuario: confirmación con identidad y motivo, preservación de historial institucional, baja de SPAI y tratamiento de Authentication conforme a su evidencia específica.

## Límites preservados

Este cierre no afirma ni sustituye los siguientes trabajos:

- Los diez incumplimientos de **R03**: solicitudes, compartición y conciliación Moodle.
- **R04**: depuración de históricos con dependencias, respaldo externo, restauración y reversión. Un histórico con referencias sigue rechazando su eliminación.
- El límite administrativo de **200 documentos** y su tratamiento para una operación institucional de mayor volumen.
- Validaciones remotas autorizadas de Firebase/Rules/Functions, migración, capacidad, configuración institucional y pruebas de producción.
- R05–R08, incluidas las integraciones pendientes de Moodle, Ligas Meet, identidad docente y SAEKO.

## Nota sobre el complemento local de baja

La comprobación humana del complemento se realizó en un entorno local sintético aislado. No implica que se hayan tocado cuentas institucionales, usuarios reales, Firebase de producción ni la cuenta Google de ninguna persona. Su aceptación se conserva separada del cierre técnico de Rules y de cualquier futura autorización de producción.

## Estado siguiente

Con este registro, E2-R02 se considera **cerrada**. La siguiente entrega a definir es **E2-R03**; antes de implementar cambios deberá acordarse su alcance, reproducirse sus diez incumplimientos en fixtures aislados y conservarse este cierre como línea base.
