# Arquitectura de `elecciones-panel`

Documento de referencia de cómo está montado el panel: qué hay en cada
carpeta, cómo viajan los datos desde el pipeline hasta la pantalla, y qué
decisiones están tomadas a propósito para que nadie las deshaga sin saberlo.

Las normas transversales del workspace (marca, densidad, mobile-first,
criterios de datos) están en `GENERALES_29N/../AGENTS.md` y manda ese fichero.
Aquí solo está lo propio de este proyecto.

---

## 1. Qué es y qué no es

Un **sitio estático** de SvelteKit (`adapter-static`) desplegado en GitHub
Pages. Visualiza los resultados de las Generales del 29 de noviembre: Congreso,
Senado, participación, resultados por provincia y municipio, y un simulador de
pactos.

Tres límites que definen todo lo demás:

- **No hay servidor.** Ni endpoints, ni sesiones, ni `+page.server.ts`. Todo
  se prerenderiza en el build y el navegador hace el resto.
- **No procesa datos.** El panel lee JSON ya calculados. Toda la lógica de
  normalizar siglas, agregar votos o repartir escaños vive en
  `../elecciones-datos`. Si una cifra está mal, se arregla allí.
- **No lleva secretos.** Todo lo que entra en el bundle es público por
  definición. Las credenciales de la API del Ministerio son cosa de
  `elecciones-datos` y nunca llegan aquí.

Actualizar los datos de la noche electoral es: nuevo JSON en `static/data/` →
`npm run build` → `npm run deploy`. Sin tocar código. Eso es deliberado: un
`fetch` en vivo contra una hoja de cálculo o una API externa ya provocó una vez
datos incoherentes al recargar (media página con datos viejos y media con
nuevos). El build + deploy garantiza que lo publicado es un conjunto coherente.

---

## 2. Estructura de carpetas

```
elecciones-panel/
├── src/
│   ├── app.html                  # plantilla HTML (lang="es"); el favicon se inyecta en +layout
│   ├── app.css                   # tokens de diseño en :root + estilos base (60 líneas, no crece)
│   ├── app.d.ts                  # tipos globales de SvelteKit (sin usar todavía)
│   ├── routes/                   # el router: una carpeta = una URL
│   └── lib/                      # todo lo reutilizable, accesible con el alias #lib/*
│       ├── assets/               # favicon.png, logo-newtral.png
│       ├── components/           # 27 componentes .svelte, directorio plano
│       ├── config.ts             # interruptores de lanzamiento
│       ├── data.ts               # fetch + caché + tipos de todos los JSON
│       ├── format.ts             # formato de números es-ES
│       ├── geo.ts                # proyección y paths SVG para los mapas
│       ├── lideres.ts            # foto + nombre de líder por sigla
│       ├── ticker-content.ts     # titulares del ticker (fijos y calculados)
│       └── compartir-imagen.ts   # generación de PNG en <canvas> para redes
├── static/                       # se sirve tal cual, sin pasar por el bundler
│   ├── .nojekyll
│   ├── robots.txt
│   └── data/                     # los JSON y geojson que produce elecciones-datos
├── docs/arquitectura.md          # este documento
├── vite.config.ts                # adapter-static + paths.base condicional
├── tsconfig.json                 # strict + mapeo de #lib/* para que `npm run check` funcione
├── package.json                  # scripts, deps y el mapeo de imports #lib/*
├── .npmrc  .vscode/  LICENSE  README.md
└── (generado, nunca se versiona) node_modules/  .svelte-kit/  build/
```

### Por qué `components/` es plano

36 ficheros en un solo directorio (28/11), sin `charts/`, `ui/` ni `layout/`. Es una
decisión, no un descuido: los nombres ya dicen el dominio (`HemicicloSenado`,
`TablaPartidos`, `AvancesParticipacion`) y el agrupamiento real que importa es
por **vista**, que ya está explícito en el `routes/` y en los componentes
`*View`. Repartirlos en subcarpetas obligaría a tocar todos los imports para
ganar poco, y la regla del workspace es un componente, una responsabilidad, un
archivo — eso ya se cumple. Si algún día pasan de ~40, se revisa.

### Por qué `#lib/*` y no `$lib`

El proyecto usa el mapeo de imports de Node (`"imports"` en `package.json`:
`#lib/*` → `./src/lib/*`) en vez del alias `$lib` de SvelteKit. Los dos
funcionan; lo importante es **no mezclarlos**, y hoy todo el código usa
`#lib/*`. TypeScript no resuelve por sí solo ese subpath a los `.ts` de origen,
así que `tsconfig.json` lleva el `paths` equivalente: sin él, `npm run check`
reporta un centenar de falsos "Cannot find module '#lib/data'" y deja de servir
para nada.

---

## 3. Flujo de datos

```
elecciones-datos                      elecciones-panel
─────────────────                     ─────────────────
API del Ministerio
   │  (scrapers)
   ▼
data/raw/*.csv
   │  (procesado)
   ▼
static/data/*.json  ──────────────►  data.ts (fetch + caché en memoria)
                                        │
                                        ▼
                                     componentes de vista (*View)
                                        │
                                        ▼
                                     piezas visuales (barra, tabla, mapa…)
```

Reglas del tramo del panel:

- **Siempre `fetch` en tiempo de ejecución, nunca `import` estático** de un
  JSON. Un `import` metería los datos en el bundle y obligaría a recompilar
  lógica para cambiar una cifra.
- **La ruta se construye con `asset()` de `$app/paths`** (no con `base`, que
  en SvelteKit 3 ya no se exporta para esto). Para rutas que se arman en
  tiempo de ejecución — un código de provincia que viene de la URL — hay que
  usar `assetDinamico()` de `data.ts`: `asset()` tipa su argumento con la
  lista literal de ficheros de `static/`, y una plantilla dinámica no encaja
  ahí aunque el fichero exista. El `as` queda encerrado en ese helper para que
  el resto de rutas sí las siga comprobando el compilador.
- **`cache: 'no-cache'` en todos los `fetch`.** Con `force-cache` el navegador
  puede servir indefinidamente un JSON viejo aunque el fichero en disco haya
  cambiado; el síntoma (un campo que "no existe" en el objeto recibido) parece
  un bug de datos y no lo es.
- **Un solo módulo hace los `fetch` de datos: `data.ts`**, con caché en
  memoria por fichero, para que varios componentes de la misma vista no
  dupliquen la petición. Los mapas sí hacen su propio `fetch` del `.geojson`
  que les toca, porque son los únicos que lo usan.
