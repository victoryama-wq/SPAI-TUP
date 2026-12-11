# Mapa de divergencias entre SPAI-TUP

**Corte:** 11 de diciembre de 2026. Comparación estática de main; no es revisión funcional ni determina qué código está desplegado.

| Repositorio | Rama | Commit observado |
| --- | --- | --- |
| lizyoymendez-lab/SPAI-TUP | main | d8f46051698a4d9989961c3c18214365956d8a50 |
| victoryama-wq/SPAI-TUP | main | 646280fb67180b42b200fbc814e8d99652f58f40 |

Base común: 6e40eb988f5a9f2d6cb9471595f7383acc3fb5e2. Conteo desde la base: 33 commits exclusivos de Lizett y 2 exclusivos de Victor. Volver a consultar las referencias antes de usar este mapa para otro cambio.

## Diferencias de árbol observadas

Diff de Lizett main hacia Victor main: 16 rutas, 467 inserciones y 900 eliminaciones.

- Configuración: angular.json.
- Documentación: docs/SPAI-TUP-SPEC-v2.md y docs/CHANGELOG-OPERATIVO-2026-12.md.
- Shell: src/app/app.component.ts, .html y .css.
- Asignaciones: src/app/features/assignments/pages/assignments-page.component.ts, .html y .css.
- Grupos: src/app/features/groups/pages/groups-page.component.html.
- Docentes: src/app/features/teachers/pages/teachers-page.component.ts y .html.
- Navegación de Sistemas: los tres archivos src/app/shared/navigation/systems-navigation.component están en Lizett main y no en Victor main.
- Marca: public/brand/spai-title-logo.png está en Lizett main y no en Victor main.

La diferencia de archivos sólo identifica cambios que requieren revisión; no prueba regresión, corrección, intención ni presencia en Hosting.

## Lo que no se ha verificado

- No está determinado cuál repo es canónico o espejo.
- No se cotejó cada versión fuente con el Hosting activo.
- No se ejecutaron pruebas funcionales comparativas.
- No se integraron cambios entre ramas.

## Reanudación

Clasificar cada ruta divergente como intencional, obsoleta o pendiente de investigación, empezando por Asignaciones y navegación. Comparar commits y contratos antes de modificar. Cerrar cuando cada diferencia tenga explicación/evidencia y Lizett confirme el papel de cada repo.