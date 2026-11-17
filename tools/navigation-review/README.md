# Revisión de navegación de la demo

Referencia de presentación: commit `6b8e13673b5ba87217405660dfc57a7e38aadc9c` de lizyoymendez-lab/SPAI-TUP, leído mediante objetos Git. Identificador de interfaz: `demo-nav-6b8e136-20261113`.

La candidata del traspaso es una instantánea sin .git. Se conservan sus permisos, rutas, notificaciones, sesión y contenido de módulos. No se incorpora la lógica de autorización de la plataforma principal. La agrupación utiliza ADMIN_GENERAL y el ADMIN_OPERATIVO histórico, sin crear ni asignar perfiles.

Se conserva el CSS de iluminación, colores, tipografía e iconos de la referencia. Las adaptaciones son el cierre al salir del grupo (también hacia otro acceso dentro de la barra) y los accesos directos compactos centrados mediante flex, para evitar columnas vacías en perfiles con pocos módulos.

## Comprobación reproducible

Usar Node 22.14.0 y las dependencias existentes. Desde la raíz de esta candidata, sustituir RUTA por una carpeta de trabajo aislada:

```powershell
node node_modules/@angular/cli/bin/ng.js build --configuration unified --output-path RUTA/build --progress=false
node node_modules/@angular/cli/bin/ng.js build --configuration unified --browser tools/navigation-review/main.ts --ts-config tools/navigation-review/tsconfig.json --output-path RUTA/harness --progress=false
node tools/navigation-review/browser.mjs RUTA/harness/browser RUTA/evidence
```

La primera compilación es la aplicación completa. La segunda usa el AppComponent real y las guardas de navegación, con proveedores de sesión y repositorios en memoria y contenido vacío en los módulos. Es exclusiva de pruebas: no se importa desde src/main.ts ni se añaden rutas o controles al producto.

Playwright inicia Edge sin interfaz y atiende cada petición desde los archivos de la compilación de prueba. La URL virtual 127.0.0.1:4225 satisface la restricción de la configuración unified, pero nunca se conecta al servidor de ese puerto. No se inician emuladores, no se accede a Firestore y no se publican cambios.

Se verifican orden y permisos, grupos vacíos/unitarios, recuperación privada, teclado y Escape, foco/clic externo, cambio de ruta, notificaciones y salida con dobles en memoria. Se examinan Sistemas y un perfil limitado en 13 anchos entre 320 y 1920 px; se guardan capturas de 1440, 1024 y 768 px.

Evidencia de esta ejecución: outputs/navigation-review del chat de 2026-11-13. El manifiesto allí identifica código, compilación completa, compilación de prueba y capturas. No constituye aceptación humana ni cierre de R04. EFECTO_INICIADO no se modifica ni se vuelve a ensayar.