- Esa caché es **por sesión de pestaña**: tras un deploy con datos nuevos hay
  que recargar. No hay recarga periódica todavía (ver §11).

### Ficheros de `static/data/`

Tres grupos, y la diferencia importa porque el `predeploy`
(`scripts/comprobar-fuente.mjs`) los trata distinto: si faltan **todos** los de
la jornada es el estado válido de antes del escrutinio y pasa con un aviso; si
faltan **algunos**, aborta (publicaría una mezcla de datos nuevos y viejos); y
si falta uno **del repo**, aborta, porque eso solo puede ser que alguien lo haya
borrado.

**De la jornada** — los regenera el pipeline en cada vuelta, y hoy no están, a
propósito (el panel se publica vacío hasta el domingo):

| Fichero | Contenido | Lo escribe |
|---|---|---|
| `resultados29n.json` | Congreso: nacional + 19 comunidades + 52 provincias, con comparativa 23J | `congreso_29n.py` |
| `resultadosSenado29n.json` | Senado: nacional + provincias + las 60 circunscripciones | `senado_29n.py` |
| `participacion29n.json` | Participación nacional y por provincia, con los tres cortes. **Todas las cifras de 23J van sobre CER** — ver abajo | `participacion_29n.py` |
| `resultados-municipios-29n/<cod>.json` | Resultados por municipio, uno por provincia (52) | `congreso_29n_municipios.py` |
| `resultados-municipios-senado-29n/<cod>.json` | Ídem para el Senado | `senado_29n_municipios.py` |
| `participacion-municipios-29n/<cod>.json` | Ídem para participación | `participacion_29n_municipios.py` |

**Del repo, pero generado** — dato fijo que no depende del escrutinio. Es lo que
permite que el panel se vea a las 20:00, con la Cámara saliente en la tabla y el
hemiciclo y los mapas en el gris de "sin escrutar":

| Fichero | Contenido | Lo escribe |
|---|---|---|
| `anterior-congreso.json`, `anterior-senado.json` | Composición de 23J, de los ficheros `ANT` | `anterior_29n.py` |
| `escanos-congreso-provincias.json` | Diputados a elegir y nombre, por provincia | `generar_tablas_provincias.py` |
| `ccaa-provincias.json` | Provincia → comunidad autónoma | `generar_tablas_provincias.py` |
| `indice-municipios.json` | Índice plano de 8.132 municipios para el buscador | `generar_indice_municipios.py` (ver el aviso de abajo) |
| `provincias.geojson` | Geometría de las 52 provincias, simplificada | `generar_geometria_provincias.py` |
| `ccaa.geojson` | Geometría de las 19 comunidades, disuelta de la anterior | `generar_geometria_ccaa.py` |
| `municipios/<cod>.geojson` | Geometría municipal, una por provincia | `generar_geometrias_municipios.sh` |

Las tablas y geometrías de provincia **estuvieron hechas a mano** hasta el
27/11/2026, y costó caro: el reparto de diputados publicado era el de 23J
—Madrid 37 en vez de 38— y las dos versiones sumaban 350, así que no había
comprobación que pudiera notarlo. Ahora se derivan del propio fichero del
Ministerio y `generar_tablas_provincias.py --comprobar` las contrasta sin
escribir. El por qué completo, en
`GENERALES_29N/elecciones-datos/docs/flujo-de-datos.md`.

**`indice-municipios.json` tiene un solo escritor desde el 27/11**, y el aviso
que había aquí —que el procesado lo pisaba en cada vuelta— **era un falso
positivo**. Lo genera `generar_indice_municipios.py` desde la cartografía del
INE, con los nombres en orden natural (`La Acebeda`), que para un buscador es lo
que hace falta.

Lo que había en `congreso_29n_municipios.py` era una función **sin llamar**,
dejada a propósito para documentar por qué el índice ya no se generaba ahí. Un
repaso leyó su línea de escritura y dio por hecho que seguía pisando el fichero.
No lo hacía. La lección quedó en el `AGENTS.md` de la raíz: **una función muerta
que escribe un fichero publicado no es documentación, es una trampa**; el porqué
se conserva igual de bien en un comentario y entonces no hay cuerpo que nadie
pueda volver a llamar.

Sí había un segundo escritor vivo, y era otro: `historico/congreso_23j_municipios.py`
escribía el índice **directo a `static/data/`**, sin pasar por `comun.salida()`,
con los nombres del Excel del Ministerio. No está en ningún script de la noche,
pero el Excel sigue en `data-23j/` y lanzarlo pisaba el índice publicado sin dar
un solo error. Quitado. Comprobado con el `md5` del fichero publicado antes y
después de una vuelta municipal real.

### Las cifras de 23J de participación van sobre CER — y hay dos nombres a propósito

Si añades una pieza que compare participación con 2023, esto es lo único que hay
que saber: **los campos sin sufijo llevan la base comparable y son los que se
pueden restar.**

| Campo | Base | Para qué |
|---|---|---|
| `participacionPctAnterior`, `censoAnterior`, `votantesAnterior` | **CER** (sin voto exterior) | lo que se compara |
| `participacionPctAnteriorConCera`, `censoAnteriorConCera` | censo con C.E.R.A. | **solo auditar**, no comparar |

El motivo es que el censo de 23J que publicó el Ministerio **incluye** los
2.328.260 españoles residentes en el exterior y el servicio del 29N **no los
reporta en absoluto** (su censo nacional cuadra al dígito con la suma de sus
8.132 censos municipales). Son dos bases y restar una de la otra da un delta que
no existe: **3,82 puntos** en el nacional y hasta **19,21 en Ourense**, porque el
CERA es el 40,7 % de su censo de residentes y el 1,8 % del de Ciudad Real.

Hasta el 27/11 los campos de primer nivel traían la base con CERA mientras que
los de cada corte traían la buena, así que el JSON publicaba dos cierres de 23J
distintos a la vez. Ningún componente leía los de primer nivel —todos van por
`avances[]`— así que no se publicó nada mal, pero era el campo con el nombre más
obvio esperando a que alguien lo cogiera.

La cifra de cierre que usa el panel es **70,41 %**, corroborada el 27/11 contra
la que publicó **RTVE (70,4 %)**. El 66,59 % que citó la mayoría de la prensa es
el mismo votante sobre el otro censo: ninguna es un error, pero solo una es
comparable. Lo guarda `elecciones-datos/tests/test_base_censal.py`.

