# GTOP

Sandbox 3D de mundo abierto, de código y diseño originales, hecho con Babylon.js (WebGL).
La ciudad es un archipiélago propio de 6 x 6 km con barrios, puentes y calles generados por código.
No incluye mapas, modelos, texturas ni nombres de ningún juego comercial.

## Ejecutar
- GitHub Pages: sube la carpeta tal cual (rutas relativas).
- Local: `python -m http.server` en esta carpeta y abre http://localhost:8000
  (abrir index.html con doble clic no funciona: el navegador bloquea `fetch`).

## Controles
WASD mover, Shift correr, Espacio saltar, ratón girar cámara (clic para capturar), rueda zoom,
T explorador x4 (para recorrer el mapa), M minimapa grande, F ocultar/mostrar datos de rendimiento.
Parámetros de URL: `?q=high` (más radio de carga), `?res=0.75` (resolución), `?x=..&z=..` (posición inicial).

## Estructura
- `index.html`: motor, sectores, geometría procedural, jugador, cámara, interfaz.
- `mapa/`: `configuracion.json`, `indice.json`, `minimapa.json` y `sectores/sector_I_J.json` (generados).
- `herramientas/generar_mapa.js`: `node herramientas/generar_mapa.js` regenera todo el mapa (determinista, semilla fija).
- `assets/personajes`, `assets/vehiculos`: reservadas para los .glb propios (fase siguiente).

## Licencias
Babylon.js: Apache 2.0 (cargado desde CDN). El resto del código y los datos de este repositorio son del proyecto.
