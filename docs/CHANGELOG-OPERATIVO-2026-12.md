# SPAI TUP — registro de cambios y estado operativo (2026)

**Corte de evidencia:** balance local actualizado hasta el 7 de diciembre de 2026.  
**Documento consolidado:** 11 de diciembre de 2026 (hora de Cancún).  
**Repositorio:** `victoryama-wq/SPAI-TUP`, rama `main`.

Este registro resume los cambios de producto que constan en el balance operativo de SPAI. Distingue publicaciones comprobadas de trabajo local y pendientes. No es una afirmación de que el Hosting se haya vuelto a consultar el 11 de diciembre, ni un reemplazo de la matriz contractual. La especificación principal del repositorio tiene fecha de actualización anterior y requiere una revisión separada antes de considerarse descripción vigente.

Por privacidad, aquí no se copian nombres de coordinadores/docentes, identificadores de asignaciones, CSV operativos, datos de catálogo ni credenciales. Los manifiestos y verificaciones técnicos completos permanecen en el expediente de trabajo local.

## Últimos estados publicados documentados

- **Hosting, 7 dic 2026:** versión `66eec995c7edfc65`. Añade la marca «Docente cargado» bajo el docente en filas de matriculación individual que coinciden con un CSV de esa pestaña marcado como subido. La comprobación ficticia distinguió una fila incluida de otra no incluida; se verificaron el índice, el script y los bundles referenciados.
- **Rules, 3 dic 2026:** revisión `03653492-1bb3-4294-b46a-c5a1fd6b0152`. Corrige el permiso protegido de alta manual para docentes nuevos y de reingreso durante las ventanas autorizadas de captura, manteniendo las restricciones de rol, módulo, ciclo, patrón y campos. Pasó compilación y comprobaciones con emulador/datos ficticios; el intento real de alta no se repitió.
- **Hosting, 5 dic 2026:** versión `06f1d64ceffee6a2`. Añade el selector de matriculación individual de cursos ya cargados, limitado a la pestaña de modalidad y a los cursos elegidos. Seleccionar cursos en ese diálogo no cambia los estados de las asignaciones.

Estos son los últimos identificadores que el balance registra como publicados y comprobados; no se presentan como una nueva lectura de producción realizada al consolidar este documento.

## Cambios publicados

### Asignaciones y seguridad operativa

- El cambio de estado a «En revisión» actualiza las filas confirmadas sin volver a consultar y reconstruir todo el módulo. La selección conserva las filas visibles, evita que respuestas concurrentes pisen selecciones recientes y muestra el estado de confirmación.
- La actualización protegida de estados se conserva; la lectura posterior se limita a las asignaciones confirmadas.
- El comando de baja de una asignación especial ya existente se corrigió para no volver a aplicar la barrera de admisión de nuevas capturas. La baja sigue sujeta a la autorización correspondiente y a la política de retención; no se modificaron datos durante esa corrección.
- Las Rules permiten ahora la creación manual protegida de docentes con origen manual y ciclo/ventana autorizados, tanto para altas nuevas como para reingresos. El balance no registra que se haya confirmado un alta real después de ese despliegue.
- La creación manual de docentes cuando la captura de asignaciones está cerrada se habilitó por la vía protegida documentada, manteniendo separados sus permisos de los de captura académica.

### Asignaciones compartidas

- Una coordinación puede gestionar su asignación base y compartirla con grupos elegibles de otra coordinación cuando cumplen las condiciones aprobadas, incluida la misma modalidad efectiva.
- La relación compartida no amplía permisos de edición generales sobre los grupos incorporados.
- La modalidad se obtiene de los datos/relaciones del grupo; la pestaña «Regular/Especial» no sustituye la modalidad. Los grupos especiales y C.A. siguen sujetos a las condiciones de modalidad y elegibilidad.
- Las validaciones de servidor y Rules conservan los controles de autorización. Los resultados documentados se probaron con datos ficticios; no implican una concesión de permisos por pertenecer a un grupo compartido.

### Moodle → Lotes: planes y plantillas