El recorrido completo al revés —qué script escribe cada JSON y qué componentes
acaba pintando— está en
`GENERALES_29N/elecciones-datos/docs/flujo-de-datos.md`, que es el único sitio
donde se cruzan los dos repos.

Los JSON de **23J** que este documento describía como contenido de prueba ya no
existen en el panel: se borraron al dejarlo vacío para publicar, y
`FUENTE_DATOS` está en `'29n'`. Los scripts que los generaban siguen en
`elecciones-datos/pipeline/procesado/historico/` y se pueden volver a lanzar
—son cadenas y el orden importa, ver su `README.md`—, pero el panel ya no los
lee.

### De qué convocatoria se leen los datos: `FUENTE_DATOS`

`src/lib/config.ts` tiene un segundo interruptor manual, independiente de
`ESCRUTINIO_ABIERTO`:

```ts
export const FUENTE_DATOS: '23j' | '29n' = '23j';
```

Responden a preguntas distintas y por eso son dos: `FUENTE_DATOS` decide **qué
datos se leen**, `ESCRUTINIO_ABIERTO` **qué partes se enseñan**.

La conmutación es solo un cambio de ruta, en la tabla `FICHEROS` de `data.ts`.
Funciona porque los JSON del 29N son un **superconjunto** de los de 23J: mismas
claves más `pctEscrutado`, `numEnvio` y `horaTotalizacion` (comprobado fichero a
fichero el 18/11/2026). Los componentes no saben de qué convocatoria leen, y los
getters se llaman `getResultados()`, `getParticipacion()` y
`getResultadosSenado()` — sin el sufijo `23j` que tenían, que habría pasado a
ser mentira.

Los campos nuevos están tipados como **opcionales**, así que una pieza que los
use tiene que decidir qué hace cuando no están. `EscrutinioHeader` y
`CompartirResultados` caen al **0 %**, que es lo escrutado antes de empezar, y
al sello de fecha de la cita (`SELLO_PREVIO` en `config.ts`); en cuanto el JSON
trae `pctEscrutado` y `horaTotalizacion`, manda el fichero. Aquí hubo un
`ESCRUTINIO_SIMULADO = 92.3` rotulado "(simulado)" y se quitó: un 92,3 % en la
cabecera de un panel electoral se lee de un vistazo y el rótulo entre
paréntesis no.

**Por qué es manual y no automático.** Ni por fecha (el reloj del navegador del
visitante no es de fiar) ni por "usa el del 29N si existe": un `fetch` que cae
al de 23J cuando el del 29N da 404 publicaría datos de otra convocatoria con
apariencia de actuales, y podría cambiar de fuente a mitad de la noche si una
petición falla.

Como el fallo que eso evita es invisible en build (`vite build` no hace `fetch`
y `svelte-check` no mira `static/`), hay una comprobación aparte en
`scripts/comprobar-fuente.mjs`, enganchada a `predeploy`.

**Y no es "faltan ficheros, aborta": distingue tres casos**, porque el riesgo de
cada uno es distinto.

| Caso | Qué hace | Por qué |
|---|---|---|
| Faltan **todos** los datos de la jornada | Pasa, con un aviso grande | Es el panel previo: tabla y hemiciclo enseñan la Cámara saliente desde los `anterior-*.json` y los mapas van al gris de "sin escrutar". Es lo que se publica antes de que empiece el escrutinio |
| Faltan **algunos** | Aborta con código 1 | Es el caso peligroso: publica una mezcla de piezas con datos y piezas vacías, o con los de la vuelta anterior. Es el fallo que llevó a escribir esta comprobación |
| Falta algo **del repo** (geometría, tablas fijas, `anterior-*`) | Aborta con código 1 | Eso no lo genera ningún script: si falta, alguien lo ha borrado |

Hasta el 25/11 el primer caso también abortaba, y eso dejaba **el panel previo
sin poder desplegarse** — justo el estado para el que se hizo todo el trabajo de
"verse sin datos de la jornada". La distinción no necesita un interruptor nuevo:
"todos ausentes" es un estado coherente y "algunos ausentes" no lo es nunca.

**La unidad de "completo" es la familia, no el fichero.** El 29N los datos
llegan en dos momentos (`--participacion` por la tarde, `--escrutinio` desde las
21:00) y `--rapido` salta los municipales a propósito, así que publicar con
participación y sin escrutinio es correcto. Lo que hay que parar es que falte
**parte** de una familia, porque eso sí publica una mezcla.

**I1, cerrado el 27/11.** Lo que faltaba y lo que enseñó:

- **`municipios/` entró en la lista del repo**, y no basta con que la carpeta
  exista: se cuentan los **52 geojson**. Un `mapshaper -split` interrumpido deja
  provincias sin su fichero y el síntoma es un mapa en blanco **solo** en esas,
  con un 404 por provincia que nadie mira la noche electoral.
- **El municipal del Senado faltaba entero**, y la lección es sobre el propio
  modelo: ponerlo como **familia aparte no arreglaba nada**, porque una familia
  ausente del todo es un estado válido (es `--rapido`), así que "falta el del
  Senado" salía como aviso y el `predeploy` pasaba en verde. Va en la **misma
  familia** que el del Congreso, y entonces la aritmética dice lo correcto en
  los tres casos: las dos presentes = completa, ninguna = `--rapido`, **una sola
  = a medias y aborta**. La invariante que lo sostiene: ningún modo del script
  escribe una sin la otra.
- **La cuenta de 52 se extendió a las cuatro carpetas** por provincia. Solo se
  contaba la del escrutinio del Congreso.
- Y un copia-pega encontrado de paso: la familia "participación por municipio"
  de la rama de **23J** apuntaba a `participacion-municipios-29n/`, una carpeta
  del 29N. 23J no tiene participación municipal —ningún script la genera—, así
  que daba las dos señales falsas posibles. Entrada eliminada.

Probados uno a uno los seis casos, incluido el que I1 venía a cerrar (municipal
del Congreso presente y del Senado ausente: aborta).

### De qué carpeta se leen: `DATOS_SIMULADOS`

Un tercer interruptor manual, ortogonal a los otros dos:

```ts
export const DATOS_SIMULADOS = false;
```

`FUENTE_DATOS` dice de qué **convocatoria** se lee; esto, de qué **carpeta**:
`static/data-simulado/` en vez de `static/data/`. Los nombres de fichero dentro
son los mismos, así que es un cambio de prefijo en `rutaDe()` (`DIR_DATOS` en
`data.ts`) y ningún componente sabe de esto.

