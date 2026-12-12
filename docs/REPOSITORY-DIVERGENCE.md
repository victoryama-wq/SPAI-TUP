# Mapa de divergencias entre SPAI-TUP

**Corte de revisión:** 12 de diciembre de 2026, America/Cancun. Revisión estática de Git; no es validación funcional ni comprobación de Hosting.

## Referencias y alcance

| Repositorio | Rama | HEAD de comparación antes del port |
| --- | --- | --- |
| lizyoymendez-lab/SPAI-TUP | main | f140fa951fa98363f70109dbe514ab0fe22fb019 |
| victoryama-wq/SPAI-TUP | main | a07acae9af9a4caa5e19a68ebe5da8552d748c16 |

El cotejo histórico previo a la documentación de continuidad usó Lizett d8f46051698a4d9989961c3c18214365956d8a50, Victor 646280fb67180b42b200fbc814e8d99652f58f40 y la base común 6e40eb988f5a9f2d6cb9471595f7383acc3fb5e2. En ese snapshot había 33 commits exclusivos de Lizett y 2 de Victor; el diff reportó 16 rutas, 467 inserciones y 900 eliminaciones. El corte más reciente está descrito en la sección siguiente. Los conteos incluyen documentación/CSS/HTML; no miden comportamiento ni tamaño de trabajo pendiente.

## Diferencial previo al port de código a Victor

Comparación de los refs observados el 12/12/2026: Lizett main f140fa951fa98363f70109dbe514ab0fe22fb019 y Victor main a07acae9af9a4caa5e19a68ebe5da8552d748c16. Hay 37 commits exclusivos de Lizett y 6 exclusivos de Victor. Los seis commits exclusivos de Victor son documentales; el diff actual no muestra rutas de código exclusivas de Victor. El diff de árboles tiene 19 rutas (917 inserciones y 484 eliminaciones): 13 rutas de aplicación, 1 configuración de build, 1 recurso de marca y 4 documentos de continuidad/especificación/registro además del CHANGELOG. Los archivos de mapa son iguales entre repos.

Antes del port, Victor no incluía estos cambios de aplicación de Lizett:
- Asignaciones: consulta histórica de ciclos cerrados y ajustes de selección, filtros, conteos, reporte y presentación; las acciones de escritura se bloquean en el ciclo cerrado.
- Docentes: seis correcciones de exportación CSV sobre disponibilidad de datos, alcance global de Sistemas, escape/normalización y descarga.
- Grupos: retiro de la acción de borrado masivo de grupos del ciclo desde la interfaz.
- Navegación y shell: navegación agrupada para Sistemas, reorganización visual de módulos/cuenta, marca SPAI y adaptación responsiva.
- Build: optimizaciones de salida de producción configuradas en angular.json.
- Documentación: diferencias entre especificación y changelog operativo, además de metadatos propios de cada repo.

Este era el diferencial antes de la portación solicitada. Victor es la vía de estabilización, pero la sincronización de este conjunto de rutas se hizo por solicitud expresa de Lizett; no implica que ambas ramas deban ser idénticas para siempre ni demuestra que estas rutas estén activas en Hosting.
## Portación solicitada a Victor

El 12/12/2026 se copiaron a la línea Victor, desde la fuente canónica lizyoymendez-lab/SPAI-TUP en f140fa951fa98363f70109dbe514ab0fe22fb019, las 14 rutas de aplicación/configuración/branding que diferían: angular.json; public/brand/spai-title-logo.png; app.component.ts/html/css; assignments-page.component.ts/html/css; groups-page.component.html; teachers-page.component.ts/html; systems-navigation.component.ts/html/css. Victor main recibió la portación en cefb8fc72bd691455e64b39b8b104161d90cd4ae. Se dejaron aparte los documentos de especificación, estado e historial, que conservan el papel y el registro propios de cada repo.

Después de registrar esta transferencia, estas rutas deben cotejarse contra la fuente canónica antes de otro cambio. No se tocaron datos, Rules, Functions, dependencias ni Hosting. No se ejecutó build ni pruebas: node_modules no está instalado en esta copia. La compilación y las comprobaciones funcionales quedan pendientes; no se instalaron dependencias ni se desplegó.
## Clasificación por ruta del diferencial previo al port

