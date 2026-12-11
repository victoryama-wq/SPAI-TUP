# Estado de SPAI-TUP

**Corte:** 11 de diciembre de 2026, Cancún. **Repo:** victoryama-wq/SPAI-TUP. **Fase:** terminado y en mantenimiento. Esto no es auditoría ni lectura actual de producción.

## Base revisada
- Rama main, base antes de la actualización documental: 646280fb67180b42b200fbc814e8d99652f58f40.
- HEAD que contiene este estado se consulta en Git; no escribir el SHA futuro en este commit.
- Estándar Tecplayacar 0.2.0, commit aa81fbd97a833379107087ca81151764bc3c1cf0; adopción progresiva, no certificación.
- La fuente del repo no se cotejó con bundles servidos. Divergencias: docs/REPOSITORY-DIVERGENCE.md.

## Plataforma del manifiesto/lockfile
- Angular declarado ^20.0.0; lock 20.3.23.
- Firebase JS declarado ^12.0.0; lock 12.13.0.
- TypeScript 5.8.3; RxJS 7.8.2 en lock.
- Functions declara Node 22; no se comprobaron revisiones remotas.
- .firebaserc usa spai-6ef68 como predeterminado y alias Hosting presentacion. Verificar target explícito antes de cualquier futura publicación.
- Scripts raíz: start, build, watch. Functions lint ejecuta node --check; no se encontró script raíz de pruebas.

## Operación documentada, no comprobación actual
docs/CHANGELOG-OPERATIVO-2026-12.md resume evidencia hasta 07/12: Hosting 66eec995c7edfc65 (07/12), Hosting 06f1d64ceffee6a2 (05/12), Rules 03653492-1bb3-4294-b46a-c5a1fd6b0152 (03/12). El encadenamiento entre los dos releases de Hosting no está reconciliado. No afirmar que sean las revisiones actuales.
Pendientes registrados a esa fecha: recepción real de correo, intento real de alta docente de reingreso, R05/C07 sin publicar y C12/READY sin migrar; selector de matriculación directa desde el panel sólo local. No se encontró evidencia posterior en este corte.

## Prioridades
1. Clasificar los 16 paths divergentes y acordar función/fuente de cada repo.
2. Leer live y Functions/Rules en modo autorizado antes de atribuir código a producción.
3. Crear regresiones de Rules/Functions con emuladores para permisos, ciclo, estados y ámbito.
4. Medir lecturas/latencias con datos ficticios; el FirestoreRepository genérico escucha su query sin limit, pero no se midió el impacto.
5. Registrar cualquier prueba posterior de correo/alta sólo cuando se acuerde y ocurra; no repetir eventos históricos.

## Punto para reanudar
Siguiente acción: clasificar las diferencias del mapa usando commits y contratos. Cierre: cada path tiene explicación y evidencia; Lizett confirma el papel de ambos repos. Luego cotejar producción por lectura antes de preparar cambios de app. Código, migraciones y despliegues no iniciados en esta actualización.