Ahí escribe el pipeline cuando el snapshot no es publicable — el generado por
`elecciones-datos/scripts/simular_desde_23j.py` y los del rodaje y el simulacro
(`meta.json` con `simulado` o `pruebas`). Es lo que permite revisar el panel con
marcas, colores y geografía reales antes de que el servicio del Ministerio sirva
envíos con contenido. Qué contiene y cómo se genera, en
`elecciones-datos/docs/flujo-de-datos.md`.

**La geometría y las tablas fijas siguen leyéndose de `static/data/`**: las deja
el repo, no el pipeline, y los componentes las piden por su ruta directa sin
pasar por `rutaDe()`.

`scripts/comprobar-fuente.mjs` **aborta el `predeploy`** si este interruptor
está en `true`. No es un aviso: desplegar así publicaría cifras que no son
resultados con toda la apariencia de serlo, que es lo que pasó el 23/11 cuando
un snapshot de rodaje se bajó sin `--pruebas` y entró directo al panel sin que
nada lo impidiera.

### `null` no es `0`

`escanosAnterior` y `pctVotosAnterior` son `number | null`. `null` significa
"no comparable": esa marca no se presentó así en la convocatoria anterior. La
UI pinta `—`, nunca un `+X`/`-X` inventado. `0` solo es válido cuando el
partido sí se presentó y no sacó representación. Lo mismo con los avances de
participación: un corte pendiente va a `null`, no a `0`, porque `0 %` sería un
dato real y falso.

---

## 4. Rutas y composición

`routes/` solo enruta y pone el `<title>`: cada `+page.svelte` monta su
componente `*View` y nada más. Así la vista es un componente normal,
testeable y reutilizable, y el router no acumula layout.

| URL | Página | Vista | Monta |
|---|---|---|---|
| `/` | `+page.svelte` | `CongresoView` | `BarraEscanos`, `TablaPartidos`, `Hemiciclo`, `MapaTerritorios` (+ `MapaMunicipios` como snippet), `CompartirResultados`, y los tres teasers |
| `/senado` | `senado/+page.svelte` | `SenadoView` | `BarraSenado`, `TablaSenado`, `HemicicloSenado`, `MapaTerritorios` (+ `MapaMunicipiosSenado` como snippet) |
| `/senado/provincias` | `senado/provincias/+page.svelte` | `SenadoProvinciasView` | `SelectorProvincia`, `MapaTerritorios` con `nivelInicial="provincia"` y `buscadorArriba` (+ `MapaMunicipiosSenado` como snippet) |
| `/provincias` | `provincias/+page.svelte` | `ProvinciasView` | `SelectorProvincias` (que a su vez monta `MapaMunicipios`) |
| `/participacion` | `participacion/+page.svelte` | `ParticipacionView` | `AvancesParticipacion`, `MapaParticipacion`, `RankingParticipacion` |
| `/pactos` | `pactos/+page.svelte` | `PactosView` | `SimuladorPactos` |
| `/batalla` | `batalla/+page.svelte` | `BatallaView` | todo en un componente: portada, tira de las tres más reñidas, mapa de aspirantes, lista de 52 y nota metodológica |

`+layout.svelte` monta lo compartido y no se remonta al navegar:
`EscrutinioHeader` (faldón con logo y "en directo"), `ChamberTabs` (pestañas
Congreso/Senado, gateadas por el interruptor) y `TickerUltimaHora`. También
inyecta el favicon y carga `app.css`.

`+layout.ts` tiene `export const prerender = true`, requisito de
`adapter-static`: sin eso no hay HTML que publicar.

**Varias vistas = varias rutas, no condicionales.** Congreso y Senado son
rutas distintas con URL propia y botón atrás del navegador, no un `{#if}`
dentro de un componente gigante.

### `/batalla` — por qué no lleva ninguna barra

La vista ordena las 52 provincias por `votosFaltantes / censoSinEscrutar` (lo
que ordena y lo que se publica, en "votos de cada mil electores pendientes") y
**no tiene ni una representación gráfica de esa magnitud**. No es un olvido: se
intentaron tres y las tres se descartaron con los datos delante.

| Intento | Por qué no |
|---|---|
| Barra parte-sobre-total (ancho = pendientes, relleno = hueco) | La proporción arranca en 1,1 por mil, o sea un relleno del 0,11 %: todas las barras salían vacías. Y se leía al revés — más vacía, más reñida. |
| La misma barra normalizada al máximo de la lista | La proporción va de 1,1 a 344 por mil, un factor 300: las cinco primeras filas, que son las que importan, se pegaban todas al suelo de la escala. |
| Filete de ancho variable entre las dos marcas | Igual, y separarlas exigía escala no lineal (raíz), con la que un largo ya no se puede comparar como cantidad. |

La conclusión, que vale para cualquier pieza futura: **una longitud no puede
representar una magnitud cuya distribución abarca dos órdenes de magnitud y
cuyo interés está en la cola corta.** La fila se resolvió en prosa —"FA está a
167 votos de quitarle el escaño a PSOE", con las dos marcas en pastillas de su
color— y la proporción va como cifra en la esquina del pie, para poder auditar
el orden desde la propia fila.

El umbral `ESCRUTINIO_BATALLA_FIABLE` (en `config.ts`) decide cuándo la vista
publica el recuento de escaños en disputa: por debajo no lo publica, porque con
el escrutinio bajo salen las 52. El porqué, medido, está en el propio
`config.ts`.

### El Senado va a escala de 209, y no se publica el total de la Cámara

`BarraSenado` y `HemicicloSenado` se escalan sobre los **209 senadores de
elección directa**, que es lo que se decide en las urnas y lo único que el panel
puede contar la noche electoral.

**209 y no los 208 de 23J**, porque en el 29N **Formentera pasa a ser
circunscripción propia**: 47 provincias × 4 + Mallorca, Gran Canaria y Tenerife
× 3 + ocho islas menores × 1 + Ceuta y Melilla × 2 = 209, en 60
circunscripciones. Se dio por buena la cifra de 23J durante toda la preparación
y el síntoma fue desconcertante: el procesado avisaba de "209 escaños de 208" y
parecía un fallo del recuento del Ministerio cuando el que estaba mal era
nuestra constante. **Este número cambia entre convocatorias: compruébalo siempre
contra el dossier de prensa oficial**, que lo da junto al de la anterior.

