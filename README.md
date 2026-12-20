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
T explorador x4 (para recorrer el mapa), M mapa completo, I ocultar/mostrar datos de rendimiento, Esc pausa (controles y sensibilidad de la cámara).
Parámetros de URL: `?q=high` (más radio de carga), `?res=0.75` (resolución), `?x=..&z=..` (posición inicial),
`?debug=1` (teclas de prueba: K = eliminar al jugador, H = simular atropello).

## Jugador
Modelo en `assets/personajes/player.glb` (créditos en `assets/personajes/CREDITS.md`). Si no carga, se usa un muñeco de cajas.
El ragdoll solo se activa al caer más de 1 s, al ser atropellado (`player.hitByVehicle(dirX, dirZ, velocidad)`) o al morir (`player.kill()`).

## Estructura
- `index.html`: motor, sectores, geometría procedural, jugador, cámara, interfaz.
- `mapa/`: `configuracion.json`, `indice.json`, `minimapa.json` y `sectores/sector_I_J.json` (generados).
- `herramientas/generar_mapa.js`: `node herramientas/generar_mapa.js` regenera todo el mapa (determinista, semilla fija).
- `assets/personajes`: modelo del jugador. `assets/vehiculos`: reservada para los vehículos (fase 3).

## Licencias
Babylon.js: Apache 2.0 (cargado desde CDN). El resto del código y los datos de este repositorio son del proyecto.

## Vehículos y NPC (fase 3)
- **O**: aparece un helicóptero a tu lado. **F** (aviso flotante junto al vehículo): subir a tu coche/moto/helicóptero, robar el vehículo de un NPC o bajar.
- Coche y moto: W acelerar, S frenar / marcha atrás, A D girar, Espacio freno de mano. Helicóptero: W S avanzar, A D girar, Espacio subir, Shift bajar.
- Los edificios solo bloquean por debajo de su azotea: se puede aterrizar encima con el helicóptero.
- Peatones (cajas) que caminan por aceras sin entrar en la calzada; tráfico NPC que sigue las calles y puentes, frena ante el jugador y atropella (ragdoll) si no le da tiempo.
- El HUD de rendimiento pasa de la tecla F a la tecla **I**.
- Nuevo archivo de datos: `mapa/red_vial.json` (generado por `herramientas/generar_mapa.js`).
