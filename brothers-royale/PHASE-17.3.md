# Fase 17.3 — rendimiento y compatibilidad

Base: desarrollo `3b66c21`, beta `4a510c6`. Preparación **sin publicar**.
Build **`7c3a2c82795f7550`**, protocolo **v15**. Commit de implementación `5466f77`.
Ramas: `codex/brothers-royale-phase17-3` / `codex/brothers-royale-phase17-3-beta`.

## Implementación y fallos corregidos

- Extremo: 240p inicial, adaptación 180–360p. Ultra bajo: adaptación 360–480p. Se aplican techos seguros
  y nativos; no se sobreamplía una ventana pequeña. Baja/Normal conservan iluminación y resolución automática
  anteriores. Sin sombras ni MSAA en las cuatro calidades.
- Resolución 3D separada del canvas CSS: Automática, 240/360/480/720p y Nativa. En horizontal «p» es la altura;
  en vertical es el lado corto. Cámara/entrada usan dimensiones CSS; minimapa, HUD y controles mantienen
  resolución propia. Nativa limitada a DPR 2, 4 MP y dimensión GPU (máximo 4096). Preferencia separada
  `br.resolution.v1`, sin alterar `br.quality`, ajustes personales ni disposición del HUD.
- El suelo anterior DPR 0,80 podía seguir rasterizando demasiado en ventanas grandes. El adaptador se
  reutiliza con pasos estables para presupuestos pequeños, sin cambios constantes ni guardar bajadas de
  calidad. El gobernador baja/recupera niveles con medidas reales y espera; no hay límite de FPS.
- Software detectado por información GPU cuando está disponible: Extremo recomendado antes de reservar
  el primer buffer, respetando preferencias explícitas. Información oculta no se interpreta como software.
- Extremo/Ultra usan shaders básicos sin iluminación por fragmento ni ACES. Se conservan materiales,
  colores de rareza, alfa/profundidad, fog, skinning e inyección de animación de zombis. No se crean
  materiales por objeto. Se restauran hooks al liberar recursos/cambiar de motor.
- Tormenta simple sin trigonometría por píxel; misma geometría, lado visible y frontera. Efectos conservan
  trazadoras/destellos, omiten partículas decorativas adicionales. Poses lejanas (>15 m) hasta 10 Hz,
  movimiento/interpolación por frame. Primera persona omite locomoción/IK del cuerpo oculto, conserva
  pose de combate y recarga del arma visible. Sin cambios en hitboxes, físicas ni estadísticas.
- No se eliminan vegetación de cobertura, interiores, objetos o enemigos. No se decimó geometría de
  terreno/edificios/árboles: no hay evidencia de beneficio que justifique cambiar oclusión o superficie.
  El LOD nuevo es temporal (poses); no se añade sectorización ni otro índice espacial al de fase 17.2.
- Diagnóstico: resolución interna/píxeles reales, viewport CSS, escala frente a nativa, DPR 3D,
  renderizador, modo, build/protocolo y GPU opcional. GPU: una consulta asíncrona cada 30 frames como máximo,
  solo con diagnóstico; sin espera activa. Descarta disjoint, caducidad (>2 s) y errores de driver.
  Contadores y CSV locales conservados. Se revoca el Blob de descarga del informe.
- Los frames entre 1 y 5 s se descartaban del historial de «1 % low»: ahora cuentan. Inicio/retorno visible
  ya no pueden duplicar RAF. Restauración WebGL conserva resolución manual y refresca capacidades/consulta GPU.
- Sin WebGL 2: explicación e instrucciones seguras por plataforma y botón de reintento manual. No se migra
  a WebGL 1 ni se cambian configuraciones del navegador. OpenGL 2.1 no acredita WebGL 2.
- La prueba táctil encontró que el botón de ronda tapaba Ajustes en práctica offline: se separan esas acciones.
  Corregido desbordamiento de Ajustes a 568×320. No se rediseñó lobby ni se movió el HUD personalizado.

## Evidencia y métricas

| Comparación | Base 17.2 | Preparado 17.3 |
|---|---:|---:|
| Viewport 1280×720; Baja fijada en DPR 0,8 / Extremo manual 240p | 1024×576 = 589.824 px | 426×240 = 102.240 px (−82,7 %) |
| Ocho avatares lejanos, 60 frames de movimiento | 480 poses completas | ≤80 poses; 480 actualizaciones de posición |
| JS+CSS raw | 5.726.978 B | 5.737.222 B |
| JS+CSS gzip, Python nivel 9/mtime=0 | 2.051.502 B | 2.055.085 B (+3583; +0,17 %) |