Los designados por los parlamentos autonómicos no ocupan sitio en el gráfico:
llegan semanas después, cada parlamento con sus plazos. Y **su número no se
publica** (decisión del equipo del 27/11): sale del padrón —uno por comunidad
más otro por millón de habitantes, art. 69.5 CE—, han sido 57 y 58 en distintas
legislaturas, y con la población de 2026 podrían ser 59 o 60, lo que movería la
mayoría de 134 a 135. Una cifra así, publicada sobre un supuesto, es de las que
se citan. La nota al pie dice que hay designados **sin dar número**.

De ahí se sigue el único umbral que el gráfico puede marcar: **la mitad de los
electos, 105 de 209** — y hay que rotularla como tal y decir expresamente que no
es la mayoría absoluta, porque quien pase de 105 no controla el Senado. De paso
resuelve la aritmética: la mitad de los electos cae por construcción en el centro
del dibujo, mientras que una mayoría contada sobre la Cámara completa caería en
el 64 % de la escala y la marca se iría a la derecha sin explicación posible.

Ese umbral va **en el centro del hemiciclo, no rotulado sobre el arco**: la raya
marca dónde cae, y el número con su rótulo van en medio del semicírculo, como en
el del Congreso. Ponerlo en los dos sitios es el error fácil — el mismo número
dos veces se lee como dos umbrales distintos.

`HemicicloSenado` dibuja **un cuadrado por senador** — 209 celdas en 6 arcos
concéntricos, cada una girada hacia el centro — en vez de los arcos continuos
del Congreso, porque en el Senado la unidad real es el senador individual: se
elige por voto limitado, candidato a candidato. El reparto de celdas por fila
va en proporción al radio y cuadra el resto por resto mayor, para que la suma
sea exactamente 209; si sobra o falta una celda, el recuento de la cámara deja
de cuadrar y se nota. El `viewBox` arrancaba en `y=-24` para dejar hueco a la
etiqueta del umbral, que caía en lo alto del arco y se salía del lienzo; al
mover ese rótulo al centro (27/11) esas 24 unidades eran aire muerto que
encogía el dibujo, así que el `viewBox` vuelve a empezar en 0 —lo más alto que
hay ahora es el extremo de la raya del umbral.

En `BarraSenado`, el `padding-top` de `.barra-wrap` **tiene que valer lo que
mide la etiqueta del marcador más su margen** (hoy 26px para dos líneas): la
línea vertical se apila justo debajo del texto, así que si ahí falta espacio el
texto baja y pisa la barra. Al cambiar el rótulo, recalcularlo.

### El caso especial de `/provincias`

8.000+ municipios, y **ni una ruta por municipio**: prerenderizar una página
por cada uno dispararía el build y el peso del sitio en puro boilerplate. En su
lugar, una sola vista que lee el territorio de la query string
(`?cod=28&muni=28079`) y lo resuelve en el cliente. Es igual de enlazable y
compartible que una ruta real.

Esa query string se sincroniza con `replaceState` **de forma imperativa, dentro
del manejador del clic** — nunca desde un `$effect` que lea y escriba
`page.url` a la vez. Un efecto así se vuelve a disparar a sí mismo en bucle y
cuelga la pestaña; pasó exactamente en este proyecto.

---

## 5. Los módulos de `src/lib`

| Módulo | Responsabilidad | Nota |
|---|---|---|
| `config.ts` | Los tres interruptores manuales —`ESCRUTINIO_ABIERTO`, `FUENTE_DATOS`, `DATOS_SIMULADOS`— más `SELLO_PREVIO`, `CONVOCATORIA`, `MINUTOS_PARA_AVISAR` y el umbral que se puede mover la propia noche (`ESCRUTINIO_BATALLA_FIABLE`) | ver §4 y §6 |
| `data.ts` | Un getter por fichero (`getResultados()`, `getParticipacion()`, `getResultadosSenado()`, `getResultadosMunicipios(cod)`…), su caché, los tipos de todos los JSON, y `assetDinamico()` | es el contrato entre panel y pipeline: si cambia un JSON, se cambia aquí. Los nombres no llevan convocatoria: de qué año se lee lo decide `FUENTE_DATOS` |
| `format.ts` | `formatMiles()` | `toLocaleString('es-ES')` **no** pone el punto de millar cuando hay un solo dígito antes del primer grupo (`9500` → `"9500"`, pero `15000` → `"15.000"`); es comportamiento real del CLDR, por eso el helper lo fuerza a mano |
| `geo.ts` | `computeBounds`, `fitBox`, `project`, `featurePaths` y los tipos de GeoJSON | proyección equirrectangular con corrección de Mercator (`x *= cos(latMedia)`), suficiente para España a esta escala: sin D3 ni Leaflet |
| `lideres.ts` | Sigla → `{nombre, foto}` | solo URLs verificadas con `HEAD` **y** con CORS (ver §7). En `assets/politicians/` hay copias locales de los cinco líderes como respaldo: hoy no las referencia nadie, pero una imagen del propio bundle es del mismo origen y no depende de que un tercero siga sirviéndola la noche electoral — no borrarlas por "están sin usar" |
| `ticker-content.ts` | Titulares fijos (antes de abrir) y calculados a partir de los JSON ya en memoria | el contenido en directo se deriva de los datos, no de una plantilla que alguien rellene en cada actualización |
| `compartir-imagen.ts` | Helpers de `<canvas>`: texto, insignia de líder, recorte al contenido, exportar/compartir | ver §7 |

`src/lib/index.ts` ya no existe: era el placeholder de la plantilla de
SvelteKit y nadie importaba `#lib` a secas. Lo que se comparte se importa por
su módulo concreto (`#lib/data`, `#lib/geo`…), que deja claro de dónde sale
cada cosa.

---

## 6. El interruptor de lanzamiento

`config.ts` → `ESCRUTINIO_ABIERTO`. Un booleano manual, **no una comprobación
de fecha/hora**: no se puede depender de que el reloj del navegador de cada
visitante sea de fiar. Cambiarlo a `true`, build y deploy *es* el mecanismo de
"abrir" el panel la noche electoral; no hay ningún otro paso.

Con `false` quedan ocultos:

- el `%` de escrutinio y su barra de progreso en `EscrutinioHeader` (el resto
  del faldón, logo y "En directo" incluidos, se queda visible a propósito);
- las pestañas Congreso/Senado (`ChamberTabs`, desde `+layout.svelte`);
- el acceso de vuelta a Congreso desde `ParticipacionView`;
- los titulares calculados del ticker, que pasan a una lista de frases fijas.

