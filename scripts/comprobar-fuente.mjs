#!/usr/bin/env node
/**
 * ¿Están en `static/data/` los ficheros que pide `FUENTE_DATOS`?
 *
 * La conmutación entre convocatorias es un cambio de ruta en `data.ts`, y los
 * `fetch` son en tiempo de ejecución: si `FUENTE_DATOS` es `'29n'` pero el
 * pipeline no ha dejado los JSON del 29N, ni `npm run build` ni `npm run check`
 * se quejan — el panel se despliega y falla en el navegador del visitante, con
 * la portada vacía y 404 en la consola. Y al contrario: con `'23j'` seleccionado
 * da igual que los del 29N estén o no.
 *
 * Por eso esto corre en `predeploy`, después del build: es la última ocasión de
 * enterarse antes de publicar.
 *
 * Se ejecuta solo:  node scripts/comprobar-fuente.mjs
 */

import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(RAIZ, 'static', 'data');

// Se lee el .ts como texto a propósito: importarlo obligaría a compilar y a
// arrastrar el resto del módulo solo para leer una constante.
const config = readFileSync(join(RAIZ, 'src', 'lib', 'config.ts'), 'utf8');
const fuente = config.match(/FUENTE_DATOS[^=]*=\s*'(23j|29n)'/)?.[1];

if (!fuente) {
	console.error('No encuentro FUENTE_DATOS en src/lib/config.ts — ¿se ha renombrado?');
	process.exit(1);
}

// `DATOS_SIMULADOS` apunta el panel a `static/data-simulado/`, que es donde el
// pipeline deja lo que NO es publicable: el snapshot de prueba generado desde
// 23J y los del rodaje y el simulacro. Desplegar con eso activado publicaría
// cifras que no son resultados con toda la apariencia de serlo, que es
// exactamente lo que pasó el 23/11 sin que nada avisara. Así que aquí no se
// avisa: se para.
const simulados = config.match(/DATOS_SIMULADOS[^=]*=\s*(true|false)/)?.[1];

if (!simulados) {
	console.error('No encuentro DATOS_SIMULADOS en src/lib/config.ts — ¿se ha renombrado?');
	process.exit(1);
}

if (simulados === 'true') {
	console.error('\nDATOS_SIMULADOS está en `true`: el panel lee de static/data-simulado/.');
	console.error('Esa carpeta lleva datos que NO son resultados (snapshot de prueba,');
	console.error('rodaje o simulacro). Ponlo en `false` antes de desplegar.');
	process.exit(1);
}

// Dos grupos, y el trato es distinto porque el riesgo es distinto.
//
// **Del repo**: geometría y tablas fijas. No las escribe ningún script del
// pipeline, así que si falta una es que alguien la ha borrado. Aborta siempre.
const DEL_REPO = [
	'ccaa-provincias.json',
	// Índice del buscador de municipios. Es estructura —nombre, provincia y
	// código INE— y no resultados, así que está versionado y tiene que existir
	// también sin datos de la jornada: si falta, el buscador no devuelve nada y
	// no hay ningún error visible. Lo genera
	// `elecciones-datos/scripts/generar_indice_municipios.py`.
	'indice-municipios.json',
	'escanos-congreso-provincias.json',
	'provincias.geojson',
	// Geometría del nivel de comunidad: es la vista por defecto del mapa de la
	// home y faltaba en esta lista.
	'ccaa.geojson',
	// Geometría municipal: 52 ficheros, ~4 MB, el nivel más bajo del
	// drill-down. Tampoco la escribe el pipeline —sale de
	// `scripts/generar_geometria_provincias.py` y del reparto con mapshaper— y
	// faltaba aquí igual que faltó `ccaa.geojson`. Si no está, el mapa de
	// municipios no dibuja nada en las cuatro vistas que bajan a ese nivel
	// (Congreso, Senado y los dos de participación) y en consola solo hay un
	// 404 por provincia que nadie mira la noche electoral.
	'municipios/',
	// Composición de la convocatoria anterior. Es dato fijo y además el respaldo
	// del panel cuando todavía no hay escrutinio: sin estos dos, a las 20:00 del
	// 29N la tabla y el hemiciclo salen vacíos. Los genera
	// pipeline/procesado/anterior_29n.py.
	'anterior-congreso.json',
	'anterior-senado.json'
];

