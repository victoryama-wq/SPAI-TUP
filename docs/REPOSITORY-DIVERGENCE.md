# Mapa de divergencias entre SPAI-TUP

**Corte de revisión:** 12 de diciembre de 2026, America/Cancun. Revisión estática de Git; no es validación funcional ni comprobación de Hosting.

## Referencias y alcance

| Repositorio | Rama | HEAD documental observado |
| --- | --- | --- |
| lizyoymendez-lab/SPAI-TUP | main | e4bedf00fe1e8b05cc93a57dce7e6426456c3f68 |
| victoryama-wq/SPAI-TUP | main | 005a40afb39a964bda75034558b19deb3e3fa223 |

El cotejo del código se conserva en las revisiones anteriores a esta actualización documental: Lizett d8f46051698a4d9989961c3c18214365956d8a50, Victor 646280fb67180b42b200fbc814e8d99652f58f40; base común 6e40eb988f5a9f2d6cb9471595f7383acc3fb5e2. En ese corte había 33 commits exclusivos de Lizett y 2 exclusivos de Victor. Los commits de continuidad posteriores son documentales: el conteo actual es 34 y 3, respectivamente. El diff original de aplicación/documentación funcional reportó 16 rutas, 467 inserciones y 900 eliminaciones al comparar Lizett hacia Victor. No usar estos conteos como tamaño de trabajo pendiente: incluyen CSS/HTML y no miden comportamiento.

## Diferencial actual y cambios que no están en Victor

Comparación de los refs observados el 12/12/2026: Lizett main 1d16329d370f4a40edac22e4dda29229c955387d y Victor main f67cca1f2fbc9c76e44aa579100e4ad4511cfbae. Hay 37 commits exclusivos de Lizett y 6 exclusivos de Victor. Los seis commits exclusivos de Victor son documentales; el diff actual no muestra rutas de código exclusivas de Victor. El diff de árboles tiene 19 rutas (917 inserciones y 484 eliminaciones): 13 rutas de aplicación, 1 configuración de build, 1 recurso de marca y 4 documentos de continuidad/especificación/registro además del CHANGELOG. Los archivos de mapa son iguales entre repos.

Por tanto, lo que quedó fuera de Victor en el diferencial observado son estos cambios de Lizett:
- Asignaciones: consulta histórica de ciclos cerrados y ajustes de selección, filtros, conteos, reporte y presentación; las acciones de escritura se bloquean en el ciclo cerrado.
- Docentes: seis correcciones de exportación CSV sobre disponibilidad de datos, alcance global de Sistemas, escape/normalización y descarga.
- Grupos: retiro de la acción de borrado masivo de grupos del ciclo desde la interfaz.
- Navegación y shell: navegación agrupada para Sistemas, reorganización visual de módulos/cuenta, marca SPAI y adaptación responsiva.
- Build: optimizaciones de salida de producción configuradas en angular.json.
- Documentación: diferencias entre especificación y changelog operativo, además de metadatos propios de cada repo.

Esto describe una diferencia de árboles, no una lista de cambios que deban copiarse íntegramente a Victor. Como Victor es la vía de estabilización, cada bugfix debe probarse allí en el alcance acordado y transferirse deliberadamente al canónico Lizett; no se debe confundir ese flujo con mantener ambas ramas idénticas. La comparación no prueba que ninguna de estas rutas esté activa en Hosting.
## Clasificación por ruta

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

Se revisaron refs, historial de commits y diffs en las rutas indicadas. No se modificó código, no se ejecutó build o pruebas, no se consultó Firebase, no se integraron ramas y no se desplegó. La intención se atribuye cuando la respaldan el cambio y su historial; la aceptación funcional y la relación con producción siguen sin verificar.

## Punto de reanudación

Fuente canónica fijada: lizyoymendez-lab/SPAI-TUP. Al estabilizar una corrección en Victor, verificarla y transferirla deliberadamente al canónico Lizett. Antes de atribuir un commit a producción: (1) leer la versión activa de Hosting y compararla con los manifiestos de Lizett; (2) probar sólo las rutas afectadas con datos ficticios y conservar la evidencia existente que corresponda a la misma revisión. No tratar navegación como autorización ni retirar controles de servidor/Rules.