**Cada pieza importa el flag y decide por sí misma qué mostrar en su lugar.**
No hay un componente central de "modo apagado" que envuelva el panel: eso
obligaría a que una sola pieza supiera de todas las demás.

Al añadir algo nuevo, la pregunta es si debería nacer gateado: cualquier cosa
que dependa de datos reales de la jornada, sí; algo que tiene sentido aunque el
escrutinio no haya empezado (el simulador de pactos), no.

Mientras no hay escrutinio real no se rellena nada: el faldón enseña **0 %** y
el sello de fecha de la cita (`SELLO_PREVIO`). El `ESCRUTINIO_SIMULADO = 92.3`
que hubo aquí se eliminó por el motivo que explica §5.

---

## 7. Imagen para compartir en redes

Dos puntos generan un PNG dibujado **entero en un `<canvas>` en el cliente**,
sin backend ni servicio de imágenes: `CompartirResultados` (home) y
`SimuladorPactos` ("compartir mi apuesta"). Ambos usan
`compartir-imagen.ts` y `lideres.ts`; `CompartirResultados` además reutiliza la
proyección y los paths de `geo.ts` convertidos a `Path2D`, para no duplicar
lógica de mapa entre la versión interactiva y la imagen.

Tres cosas que hay que saber antes de tocarlo:

- **Texto en canvas:** `fillText(t, x, y)` toma `y` como línea base, y el glifo
  sube por encima una cantidad que depende del tamaño de fuente (con 130px son
  ~100px). Sumar huecos fijos a ojo se queda corto en cuanto cambia el cuerpo
  de letra y un bloque grande se come el de arriba. Los helpers reciben y
  devuelven siempre el **borde superior** del bloque, calculado del tamaño real
  (`ascenso ≈ 0.78 × fontSize`, `descenso ≈ 0.22 × fontSize`).
- **CORS manda sobre la foto.** Una imagen de un host que no manda
  `Access-Control-Allow-Origin` deja el lienzo *tainted* y revienta
  `toBlob`/`toDataURL` con `SecurityError`. El bucket `s3transparentia` de
  Newtral **no** la manda; `live.staticflickr.com` sí. Por eso `lideres.ts`
  solo apunta a fuentes verificadas con `curl -I`, y cualquier sigla sin
  entrada cae a un distintivo de color + sigla en vez de romper la exportación.
  Las fotos locales de políticos que había en `assets/politicians/` se
  eliminaron: quedaron sin usar al pasar todo a Flickr.
- **El techo de compartir a una red concreta no se puede programar.** Ninguna
  red deja adjuntar imagen por URL, y ninguna web puede meter contenido en el
  compositor de otra. Sin backend, el máximo desde el cliente es copiar la
  imagen al portapapeles y abrir el compositor con el texto puesto. En móvil se
  resuelve mejor con `navigator.share`, pero **no basta comprobar que
  `navigator.canShare` existe** para decidir que estamos en móvil: en Safari de
  escritorio existe igual y el share sheet de macOS no ofrece X ni WhatsApp.
  Hay que comprobar plataforma de verdad.

---

## 8. Mapas

Mapas coropléticos sobre `geo.ts` y SVG a mano, sin librería. **El motor es
`MapaTerritorios`**: lleva la navegación por niveles (comunidad → provincia →
municipio), las migas de pan, el encuadre, el recuadro de Canarias, el buscador
de municipios y el popup; lo que cambia entre cámaras —qué se enseña en el
popup y qué mapa se dibuja al bajar a municipios— entra como `snippet`. Encima
de él van `MapaMunicipios` (Congreso), `MapaMunicipiosSenado` (Senado) y, con su
propia escala secuencial inyectada por `color`, `MapaParticipacion` y
`MapaParticipacionMunicipios`.

- **El cruce resultados ↔ geometría es siempre por código INE de provincia**
  (`cod_prov`, dos dígitos con cero a la izquierda: `"04"`, no `"4"`), nunca por
  nombre: los nombres oficiales no coinciden entre fuentes (`"Alicante"` vs.
  `"Alacant/Alicante"`). En municipios, la clave son los 5 últimos dígitos del
  `NATCODE` del geojson, que es el INE provincia+municipio.
- **Canarias va en su propio recuadro**, con bounds y proyección calculados
  aparte. Proyectada en su posición real dentro del mapa peninsular dejaría
  media lámina de océano vacío.
- **Empates reales a escaños** (pasó en Cáceres 23J, 2-2 PP/PSOE) se pintan en
  gris neutro `#9AA0A6` con rayado diagonal, y el popup lo dice. El "ganador"
  que calcula el pipeline en un empate es arbitrario (el primero al ordenar) y
  no debe pintarse como una victoria clara. El panel detecta el empate él mismo
  comparando la composición, no hace falta un campo nuevo en el JSON.
- **El mapa que entra como `snippet` no lleva caja propia.** `MapaMunicipios` y
  `MapaMunicipiosSenado` se dibujan **dentro** del `panel-body` de
  `MapaTerritorios`, así que la tarjeta, el rótulo y las migas de pan las pone
  el contenedor: si el snippet trae su propio borde, su fondo y su kicker, sale
  una caja dentro de otra caja justo debajo de las migas y el nivel municipal se
  ve distinto de los otros dos niveles del mismo mapa. Le pasaba al del Senado
  hasta el 28/11 (tenía borde, fondo y un rótulo "Senado por municipio"); el del
  Congreso ya era un `div` de `width: 100%` a secas, que es la forma correcta.
  Lo mismo con las medidas: el SVG a `max-width: 400px` y la nota al pie a 9px
  gris, como los niveles de arriba, o el salto se nota al bajar.
- **Dónde va el buscador de municipios lo decide `buscadorArriba`**, no una copia
  del marcado: la caja vive en un `{#snippet cajaBuscador()}` único y se
  renderiza debajo del mapa (por defecto) o justo bajo las migas. Lo pide
  `/senado/provincias`, que además tiene su propio desplegable de provincia
  encima del mapa — con el buscador abajo, los dos formularios que hacen lo
  mismo quedaban uno a cada lado de la figura.
- **El detalle al pasar el ratón es un popup propio**, no el `<title>` nativo:
  ese no se puede maquetar y es invisible en táctil. El popup calcula su
  posición volteando al lado contrario del cursor cuando no hay hueco (no
  recortando contra el borde). Un `<path>` con handlers de ratón necesita
  `role="img"` + `aria-label`; con `role="img"` el elemento es no interactivo,
  así que **no** se le pone `tabindex` (el linter de Svelte lo rechaza).

