# Historial de implementación SPAI-TUP

El estado vigente se conserva en PROJECT_STATUS.md. El resumen de publicaciones históricas permanece en CHANGELOG-OPERATIVO-2026-12.md.

## IMP-2026-12-11-001 — Recuperar continuidad y fijar divergencias
- Fecha/zona: 11/12/2026, America/Cancun.
- Repo: victoryama-wq/SPAI-TUP; base main: 646280fb67180b42b200fbc814e8d99652f58f40.
- Alcance: documental. Adopción progresiva de Tecplayacar Webapp Standards 0.2.0 (commit aa81fbd97a833379107087ca81151764bc3c1cf0).
- Documentos: AGENTS.md, PROJECT_STATUS.md, docs/implementation-log.md, docs/REPOSITORY-DIVERGENCE.md y README.md.
- Resultado: roles documentales, referencias de release con límites, divergencia entre repos y punto de reanudación.
- Verificación necesaria al cierre: diff documental, git diff --check y enlaces locales. Build/pruebas de app no aplican porque no cambia código.
- Límites: cotejo estático; no se leyó Firebase live ni se confirmó correspondencia entre la fuente y los assets servidos; no se designa repo canónico.
- Entrega: SHA del commit contenedor se consulta en Git. CI y despliegue no ejecutados/no aplican.
- Pendiente: clasificar cada diferencia y acordar la fuente de mantenimiento antes de cambios de aplicación.

## IMP-2026-12-11-002 — Clasificar rutas y papel relativo de los repos
- Fecha/zona: 11/12/2026, America/Cancun.
- Repos comparados: lizyoymendez-lab/SPAI-TUP (d8f46051698a4d9989961c3c18214365956d8a50) y victoryama-wq/SPAI-TUP (646280fb67180b42b200fbc814e8d99652f58f40); base común 6e40eb988f5a9f2d6cb9471595f7383acc3fb5e2.
- Alcance: documentación y clasificación estática de 16 rutas divergentes. No se cambió código ni datos.
- Resultado: docs/REPOSITORY-DIVERGENCE.md clasifica cada ruta por propósito inferido del diff/historial y evidencia/validación pendiente. Lizett contiene la línea con cambios de aplicación posteriores observados; Victor conserva una línea paralela basada en la base compartida. No se confirmó repo canónico ni correspondencia con Hosting.
- Verificaciones: historial y diff por rutas; revisión de refs. Verificación de cierre: git diff --check sin errores; los seis destinos locales enlazados por README existen.
- Límites: sin build, pruebas funcionales, lectura de Firebase, integración o despliegue.
- Siguiente paso: designar la fuente de mantenimiento y cotejar por lectura sus manifiestos con Hosting antes de cambiar código.

## IMP-2026-12-11-003 — Confirmación de fuente canónica
- Fecha/zona: 11/12/2026, America/Cancun.
- Decisión de Lizett: lizyoymendez-lab/SPAI-TUP es la fuente canónica de SPAI-TUP.
- Alcance: sólo documentación de continuidad. No se modificó código, datos ni configuración; no se consultó ni publicó Hosting.
- Resultado: AGENTS.md, PROJECT_STATUS.md y docs/REPOSITORY-DIVERGENCE.md distinguen fuente canónica del commit realmente desplegado.
- Pendiente: cotejar por lectura el Hosting activo con el manifiesto de la fuente canónica antes de atribuir releases o preparar un despliegue.

## IMP-2026-12-11-004 — Confirmación del flujo de estabilización
- Fecha/zona: 11/12/2026, America/Cancun.
- Decisión de Lizett: lizyoymendez-lab/SPAI-TUP es canónico; victoryama-wq/SPAI-TUP es la línea de estabilización para corregir errores destinados al canónico.
- Alcance: documentación de continuidad. Sin cambios de código, datos, configuración ni producción.
- Flujo registrado: estabilizar y verificar el bugfix en Victor; transferirlo deliberadamente al canónico Lizett. No hay sincronización ni despliegue automático.
- Pendiente independiente: cotejar por lectura el Hosting activo con el manifiesto canónico.

## IMP-2026-12-12-001 — Diferencial actual con la línea de estabilización
- Fecha/zona: 12/12/2026, America/Cancun.
- Refs comparados: canónico Lizett 1d16329d370f4a40edac22e4dda29229c955387d; estabilización Victor f67cca1f2fbc9c76e44aa579100e4ad4511cfbae.
- Resultado: 37 commits exclusivos de Lizett y 6 de Victor; los seis de Victor son documentales. El diff de árboles tiene 19 rutas y los cambios de aplicación/configuración/branding del diferencial aparecen en Lizett. No hay ruta de código exclusiva de Victor en este cotejo.
- Clasificación y alcance de los cambios no presentes en Victor: docs/REPOSITORY-DIVERGENCE.md. Esto no implica portarlos todos; Victor estabiliza los bugfixes concretos antes de transferirlos al canónico.
- Verificación: refs, historial, nombre de rutas y diff --stat. Sin build, pruebas funcionales ni lectura de Hosting.
- Pendiente: cotejar por lectura el bundle de Hosting con el manifiesto canónico antes de atribuir cambios a producción.

## IMP-2026-12-12-002 — Portación de rutas canónicas a Victor
- Fecha/zona: 12/12/2026, America/Cancun.
- Solicitud: Lizett pidió agregar a Victor los cambios de aplicación identificados en el diferencial.
- Fuente: lizyoymendez-lab/SPAI-TUP, main f140fa951fa98363f70109dbe514ab0fe22fb019. Base de Victor antes del port: a07acae9af9a4caa5e19a68ebe5da8552d748c16.
- Alcance: se copiaron 14 rutas de aplicación/configuración/branding: angular.json, marca, shell, Asignaciones, Grupos, Docentes y navegación de Sistemas. No se sincronizaron documentos de estado/especificación/historial.
- Verificación: git diff --check; comparación de rutas frente al canónico. No se ejecutó build ni pruebas porque node_modules no está instalado. No se modificaron dependencias, Rules, Functions, datos ni Hosting.
- Estado: código publicado en Victor main como cefb8fc72bd691455e64b39b8b104161d90cd4ae. Compilación y comprobaciones funcionales pendientes porque node_modules no está instalado.
