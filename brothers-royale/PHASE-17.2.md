# Fase 17.2 — auditoría y optimización preparada

29-11-2026. Base de desarrollo `d4b12b6`, beta `3071080`, build `3acf551b87b74cb6`.
Resultado preparado: **build `842de0eb90b4f7e8`, protocolo v15**. No publicado.
Se conservan 30 Hz, ocho jugadores/sala, dos salas en Render, offline, PWA, perspectivas y calidades.
No se modificaron mapa, lobby, equilibrio, dependencias ni infraestructura.

## Hallazgos corregidos

| Problema concreto | Corrección y regresión |
|---|---|
| El atajo de predicción omitía campos de vault, salida pública y diferencias pequeñas; el anillo retenía trayectorias anteriores a una corrección. | Comparación exhaustiva exacta, historial actualizado en cada replay, ACK regresivos ignorados, copia profunda del descenso. `phase172Prediction` (4 casos). Tres casos iniciales fallaban sobre la base. |
| Munición soltada podía consolidarse con una pila pública y hacerla inmune a su dueño; alejarse fuera del barrido impedía liberar la protección. Consolidación sin visión podía cruzar sólidos. | Separar por dueño, liberar protección independientemente de la consulta local, validar visión entre pilas. Unidades conservadas. `phase172Loot`; dos regresiones reproducidas antes del arreglo. |
| Cada jugador recorría todo el botín y la recuperación llamaba Rapier sobre todos los objetos en un mismo tick. | Índice XZ compartido, mantenimiento al mover/borrar/resetear; recuperación incremental de dos objetos por tick. Misma validación física. `phase172Loot/Measure`. La recuperación de un objeto concreto puede tardar más: 256 objetos necesitan 128 ticks para una pasada. |
| Varias recogidas transmitían inventarios intermedios completos en un tick. | Enviar solo el último snapshot privado por dueño, conservar todos los avisos y eventos públicos. `phase172Server`. |
| Todos los objetos guardados animaban/subían matrices fuera de cámara; superar 256 de una categoría descartaba réplicas lógicas. | Conservar todos los datos, elegir hasta 256 visibles por categoría, frustum/esfera conservadora calculado con la cámara actual y distancia 60 m común a calidades; matrices parciales y colores por cambio. `phase172Render`. |
| Cada edificio borraba el rango GPU pendiente del anterior al cambiar la geometría compartida. Materiales interiores estables se reescribían por frame. | Acumular rangos hasta el upload y omitir escrituras en estado estable. Conservar visibilidad al acabar transiciones. `phase172Render`. |
| SupplyView retiraba la malla antes de que la limpieza general liberase su buffer de instancias. | `InstancedMesh.dispose()` explícito y vaciado de referencias. `phase172Render`. |
| Todos los frames >250 ms eran descartados por el adaptador: a 1 FPS no reducía resolución. Cambiar DPR reasignaba dos veces el canvas. | Contabilizar caídas consecutivas, ignorar tirón aislado; una escritura real por tamaño/DPR, ninguna si no cambia, forzar tras restauración de contexto. `phase172Engine`. |
| Contexto de audio suspendido generaba llamadas resume y fuentes silenciosas repetidas. | Una promesa pendiente y una fuente de desbloqueo, seguimiento/liberación de fuentes activas. `phase172Mobile`; 100 intentos/gestos no acumulan trabajo. |
| Dependencia de AbortSignal.any/timeout fallaba en Safari/WebViews sin estas APIs; listeners de instalación PWA quedaban registrados al desmontar. La conexión pendiente aún aparecía offline. | Timeout con AbortController cancelable, finally de limpieza, listeners desmontables; estado connecting inmediato para bloquear aplicación de actualizaciones. `phase172Mobile/Pwa`. |

## Comparación reproducible

Son conteos de trabajo y bytes locales; **no son medidas de FPS o GPU física**.

| Fixture | Base 17.1 | Preparado 17.2 |
|---|---:|---:|
| 256 pilas separadas, ocho consultas de recogida | 2048 visitas a objetos | 8 candidatos del índice |
| Recuperación de 256 objetos | 256 consultas en un tick | máximo 2/tick; misma pasada distribuida |
| Ocho actualizaciones de inventario × ocho jugadores en un tick | 64 mensajes privados | 8 |
| 300 réplicas de una categoría, solo la última en cámara | conserva 256; anima 256 | conserva 300; anima 1 |
| Matrices de botín, actualización posterior a carga con una instancia visible | buffer completo: 4096 floats | rango: 16 floats |
| Cambio de tamaño asociado a DPR | 2 escrituras del drawing buffer | 1; 0 para notificación repetida |
| 24 frames consecutivos de 1 s, DPR inicial 1,5/mínimo 0,8 | ninguna ventana de adaptación | alcanza el mínimo 0,8 |
| JS+CSS, bytes sin comprimir | 5.721.194 | 5.726.978 |
| JS+CSS, gzip Python nivel 9/mtime=0 | 2.049.630 | 2.051.502 |