---

## 9. Estilos y estado

**Estilos.** `app.css` define los tokens en `:root` (`--c` teal corporativo,
`--cd` teal oscuro, `--ink`, `--paper`, `--rule`, `--grey`, `--shadow-hard`,
las familias tipográficas) y unos pocos estilos base. Todo lo demás es CSS con
ámbito dentro de cada componente. No hay framework de CSS ni utilidades
globales, y `app.css` no debería crecer: lo que solo usa un componente, va en
ese componente.

La sombra "de sello" (`--shadow-hard`, offset duro sin difuminado) es la firma
visual del workspace y la señal de "esto es clicable", junto a un `translate`
sutil en `:hover`. No inventar sombras difuminadas nuevas.

**Estado.** Svelte 5 en modo runes (forzado en `vite.config.ts` para todo lo
que no sea `node_modules`). No hay store global: el estado vive en el
componente que lo usa, y lo que se comparte entre vistas va por la URL o se
recalcula de los datos. Un patrón que sí importa: cuando varias piezas dependen
del mismo cálculo — qué avance de participación está activo —, **se calcula una
vez en la vista y se pasa como prop** (`activeIdx`), en vez de que cada
componente lo recalcule con su propia copia. Así el número grande, el mapa y el
ranking cambian juntos cuando entra un avance nuevo.

**Una capa que va encima de algo con `hover` necesita `pointer-events: none`.**
Encontrado el 27/11 en las dos barras de escaños: la marca de mayoría es una
capa absoluta sobre los segmentos y sin eso **se come el hover del partido que
tiene debajo** — justo el que cae en la frontera de la mayoría, que es el que
más interés tiene la noche electoral. Y no es un hueco de 2px como sugiere la
raya: lo que tapa es el rótulo "Mayoría / 176", que va en `nowrap`.

Pasa igual en SVG y ahí es menos evidente: **un trazo captura el puntero sobre
su propio ancho**, así que la misma raya de umbral tapaba el arco del Congreso y
la celda del senador del Senado. Arreglado en los cuatro (`BarraEscanos`,
`BarraSenado`, `Hemiciclo`, `HemicicloSenado`) con `pointer-events: none` en el
CSS y `pointer-events="none"` en el atributo SVG. Ninguna de esas capas es
interactiva, así que dejar pasar el puntero no quita ninguna función.

**En el Senado se dice "senadores", no "escaños".** La unidad real de la cámara
alta es la persona —se elige candidato a candidato por voto limitado—, no una
posición de lista, y por eso `HemicicloSenado` dibuja un cuadrado por senador.
El vocabulario se unificó el 27/11 en los cinco sitios que quedaban con la
palabra del Congreso: el estado vacío del hemiciclo ("209 senadores en juego"),
los pies de la barra y del hemiciclo ("la mitad de ellos", para no repetir la
palabra tres veces en una línea) y las notas de los dos mapas del Senado
("empate a senadores", "no hay senadores por municipio").

**Mobile-first, obligatorio.** Todo componente se comprueba a ~375–390px antes
de darse por terminado. Breakpoint único `@media (max-width: 640px)`. El fallo
típico a vigilar es el *blowout* de ancho mínimo: un item de flex/grid tiene
`min-width: auto`, que iguala al ancho intrínseco de su contenido, y una tabla
con `min-width` fijo dentro propaga ese ancho hacia arriba por toda la cadena
de contenedores aunque el padre tenga `width: 100%`. Se arregla con
`min-width: 0` en esa cadena, no escondiendo el síntoma. El contenido ancho va
en su propio contenedor con `overflow-x: auto`; la página nunca scrollea en
horizontal.

---

## 10. Build y despliegue

```bash
npm install
npm run dev       # desarrollo
npm run check     # svelte-check (debe dar 0 errores)
npm run build     # build de producción -> build/
npm run preview   # sirve el build
```

Tres destinos posibles, y las tres opciones compilan **una sola vez** y pasan
los mismos guardianes (`predeploy`: build, `sin-simulados`, `comprobar:datos`):

```bash
npm run deploy:gh     # solo GitHub Pages (= `npm run deploy`, que sigue valiendo)
npm run deploy:cf     # solo Cloudflare Pages (ver §10.1)
npm run deploy:ambos  # un build, las dos subidas
```

Cada subida está definida **en un solo sitio** (`subir:gh` y `subir:cf`) para
que los flags no se dupliquen — el `--nojekyll` es crítico y vivía en un único
script por algo. Y `deploy:gh` **invoca a `deploy`** en vez de repetir su
cuerpo, porque npm dispara el hook `predeploy` por el propio nombre de `deploy`:
dándole a `deploy:gh` su propio `npm run predeploy` se compilaría dos veces.

Publicado en `Newtral-datos/GENERALES-29N-VIZ` →
https://newtral-datos.github.io/GENERALES-29N-VIZ/

Dos cosas imprescindibles y fáciles de romper:

- **`--nojekyll` en el deploy.** GitHub Pages pasa el sitio por Jekyll, que
  ignora cualquier carpeta que empiece por `_` — incluida `_app/`, donde
  SvelteKit mete todo el JS y el CSS. Sin eso, la web carga sin estilos y la
  consola se llena de 404. Y **no basta** con poner `.nojekyll` en `static/`:
  el paquete `gh-pages` excluye los dotfiles al copiar el build. El flag lo
  crea directamente en la rama publicada.
- **`paths.base` solo en build.** `vite.config.ts` fija
  `base: '/GENERALES-29N-VIZ'` cuando `command === 'build'` y lo deja vacío en
  `vite dev`, para que el sitio funcione bajo la subruta de Pages sin romper el
  desarrollo local.

El build en sí tarda ~2s; el cuello de botella real es la propagación del CDN
de GitHub Pages (Fastly, 1-2 min, fuera de nuestro control).

### 10.1 Vía de escape: `npm run deploy:cf`

GitHub tuvo una caída durante el simulacro, así que hay un segundo destino.
`scripts/deploy-cloudflare.mjs` sube el panel a Cloudflare Pages por **subida
directa**, sin pasar por GitHub en ningún momento. Cubre los dos fallos, que son
distintos: que no se pueda publicar (`git push` o el build de Pages caídos — la
web sigue en pie pero congelada en el último envío) y que el CDN de Pages deje
de servir, que es el grave.

