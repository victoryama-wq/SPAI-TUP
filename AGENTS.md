# Instrucciones de trabajo SPAI-TUP

## Contexto
- Proyecto concluido y en mantenimiento. Preferir cambios pequeños, compatibles y reversibles.
- Estándar: Tecplayacar Webapp Standards 0.2.0, commit aa81fbd97a833379107087ca81151764bc3c1cf0. Referencia fijada: https://github.com/victoryama-wq/tecplayacar-webapp-standards/tree/aa81fbd97a833379107087ca81151764bc3c1cf0.
- Aplica a victoryama-wq/SPAI-TUP. El estado de este repo vive en PROJECT_STATUS.md; el historial, en docs/implementation-log.md; la comparación entre repos, en docs/REPOSITORY-DIVERGENCE.md.
- La adopción progresiva no es certificación ni autorización de producción.
- Papel relativo comprobado en Git: este repo es una línea paralela/de referencia basada en la base común; no es espejo sincronizado de lizyoymendez-lab/SPAI-TUP. Lizett contiene diferencias de aplicación posteriores observadas. Ningún repo quedó confirmado como canónico o fuente de Hosting.

## Inicio o reanudación
1. Lee AGENTS.md, README.md, PROJECT_STATUS.md, la última entrada de docs/implementation-log.md y el registro operativo pertinente.
2. Verifica raíz, rama/HEAD, git status, últimos commits y remotos; vuelve a leer las referencias remotas. No descartes ni mezcles cambios ajenos.
3. Contrasta las notas con el código y evidencia de la misma revisión. Separa local, commit, push, CI y despliegue; una publicación histórica no acredita el estado actual.
4. Consulta docs/REPOSITORY-DIVERGENCE.md antes de copiar/integrar entre los dos repos. No asumas sincronización ni fuente de producción.
5. Define alcance, resultado verificado, pendientes y siguiente acción.

## Protecciones de SPAI
- No reclasifiques, reescribas o borres asignaciones, estados, grupos, docentes, vínculos compartidos, CSV/recibos ni borradores para satisfacer una prueba.
- Comprueba autorizaciones en Rules o servicio confiable, no sólo en UI. Cambios de permisos requieren casos permitidos y denegados en emuladores con datos ficticios.
- Usa demo/emuladores aislados. No subas a GitHub datos personales, CSV operativos, volcados, tokens ni secretos.
- El .firebaserc revisado usa spai-6ef68 como predeterminado. Antes de futuros despliegues, lee proyecto, canal, versión base y alcance; elige proyecto explícitamente y limita servicios con --only. La tarea documental no autoriza despliegue.
- Trata revisiones y versiones publicadas en registros como históricas hasta una lectura actual. No fuerces recargas ni interrumpas una captura.
- No reenvíes avisos históricos; effectReconciliation sigue apagado según la decisión registrada.

## Documentación y cierre
- Mantén un solo PROJECT_STATUS.md por repo y agrega el historial a docs/implementation-log.md sin borrar fallas previas.
- CHANGELOG-OPERATIVO-2026-12.md conserva el historial de releases resumido; no lo conviertas en estado vigente duplicado.
- Actualiza README si cambia estructura, configuración, comandos o navegación documental.
- Para cambios documentales revisa el diff, ejecuta git diff --check y valida rutas/enlaces. No afirmes pruebas no ejecutadas. La raíz sólo declara start/build/watch; Functions declara lint como node --check.
- Informa refs, rama/commit y push observado. Push no demuestra CI ni despliegue.

Siguiente trabajo registrado: designar formalmente la fuente de mantenimiento y cotejar su manifiesto con Hosting por lectura antes de integrar o publicar.