- La resolución consulta la nomenclatura del grupo para plan, modalidad efectiva y cuatrimestre; valida la ficha de asignatura antes de buscar una plantilla. La compatibilidad de plan no se infiere sólo por nombre.
- Se reconoce `Plan 2023-2026` como `P19_26` en la resolución publicada registrada. Los planes desconocidos o datos insuficientes conservan el bloqueo con una causa.
- Las reglas de nombre corto documentadas para las modalidades generales son: Escolarizado de primero/segundo usa `CLAVE ESC` cuando la materia tiene esa variante; Ejecutivo, Virtual y Posgrado de primero/segundo usan sólo la clave; desde tercero, Ejecutivo/Virtual/Posgrado usa `P19_26_` más el nombre. Se conserva la regla previa de Escolarizado desde tercero.
- La comparación normaliza acentos/diacríticos, espacios y sufijos de curso padre sin aceptar una materia distinta por similitud. Para prefijos P19_26 se permiten únicamente las variaciones explícitamente aprobadas cuando queda una plantilla activa inequívoca. Si hay ambigüedad, falta la plantilla o el plan no concuerda, se explica en la fila y se excluye sólo esa fila del CSV.
- La vista previa y el CSV resuelven la misma plantilla. La selección de una homónima se conserva para Sistemas cuando no hay una correspondencia única; el algoritmo no reescribe la asignatura, grupo, docente, vínculos compartidos ni estado guardados.
- En Salud, las reglas publicadas abarcan materias genéricas compartidas por Enfermería, Nutrición y Psicología, incluidas fichas con clave PSIC cuando su materia es genérica; coincidencias exactas de clave y título; y variantes ESC expresamente registradas para materias específicas. Las plantillas de Enfermería, especialidades y Maestría en Administración de Hospitales pueden compartirse con coincidencia exacta de clave y título cuando el cruce está aprobado.
- Las plantillas `CURSO_DEMO_ENF` y `CURSO_DEMO_NUT` se usan desde cuarto únicamente como respaldo cuando no existe plantilla específica aplicable; no reemplazan automáticamente una plantilla válida.
- Se publicaron reglas dirigidas documentadas para materias concretas de Salud (incluidas variantes genéricas y homónimas). Su alcance es el que consta en cada publicación; no se generalizan equivalencias a materias no confirmadas. Una materia faltante o una ficha inactiva del catálogo sigue requiriendo corregir el catálogo antes de exportar.
- La aceptación de una fila nueva no altera los CSV ya generados ni las cargas confirmadas. Las advertencias de plantillas sirven para preparar una exportación nueva, no para bloquear la confirmación de un CSV histórico que ya fue cargado.

### Exportación y seguimiento de CSV

- Se publicó un flujo de CSV de reposición para seleccionar asignaciones que ya figuran como «Cargado en Moodle», confirmar que los cursos seleccionados fueron retirados en Moodle y generar un CSV nuevo con las reglas actuales. El flujo no cambia estado, recibos ni historial y no marca la carga automáticamente.
- Se corrigió la confirmación de lotes para que avisos de plantilla del archivo histórico no impidan registrar una carga que ya ocurrió. La confirmación se limita a las asignaciones pendientes incluidas en ese CSV y a las validaciones de revisión/permiso vigentes.
- El selector de matriculación individual publicado genera un CSV de cursos elegidos que ya están cargados y filtrados por la pestaña. El marcador «Docente cargado» muestra qué filas aparecen en un CSV individual marcado como subido. SPAI no verifica por sí mismo que Moodle haya aceptado la carga.
- **Pendiente de interfaz:** el flujo publicado selecciona cursos dentro del modal. La interacción de seleccionar directamente las filas desde el panel de preparación y mostrar ahí mismo el historial/detalle del CSV está identificada como una mejora local separada; no consta como publicada en el corte del balance.

### Avisos y correo

- Se conservaron los mecanismos ordinarios documentados para generar y enviar avisos, con prevención de duplicados/reintentos en la corrección preparada para eventos nuevos.
- No se reactivó `effectReconciliation`; no se reenviaron avisos históricos.
- La instalación de los mecanismos está documentada, pero el envío institucional hasta una bandeja real **no está comprobado**. Generación de evento, aceptación del transporte y recepción/presentación son etapas distintas. Hace falta acordar un evento nuevo y destinatarios de prueba antes de una comprobación real.

## Trabajo local, histórico o pendiente

- **R05/C07/C12:** permanecen separados de los cambios anteriores. El balance registra paquete y transición de C07 preparados en local, aceptación funcional acotada de F01/F34/exportación de Docentes en la demo, pero ninguna publicación institucional de C07 ni migración del índice C12. C12 no está verificado a escala y `READY` no se activó.
- **Plantillas de Salud:** siguen pendientes de cotejo las fichas de catálogo que el balance identificó como ausentes/inactivas (entre ellas la plantilla exacta requerida para una equivalencia P19_26 específica). El código no sustituye la necesidad de que el catálogo contenga la ficha activa correcta.
- **Alta real de docente de reingreso:** las Rules se publicaron y aprobaron con emulador, pero el guardado real posterior sigue sin evidencia.
- **Correo real:** pendiente evento y destinatarios acordados, aceptación del transporte institucional y recepción.
- **Matriculación individual desde el panel:** cambio local/preparado; la versión publicada continúa usando selección dentro del modal.
- **Reglas de plantillas de noviembre:** las primeras decisiones y versiones que fueron reemplazadas se conservan como antecedentes en el balance local. No deben leerse como reglas vigentes si contradicen las reglas finales listadas arriba.
- **Exportación de nomenclaturas del 10 dic:** se generó un archivo operativo local para revisión. No se adjunta ni se versiona el catálogo en este repositorio; contiene datos del sistema que no son necesarios para documentar el código.

## Alcance y protección

Este documento no publica código de aplicación, no modifica Hosting, Functions, Rules, Firestore, Moodle ni catálogos y no incluye archivos CSV con datos operativos. El expediente de trabajo local conserva fechas, hashes, manifiestos, resultados de pruebas y referencias de reversión. Las fechas de corte indican evidencia disponible, no garantizan que el estado remoto no haya cambiado desde entonces.