**No recompila con otra ruta base, y eso es el punto.** La salida intuitiva sería
rebuildear con `base: ''` para servir en la raíz de Cloudflare. Sería un
artefacto distinto del que se ha verificado, con todas las rutas cambiadas,
estrenado a las 21:30. En el build no hay ninguna URL absoluta a github.io
—todo son rutas `/GENERALES-29N-VIZ/...`—, así que el script copia `build/`
dentro de una carpeta con ese mismo nombre y sube el envoltorio: **los mismos
bytes** sirven en `https://generales-29n-viz.pages.dev/GENERALES-29N-VIZ/`.
Cambia el host, la ruta no. Son 5,4 MB y 117 ficheros.

Tres decisiones del script:

- **Pasa por el `predeploy` completo**, igual que el deploy normal. Una vía de
  escape que relaje los guardianes es el agujero por el que se publican datos de
  prueba con prisa, y además vuelve a comprobar por su cuenta que no haya
  `data-simulado/` en lo que sube, por si alguien lo lanza a mano con un build
  viejo.
- **Desambigua las rutas que son fichero y carpeta a la vez.** El adaptador
  escribe `senado.html`, pero `/senado` tiene rutas hijas y existe también
  `senado/` (con `provincias.html`) **sin `index.html`**. Qué sirve un host para
  `/senado` depende del host: GitHub Pages devuelve el `.html` y funciona, pero
  un servidor que prefiera la carpeta redirige a `/senado/` y sirve un **listado
  de directorio** en vez del panel del Senado — comprobado, pasa en local. En
  vez de averiguar de qué lado cae cada host, el script copia `senado.html` como
  `senado/index.html` y las dos formas de resolverlo acaban en la misma página.
  Solo en la copia que sube: `build/` no se toca, porque lo que publica GitHub
  Pages hoy funciona y está verificado.
- **Fija la rama a `main`** para que cada subida pise la anterior en la URL de
  producción. Pages da URL propia a cada rama y a cada vista previa; si cada
  envío generase una URL nueva habría que editar el iframe del CMS en cada
  vuelta.

`wrangler` está declarado como **devDependency**, no se usa con `npx`, para que
la noche electoral no haya que descargar nada. Sus `postinstall` quedan
bloqueados por la configuración de npm de este entorno y **da igual**: lo que
necesita `workerd` es `wrangler dev`, no `pages deploy` — comprobado,
`wrangler --version` responde. No hay que "arreglarlo" aprobando scripts.

**Ensayado y funcionando** el 27/11 en
`https://generales-29n-viz.pages.dev/GENERALES-29N-VIZ/`: las 7 rutas devuelven
su página con el `<title>` correcto, `/senado` y `/senado/` dan el panel del
Senado —que era la incógnita—, los assets y geojson responden 200, y
`/data-simulado/` responde **404**. Las credenciales son un `wrangler login`
previo del equipo y **no están en ningún `.env` de este repo**: aquí no viven
credenciales (ver `AGENTS.md`). Para probar sin publicar: `npm run deploy:cf --
--ensayo`.

**La decisión operativa del 27/11 es publicar solo en GitHub Pages
(`deploy:gh`) y migrar si falla**, no publicar en los dos a la vez. Se valoró
`deploy:ambos` en cada vuelta para que el failover fuera *solo* cambiar el
iframe, y no hace falta: `deploy:cf` **recompila desde `static/data/`**, así que
al migrar sale con el último envío que haya en disco y no se publica una copia
vieja. Medido: 12,4-12,8 s de build y guardianes, más la subida.

La consecuencia a tener presente, que es la que muerde: **una vez migrado, las
vueltas siguientes van con `deploy:cf`**. Seguir lanzando `deploy:gh` por
costumbre congela el panel que ve la audiencia mientras la terminal dice que
todo ha ido bien. Procedimiento paso a paso en `GENERALES_29N/COMANDOS.md`.

Después de una subida real quedan dos pasos a mano, en este orden: comprobar que
la URL carga **con estilos** y con las cifras del último envío, y cambiar el
`src` del iframe en el CMS.

Lo que no cambia en ninguno de los dos destinos: el patrón es siempre "build +
deploy de una carpeta ya generada", nunca un fetch en vivo contra una hoja de
cálculo o una API externa — eso ya provocó una vez datos incoherentes al
recargar.

---

## 11. Deuda conocida de este repo

**La lista de pendientes del proyecto no está aquí**, está en
`GENERALES_29N/ESTADO.md` ("Qué toca después"), que es el único sitio donde se
lleva — este documento tenía su propia lista y acabó dando por pendiente lo que
ya estaba hecho (conectar los JSON del 29N, que se hizo el 18/11; quitar
`ESCRUTINIO_SIMULADO`, que ya no existe; revisar los dos componentes del Senado
en navegador, visto el 27/11).

Lo que sí es deuda de arquitectura, y por eso se queda aquí:

1. ~~**`indice-municipios.json` tiene dos escritores.**~~ **Cerrado el 27/11**, y
   el escritor que señalaba era código muerto — ver §3.
2. **El panel no se refresca solo.** Pide los JSON al montar y no vuelve a
   pedirlos, así que quien deje la pestaña abierta se queda congelado en ese
   envío. Hoy se resuelve con el botón de "Actualizar" del faldón, que se
   resalta cada pocos minutos (`MINUTOS_PARA_AVISAR` en `config.ts`); la
   alternativa es volver a pedir los JSON y repintar, que es mejor para el
   usuario pero obliga a avisar a todos los componentes que leen datos.
3. **`MapaSenado.svelte` es un componente muerto** (visto el 28/11). No lo
   importa nadie: `SenadoView` monta `MapaTerritorios` desde que el motor se
   unificó, y la única mención que queda de `MapaSenado` es un comentario de
   `empates.ts` que cuenta de dónde venía la detección de empates. No se ha
   borrado en vísperas de la jornada —no estorba y nada lo ejecuta—, pero es el
   caso que el `AGENTS.md` describe: un cuerpo de código que alguien puede
   volver a llamar o leer como si fuera lo que se usa. Borrarlo el lunes.
4. **6 warnings de accesibilidad en `npm run check`** (0 errores), todos del
   mismo patrón: `<path>` de mapa con handlers de ratón. Son inherentes al mapa
   en SVG sin librería; la alternativa real es dar una ruta de teclado
   equivalente, que hoy la dan el buscador y las migas de pan. Eran 7 hasta el
   27/11: el séptimo era la propiedad estándar `line-clamp` que faltaba junto a
   la `-webkit-` en `SimuladorPactos`, y ese sí se arregló.
