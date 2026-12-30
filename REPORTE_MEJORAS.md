# Reporte de mejoras — Woodframing Pro

**Fecha:** 2026-12-30
**Alcance:** revisión estática de `index.html`, `app.js`, `engine.js`, `styles.css` y `sw.js`. Se verificó la sintaxis de JavaScript y se probaron los flujos principales de cálculo. No se realizó una validación de ingeniería estructural ni una prueba integral en navegadores.

**Estado:** las cuatro mejoras priorizadas se implementaron después de esta revisión. Se agregaron pruebas automatizadas para el cálculo de dinteles y los recursos precargados del service worker.

## Ampliación implementada

Cada pared puede sobrescribir la profundidad general de sección en milímetros; dejar el campo vacío mantiene el valor de Configuración. Cada abertura también puede indicar la altura de canto del dintel en pulgadas (por ejemplo, 4, 8 o 10); si queda vacía, hereda la profundidad de su pared. Estas dimensiones se usan en la validación geométrica, los esquemas y la separación de secciones del plan de corte.

## Resumen ejecutivo

La app ofrece una base amplia para el cómputo geométrico, edición de proyectos y generación de resultados. Hay dos mejoras prioritarias: el ajuste visible de capas de dintel no modifica el cómputo, y la instalación del service worker falla porque intenta precachear archivos que no existen en el repositorio. También conviene reforzar el manejo de importaciones y hacer visibles los errores de persistencia para evitar que el usuario confíe en datos que no quedaron guardados.

## Hallazgos priorizados

### Alta — El ajuste «Capas de dintel» no afectaba los resultados — Corregido

- **Evidencia:** `index.html` ofrece valores simple, doble y triple (`headerLayers`, línea 97); `app.js` lee y guarda ese ajuste (líneas 240 y 722), pero `engine.js` no lo utiliza. `computeOpeningFraming` siempre agrega dos piezas de tipo `Dintel` (líneas 153–164).
- **Impacto:** cambiar el ajuste no cambia el listado de piezas ni el plan de compra, por lo que un cómputo puede discrepar del criterio que eligió el usuario.
- **Mejora:** definir claramente qué significa cada capa y aplicarlo en la geometría, validaciones, visualizaciones y exportaciones; si aún no está soportado, quitar o deshabilitar temporalmente el selector y explicarlo en la interfaz.
- **Verificación realizada:** el mismo caso de cálculo con `headerLayers` en 1, 2 y 3 produjo en todos los casos 2 dinteles y 23 piezas estructurales.

### Alta — El service worker no podía instalarse con los archivos anteriores — Corregido

- **Evidencia:** `index.html` enlaza `manifest.webmanifest` e `icon.svg` (líneas 7–8); `sw.js` añade además ambos archivos y los iconos PNG a `CORE_ASSETS` (líneas 3–6). Ninguno de esos cuatro archivos está presente en el repositorio. La instalación espera `cache.addAll(CORE_ASSETS)` (línea 8), que falla si falta cualquier recurso.
- **Impacto:** no se instala el service worker ni queda disponible el modo offline; también fallan las referencias de manifiesto e icono.
- **Mejora:** agregar y versionar los recursos requeridos o ajustar `CORE_ASSETS` a los archivos realmente publicados. Añadir una comprobación automatizada que confirme que cada URL precacheada responde correctamente.

### Media — Importaciones sin validación completa ni aplicación atómica — Corregido

- **Evidencia:** las rutas de importar/restaurar aceptan objetos JSON y llaman a `normalizeProject` (`app.js`, líneas 390–404 y 426–450); la normalización presupone estructuras concretas para paredes y aberturas (líneas 128–155). En la importación de varios proyectos se incorporan elementos uno a uno antes de validar el conjunto completo.
- **Impacto:** un archivo incompleto o mal formado puede producir errores a mitad de operación, dejar datos parciales en memoria o interrumpir la interfaz.
- **Mejora:** validar versión, tipos, IDs, límites numéricos y estructura de todos los proyectos antes de modificar el estado; normalizar una copia y confirmar la operación completa antes de persistirla. Mostrar errores específicos y mantener intactos los datos existentes si la validación falla.

### Media — Los errores de guardado no se comunicaban en la interfaz — Corregido

- **Evidencia:** `persist()` captura el error y solo escribe una advertencia en consola (`app.js`, línea 231). Los cambios de preferencias también descartan silenciosamente errores de almacenamiento (`app.js`, líneas 98–99).
- **Impacto:** ante cuota agotada, almacenamiento bloqueado o permisos restringidos, la app puede seguir aceptando cambios que se perderán al cerrar o recargar.
- **Mejora:** propagar un resultado de guardado y mostrar un aviso persistente cuando falle; distinguir entre cambios guardados y cambios pendientes, y ofrecer exportar una copia de respaldo.

## Secuencia recomendada

1. Corregir el contrato de capas de dintel y agregar pruebas de cálculo para las opciones simple/doble/triple.
2. Restaurar el modo PWA con recursos presentes y una verificación de precacheo.
3. Endurecer importación/restauración con validación integral y cambios atómicos.
4. Añadir feedback de persistencia y pruebas para cuota/almacenamiento no disponible.

## Validación efectuada

- `node --test tests/engine.test.js`: 5 pruebas aprobadas (capas de dintel, altura de canto, profundidad por pared, recursos de precache y manifiesto/icono).
- `node --check app.js`, `node --check engine.js` y `node --check sw.js`: sin errores de sintaxis.
- `git diff --check`: sin errores de formato.
- Prueba local de interfaz: guardó 8 pulgadas en el dintel y 64 mm para una pared; ambos valores aparecieron en los resultados y el plan de corte.
- No se ejecutó una prueba integral en navegador ni una validación de ingeniería estructural.