| Ruta(s) divergente(s) | Diferencia observada y evidencia Git | Clasificación y tratamiento |
| --- | --- | --- |
| angular.json | En Lizett se añaden opciones de optimización de scripts/estilos y manejo de fuentes al build de producción. | Configuración de build intencional según el cambio visible. No se midió su efecto ni se ejecutó build en esta revisión. Verificar con build y comparación de artefactos antes de trasladarla al otro árbol. |
| src/app/features/assignments/pages/assignments-page.component.ts | Lizett agrega selección de ciclo cerrado y dirige la consulta, conteos y reporte al ciclo elegido; protege acciones de escritura cuando el ciclo está cerrado. Evidencia: a02b24a, cf5f5be, 55c9042, a318c64, c9160fa, ca9c69c, 5f5139c. | Cambio funcional intencional de consulta histórica, de sólo lectura. Revisar autorización del catálogo global y casos de edición/baja en emulador antes de integrar. El diff no certifica la seguridad. |
| src/app/features/assignments/pages/assignments-page.component.html | Añade controles y avisos para elegir ciclo histórico y distinguirlo. Mismos commits de Asignaciones. | Parte de la consulta histórica. Confirmar que la vista no induzca a editar ciclos cerrados. |
| src/app/features/assignments/pages/assignments-page.component.css | Cambios de distribución responsiva para filtro y aviso histórico, incluida una revisión posterior de solapamientos. | Presentación asociada al cambio funcional. Requiere revisión visual en tamaños relevantes; no se repitió aquí. |
| src/app/features/teachers/pages/teachers-page.component.ts | Lizett agrupa arreglos de exportación CSV: carga de datos antes del reporte, alcance global de coordinación para Sistemas, serialización/normalización y disparo de descarga compatible con navegador. Evidencia: 69cffdd, 4956786, b607d46, 93654fa, 91a775a, 8b08320. | Corrección funcional de reportes. Reutilizar evidencia anterior sólo para esas revisiones; esta revisión no ejecutó exportaciones. Verificar totales, filtros y alcance de permisos antes de integrar. |
| src/app/features/teachers/pages/teachers-page.component.html | Presenta errores de carga del reporte junto con mensajes existentes. Evidencia en el mismo conjunto de commits de Docentes. | Interfaz de la corrección de reporte. No se comprobó su estado visual en esta ejecución. |
| src/app/features/groups/pages/groups-page.component.html | Lizett retira el modal y la acción de eliminar en masa todos los grupos de un ciclo. Evidencia: 70dc5a9. | Reducción intencional de una acción destructiva en la interfaz. El diff sólo acredita que se quitó del template; no prueba que el servidor carezca de otros caminos ni que haya cambiado el permiso. |
| src/app/shared/navigation/systems-navigation.component.ts | Existe sólo en Lizett; separa navegación para el perfil de Sistemas y usa los módulos visibles/permisos entregados por la aplicación. Evidencia: 275c31f, f90a798, 5f5139c y commits de shell. | Componente específico de navegación de Sistemas. Verificar que sólo cambia presentación/rutas visibles y no concede acceso; autorización efectiva sigue en guards/Rules. |
| src/app/shared/navigation/systems-navigation.component.html | Agrupa accesos de Sistemas (Administración/Planeación) y muestra cuenta/notificaciones en la barra. | Parte de la nueva navegación. Validar foco, teclado, enlaces y perfiles. |
| src/app/shared/navigation/systems-navigation.component.css | Estilos e iteraciones responsivas de la navegación de Sistemas. | Presentación. Revisión visual pendiente. |
| src/app/app.component.ts | Lizett integra el componente de Sistemas, decide su uso por rol y reacomoda icono/rutas de navegación. | Integración del rediseño del shell. La detección visual del rol no debe tomarse como control de permisos. Revisar rutas/guards por separado. |
| src/app/app.component.html | Cambia la estructura del encabezado y barra para la navegación agrupada/cuenta. | Presentación e integración. No hay evidencia de despliegue asociada. |
| src/app/app.component.css | Rediseño de barra, espaciado, iluminación y adaptación de pantalla. | Presentación. Requiere revisión visual; no se atribuye impacto de seguridad sin pruebas. |
| public/brand/spai-title-logo.png | El recurso de marca aparece en Lizett y no en Victor. | Diferencia de branding. Revisar referencias en HTML/assets al comparar un build; no copiar ni eliminar sin confirmar la identidad visual aprobada. |
| docs/SPAI-TUP-SPEC-v2.md | La copia de Lizett omite o modifica descripciones de consulta histórica y navegación que están presentes en la otra copia. | Divergencia documental, no prueba de cambio funcional. Reconciliar después de fijar la fuente del comportamiento; conservar historia y corregir especificación con evidencia de la revisión elegida. |
| docs/CHANGELOG-OPERATIVO-2026-12.md | El resumen de cambios y referencias operativas difiere entre los árboles/revisiones. | Historial documental. Mantener fechas, revisiones y límites de evidencia de cada repo; no combinar releases como si fueran una secuencia comprobada. |

## Papel de cada repositorio según la evidencia disponible

- lizyoymendez-lab/SPAI-TUP es la fuente canónica del proyecto por decisión expresa de Lizett, comunicada el 11 de diciembre de 2026. Además, entre estas dos copias contiene los cambios de aplicación más recientes identificados en el historial y el registro operativo más completo observado en el corte.
- victoryama-wq/SPAI-TUP cumple el papel de línea de estabilización para corregir errores del repositorio canónico. Las correcciones se preparan y estabilizan aquí antes de incorporarse de forma deliberada a lizyoymendez-lab/SPAI-TUP. No es un espejo ni sus commits se incorporan o despliegan automáticamente.
- La decisión de Lizett resuelve cuál repositorio es canónico para el proyecto: lizyoymendez-lab/SPAI-TUP; victoryama-wq/SPAI-TUP es la línea de estabilización para sus correcciones de errores. La transferencia entre repos debe ser deliberada y verificarse. Sigue sin verificarse qué commit o manifiesto del canónico corresponde a los archivos servidos por Hosting; no se hizo lectura actual de Firebase/Hosting en esta tarea.

## Límites y comprobaciones de esta revisión

La clasificación previa al port se basó en refs, historial de commits y diffs. En la etapa posterior se portaron las rutas enumeradas arriba; no se ejecutó build o pruebas, no se consultó Firebase y no se desplegó. La intención se atribuye cuando la respaldan el cambio y su historial; la aceptación funcional y la relación con producción siguen sin verificar.

## Punto de reanudación

Fuente canónica fijada: lizyoymendez-lab/SPAI-TUP. Al estabilizar una corrección en Victor, verificarla y transferirla deliberadamente al canónico Lizett. Antes de atribuir un commit a producción: (1) leer la versión activa de Hosting y compararla con los manifiestos de Lizett; (2) probar sólo las rutas afectadas con datos ficticios y conservar la evidencia existente que corresponda a la misma revisión. No tratar navegación como autorización ni retirar controles de servidor/Rules.