// **De la jornada**: lo que regenera el pipeline, agrupado en **familias**.
//
// No vale una regla de "todos o ninguno". El 29N los datos llegan en dos
// momentos y por eso el script de actualización tiene dos modos documentados:
//
//   14:00-20:00  ./scripts/actualizar_29n.sh --participacion   → solo avances
//   desde 21:00  ./scripts/actualizar_29n.sh --escrutinio      → resultados
//
// Durante toda la tarde el panel se publica **con participación y sin
// escrutinio**, y eso es correcto, no una vuelta a medias. Lo mismo con
// `--rapido`, que salta los ficheros municipales a propósito cuando hay prisa.
//
// Así que la unidad de "completo" es la familia: cada una entra entera o no
// entra. Lo que de verdad hay que parar es que **falte parte de una familia**,
// porque eso sí publica una mezcla — por ejemplo el Congreso sin el Senado, que
// los escribe la misma vuelta.
const FAMILIAS = {
	'23j': [
		{ nombre: 'participación', ficheros: ['participacion23j.json'] },
		// 23J NO tiene participación por municipio: ningún script la genera (los
		// de `historico/` escriben solo `participacion23j.json`). Aquí había una
		// entrada apuntando a `participacion-municipios-29n/`, que es del 29N —un
		// copia-pega de la rama de abajo—, y daba las dos señales falsas posibles:
		// si esa carpeta del 29N existía, declaraba completa una familia de 23J
		// que no existe; si no, avisaba para siempre de que "falta" algo que nunca
		// hubo. Encontrado el 27/11 al cerrar I1.
		{
			nombre: 'escrutinio',
			ficheros: ['resultados23j.json', 'resultadosSenado23j.json']
		},
		{ nombre: 'escrutinio por municipio', ficheros: ['resultados-municipios/'] }
	],
	'29n': [
		{ nombre: 'participación', ficheros: ['participacion29n.json'] },
		{ nombre: 'participación por municipio', ficheros: ['participacion-municipios-29n/'] },
		{
			nombre: 'escrutinio',
			ficheros: ['resultados29n.json', 'resultadosSenado29n.json']
		},
		// Las dos cámaras van en la MISMA familia, y eso es el arreglo de I1.
		//
		// El municipal del Senado no estaba en esta lista: se podía publicar el
		// mapa municipal del Congreso con el del Senado vacío y el predeploy
		// pasaba en verde. Pero ponerlo como familia aparte no lo arregla —
		// probado el 27/11—, porque una familia que falta **entera** es un estado
		// válido (es el caso de `--rapido`), así que "falta el del Senado" salía
		// como aviso y seguía pasando.
		//
		// Juntas, la aritmética de familias dice lo correcto en los tres casos:
		// las dos presentes = completa; las dos ausentes = `--rapido`, avisa y
		// pasa; **una sola = a medias y aborta**, que es la vuelta cortada entre
		// `congreso_29n_municipios` y `senado_29n_municipios`. La invariante que
		// lo sostiene: ningún modo del script escribe una sin la otra.
		{
			nombre: 'escrutinio por municipio (las dos cámaras)',
			ficheros: ['resultados-municipios-29n/', 'resultados-municipios-senado-29n/']
		}
	]
};

// Las carpetas por provincia que deberían tener 52 ficheros, por convocatoria.
// Antes solo se contaba la del escrutinio del Congreso; las otras tres bajaban
// al mismo nivel y no las miraba nadie.
const CARPETAS_POR_PROVINCIA = {
	'23j': ['resultados-municipios/'],
	'29n': [
		'resultados-municipios-29n/',
		'resultados-municipios-senado-29n/',
		'participacion-municipios-29n/'
	]
};

const existe = (f) => existsSync(join(DATA, f.replace(/\/$/, '')));

const faltanRepo = DEL_REPO.filter((f) => !existe(f));

console.log(`FUENTE_DATOS = '${fuente}'`);