Descarga: **+5784 bytes raw / +1872 gzip (+0,09 %)**; no se logró reducción de peso.
Rapier compat conserva 4.335.102 bytes / 1.652.099 gzip (~80,5 % del total). Ya está separado y diferido;
se conserva para evitar cambiar el runtime físico/WASM sin evidencia. La cifra gzip de Vite difiere por
nivel de compresión. No representa necesariamente el Content-Encoding real de Pages.
La preparación beta usa sync-beta existente: mantiene el build anterior y elimina tres chunks de fase 17
obsoletos; no borra cachés ajenas. Sin nuevo empaquetador, dependencias ni cambios al service worker base.

## Validación realizada

**213 pruebas aprobadas en 26 archivos**, incluyendo **22 casos nuevos**. Se conservaron todas las
pruebas anteriores; no se volvió a ejecutar la suite completa de 516 ni los ensayos de suministro de 5 min
ya realizados por Claude. Las regresiones cubren colisiones/escaleras/saltos, recogida/conservación,
reconciliación, audio suspendido, render, PWA, controles existentes y servidor. No son pruebas físicas.
Dos ServerWorld independientes con ocho jugadores cada uno procesaron 60 ticks por mundo; rechazaron
novenos y secuencias duplicadas, mantuvieron posiciones finitas y colas vacías. No equivalen a dos salas
Colyseus bajo carga prolongada. La prueba existente serverPerf sí verificó red/snapshot único con tres clientes.

```bash
npm run typecheck
npx vitest run tests/phase172*.test.ts tests/phase172Pwa.test.tsx tests/phase171.test.ts tests/phase17.test.ts tests/physics.test.ts tests/netcode.test.ts tests/onlineSession.test.ts tests/loot.test.ts tests/lootClient.test.tsx tests/graphics.test.ts tests/mobilePerf.test.ts tests/phase151Audio.test.ts tests/phase15.test.ts tests/serverWorld.test.ts tests/serverPerf.test.ts tests/deploy.test.ts tests/engine.test.ts tests/controls.test.tsx tests/mobileControls.test.tsx tests/cameras.test.ts
npm run build
npm run build:server
npm run build:pages
BR_172_MEASURE=after npx vitest run tests/phase172Measure.test.ts
```

El último comando escribe `/tmp/br172-after.json`. Para comparar candidatos sobre la base, ejecutar ese
mismo archivo de medida en un worktree limpio de `d4b12b6`: el test tolera Map sin índice. `fullVisited`
incluye también la llamada explícita de reparación completa de 256 objetos; descontarla al comparar
recogida. No usar el tiempo de una sola ejecución como benchmark de rendimiento.
`dist/` = `jugar/` byte a byte; 17 rutas de precaché e iconos del manifest comprobados. Beta preparada
idéntica salvo config WSS conservada y chunks de la generación anterior. Sin cambio de protocolo/mensajes.
Aviso no bloqueante de Vite: futura carga native requiere extensiones en imports de configuración; no afecta
los builds actuales y no se cambió configuración por esa advertencia.

## Commits y preparación

- `1db2a88`: autoridad e historial de reconciliación.
- `5f52293`: índice, recogida, presupuesto físico e inventarios finales.
- `deda114`: render, resolución, audio, compatibilidad y ciclo PWA.
- Commit posterior de bundle/documentación en la misma rama.
- Desarrollo local: `codex/brothers-royale-phase17-2`.
- Beta local: `codex/brothers-royale-phase17-2-beta`, basada en `3071080`.

No se actualizan las ramas de despliegue. Render/Pages actuales y main quedan intactos. El usuario
no autorizó publicación de fase 17.2; cualquier despliegue posterior requiere autorización.

## Límites y comprobaciones pendientes

La causa exacta de **60 → 1 FPS en iPhone 13 Pro sigue sin confirmar**. No hay mediciones físicas de
WebKit, memoria GPU en bytes, consumo térmico/batería, tiempos de red o FPS sostenidos. No se hicieron
benchmarks prolongados ni se repitió la auditoría completa de Claude. No se justificó alterar shaders,
LOD del mapa/personajes, zombis o snapshots ya optimizados: se mantuvieron para evitar regresiones.
La comparación exacta prioriza autoridad: puede restaurar/re-simular más que una tolerancia aproximada;
se mide `replayTicks` para evaluar después el coste real en conexiones móviles.

Para una caída real, activar el diagnóstico local existente y copiar el informe tras recuperarse: ahora
incluye geometrías/texturas/programas, resizes, fuentes activas de audio y ticks resimulados además de
FPS/CPU/DPR/objetos/colliders. Registro acotado a 300 muestras/120 eventos, sin telemetría externa. Permite
correlacionar síntomas; estos contadores no prueban una fuga de bytes GPU ni sustituyen Web Inspector.
Pendientes pruebas iPhone Safari/PWA, Android Chrome/PWA, suspensión/retorno, restauración WebGL real,
actualización instalada y nitidez sostenida en partida. No se declara haber alcanzado 60 FPS sostenibles.