Sin dependencias nuevas. No se logró reducir descarga; el aumento incorpora controles, diagnóstico y
compatibilidad. Rapier continúa diferido. `dist/` y `jugar/` idénticos; rutas de precaché/manifest verificadas.
Beta conserva WSS y chunks del build anterior para PWA abiertas. Service worker/actualización automática
sin cambios de comportamiento, nuevo build versionado; preferencias locales conservadas.

Ensayo breve local: Chromium **156.0.8078.79**, ANGLE/SwiftShader, viewport 1280×720, práctica sin movimiento,
yaw/pitch 0, dos segundos de espera y cuatro muestras separadas 500 ms por configuración. Una pasada,
sin control térmico ni CPU dedicada. No es la GM45, Firefox, Android o iPhone; no son FPS sostenidos.

| Configuración | Mediana FPS de cuatro muestras | CPU mediana | Draw calls / triángulos finales |
|---|---:|---:|---:|
| 17.2 Baja, DPR 0,8, tercera | 23 | 1,25 ms | 12 / 33.522 |
| 17.2 Baja, DPR 0,8, primera | 25 | 0,81 ms | 10 / 31.494 |
| 17.3 Baja, DPR 0,8, primera | 25 | 1,05 ms | 10 / 31.494 |
| 17.3 Extremo automático, primera | 45 | 0,98 ms | 10 / 31.494 |
| 17.3 Ultra automático, primera | 37,5 | 2,90 ms | 10 / 31.494 |

Extremo terminó en 320×180 (57.600 px); Ultra en 693×389 (269.577 px). La diferencia de FPS incluye cambiar
resolución y shader; no demuestra una aceleración de CPU ni una garantía de hardware. Los 459 colliders
se conservaron. La penalización de primera persona del usuario no se reprodujo aquí; no se atribuye a una
causa confirmada. El área es una evidencia del coste por píxel, no prueba de que sea el único cuello.

## Comprobaciones

**217 pruebas dirigidas aprobadas en 28 archivos**, incluidas **26 nuevas**. Se conservaron las anteriores;
se actualizaron dos expectativas que prohibían Ultra/cuatro opciones. Tipos, build cliente, servidor y
Pages correctos. No se ejecutó la suite completa ni una simulación prolongada. jsdom avisa que no implementa
HTMLMediaElement.play (sin fallo); Vite avisa sobre futura carga native de configuración, ya existente.

El servidor compilado es **idéntico byte a byte** al de fase 17.2 (SHA-256
`35c4c2294d33a89daabebe52a333addc8866af50b93325760ad55c928b2a9c0b`). Protocolo/mensajes, dos salas,
ocho jugadores/sala y 30 Hz intactos. No requiere parche de servidor ni cambio de protocolo. Sin verificar
alojamiento externo ni desplegar servicios.

Chromium verificó shaders, canvas CSS independiente, apertura táctil real de Ajustes, selector a
844×390/568×320/1280×720 sin desbordamiento y pérdida/restauración WebGL mediante WEBGL_lose_context,
con diagnóstico activo y 240p manual conservados. Sin errores JavaScript. No es una prueba Safari física.

Reproducción básica: `npm run typecheck`, `npm run build`, `npm run build:server`, `npm run build:pages`.
Regresiones nuevas: `npx vitest run tests/phase173Engine.test.ts tests/phase173Graphics.test.ts tests/phase173Resolution.test.ts tests/phase173Ui.test.tsx`.
También se ejecutaron los archivos existentes de gráficos/engine, fase 17.2, fase 17.1/17, cámaras,
controles táctiles/teclado, física/escaleras, avatar/audio, sesión/red, PWA/deploy, vuelo, combate y construcción cliente.

## Límites y prueba física

No se acreditan 20–30 FPS en eMachines ni 60 FPS sostenidos en móviles. No hay medidas físicas WebKit,
GM45/Firefox, térmica, batería, GPU en bytes ni sesiones largas. No se repitieron cargas de ocho clientes;
la comprobación de ocho avatares es visual, no una simulación de red. La caída histórica de iPhone a 1 FPS
sigue sin causa confirmada. Las reducciones nuevas se limitan a render/poses decorativas.

Tras una publicación autorizada: abrir Ajustes → seleccionar Extremo + 240p manual en la laptop, pantalla
completa; comparar 360p y Automática en el mismo lugar y perspectiva. En Android probar Ultra automático;
en iPhone comparar Baja/Normal sin cambiar primero la preferencia habitual. Activar diagnóstico, copiar
informes en el mismo encuadre y anotar dispositivo/navegador/tamaño/calentamiento. Comparar 1ª/3ª persona,
combate/interiores/vuelo/tormenta y retorno de otra aplicación. Si aparece 1 FPS, copiar el registro tras
recuperarse. Probar actualización y arranque offline de la PWA. No desactivar protecciones del navegador.

No se avanzan ramas de despliegue ni main. La beta pública sigue en fase 17.2 hasta autorización.