if (faltanRepo.length) {
	console.error('\nFaltan ficheros que NO genera el pipeline, así que alguien los ha borrado:');
	for (const f of faltanRepo) console.error(`  - ${f}`);
	console.error('\nLos dos `anterior-*.json` los regenera `python3 -m pipeline.procesado.anterior_29n`.');
	console.error('El índice del buscador, `python3 scripts/generar_indice_municipios.py`.');
	console.error('La geometría y las tablas fijas están versionadas: `git checkout -- static/data`.');
	process.exit(1);
}

// La geometría municipal son 52 ficheros, y que la carpeta exista no dice que
// estén todos: un `mapshaper -split` interrumpido deja unas cuantas provincias
// sin su geojson, y el síntoma es un mapa en blanco **solo** en esas, que es
// de lo más difícil de ver mirando el panel. Aborta igual que si faltara la
// carpeta: es material del repo, no de la jornada.
const dirGeoMunicipios = join(DATA, 'municipios');
const geoMunicipios = readdirSync(dirGeoMunicipios).filter((f) => f.endsWith('.geojson')).length;
if (geoMunicipios < 52) {
	console.error(`\nLa geometría municipal está a medias: ${geoMunicipios} de 52 provincias en static/data/municipios/.`);
	console.error('Las provincias que falten saldrán con el mapa en blanco y solo un 404 en consola.');
	console.error('Está versionada: `git checkout -- static/data/municipios`.');
	process.exit(1);
}

const familias = FAMILIAS[fuente].map((f) => {
	const faltan = f.ficheros.filter((x) => !existe(x));
	return { ...f, faltan, estado: !faltan.length ? 'completa' : faltan.length === f.ficheros.length ? 'vacía' : 'a medias' };
});

// Una familia a medias es el caso peligroso: publica unas piezas con datos y
// otras vacías, o peor, con las de la vuelta anterior.
const aMedias = familias.filter((f) => f.estado === 'a medias');
if (aMedias.length) {
	console.error('\nHay familias de datos a medias, y eso publica una mezcla:');
	for (const f of aMedias) {
		console.error(`  ${f.nombre}: faltan ${f.faltan.join(', ')}`);
	}
	console.error(
		'\nSon ficheros que escribe la misma vuelta, así que si falta uno es que la\n' +
			'vuelta se cortó o alguien borró de más. O se completa, o se vacía del todo\n' +
			'(receta en ESTADO.md, "Volver al punto de partida").\n' +
			(fuente === '29n'
				? 'Completar: cd ../elecciones-datos && ./scripts/actualizar_29n.sh'
				: 'Los JSON de 23J los generan los scripts de pipeline/procesado/historico/.')
	);
	process.exit(1);
}

const completas = familias.filter((f) => f.estado === 'completa');
const vacias = familias.filter((f) => f.estado === 'vacía');

// Nada de la jornada: el panel previo, que es un estado válido y publicable.
if (!completas.length) {
	console.warn('\n  ⚠ SIN DATOS DE LA JORNADA — se despliega el panel previo.');
	console.warn('    La tabla y el hemiciclo enseñarán la Cámara saliente, y los mapas');
	console.warn('    saldrán en el gris de "sin escrutar". Es el estado correcto antes de');
	console.warn('    que empiece el escrutinio.');
	console.warn('    Si esto NO es lo que querías, lanza el pipeline antes de desplegar:');
	console.warn('      cd ../elecciones-datos && ./scripts/actualizar_29n.sh');
	process.exit(0);
}

// Y si hay unas familias y no otras, se dice qué se publica y qué no. No es un
// error —es la tarde del 29N, o un `--rapido`— pero conviene verlo antes de
// publicar.
for (const f of completas) console.log(`  ✓ ${f.nombre}`);
for (const f of vacias) console.warn(`  ⚠ sin ${f.nombre} — esas piezas saldrán vacías o en gris`);

for (const carpeta of CARPETAS_POR_PROVINCIA[fuente]) {
	const dir = join(DATA, carpeta.replace(/\/$/, ''));
	if (!existsSync(dir)) continue;
	const n = readdirSync(dir).filter((f) => f.endsWith('.json')).length;
	// 52 provincias. Menos no es necesariamente un error durante la jornada (el
	// Ministerio publica por ámbitos), pero conviene verlo antes de publicar.
	if (n < 52) console.warn(`  aviso: ${carpeta} tiene ${n} de 52 provincias`);
}


