#!/usr/bin/env node
/**
 * Vía de escape: publica el panel en Cloudflare Pages en vez de GitHub Pages.
 *
 * Para qué
 * --------
 * GitHub tuvo una caída durante el simulacro. Si pasa el 29N hay dos fallos
 * distintos y este script cubre los dos, porque la subida a Cloudflare Pages es
 * directa y **no toca GitHub en ningún momento**:
 *
 * - No se puede publicar (`git push` o el build de Pages caídos): la web sigue
 *   en pie pero congelada en el último envío.
 * - El CDN de Pages deja de servir: el panel está muerto.
 *
 * El mismo build, sin rebuild
 * ---------------------------
 * `paths.base` vale `/GENERALES-29N-VIZ` y se hornea en el build, porque es la
 * ruta de GitHub Pages. La salida fácil sería volver a compilar con `base=''`
 * para servir en la raíz de Cloudflare — y es justo lo que **no** hay que hacer
 * a las 21:30: sería un artefacto distinto del que se ha verificado, con todas
 * las rutas cambiadas, estrenado en el peor momento posible.
 *
 * En el build no hay ni una URL absoluta a github.io (comprobado): todo son
 * rutas tipo `/GENERALES-29N-VIZ/_app/...`. Así que basta subir una carpeta que
 * **contenga** `GENERALES-29N-VIZ/` como subdirectorio y los mismos bytes
 * sirven tal cual en `https://<proyecto>.pages.dev/GENERALES-29N-VIZ/`. Lo
 * único que cambia es el nombre de host; la ruta de después es idéntica.
 *
 * Son 5,4 MB y 116 ficheros, así que la copia es instantánea.
 *
 * Uso
 * ---
 *     npm run deploy:cf              # build + guardianes + subida
 *     npm run deploy:cf -- --ensayo  # prepara la carpeta y NO sube nada
 *
 * El `--ensayo` es para probarlo antes del domingo sin publicar: deja la
 * carpeta lista y dice cómo servirla en local para comprobarla.
 *
 * Lo que este script NO relaja
 * ----------------------------
 * Pasa por el mismo `predeploy` que GitHub Pages (build, `sin-simulados` y
 * `comprobar-fuente`), y además vuelve a comprobar por su cuenta que no haya
 * `data-simulado/` en lo que se va a subir. Una vía de escape que se salte los
 * guardianes es el agujero por el que se publican datos falsos con prisa, que
 * ya pasó una vez con 31 MB de resultados de prueba colgados de una URL
 * pública.
 */

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const BUILD = join(RAIZ, 'build');

// El mismo valor que `REPO_BASE` en `vite.config.ts`, sin la barra inicial. Si
// allí cambia, aquí también: el build referencia sus assets bajo esta ruta y
// servirlos desde otra deja la página sin estilos y la consola llena de 404.
const PREFIJO = 'GENERALES-29N-VIZ';

// Carpeta temporal que se sube. No es `build/` para no ensuciar lo que publica
// GitHub Pages, y se regenera entera en cada ejecución.
const ENVOLTORIO = join(RAIZ, '.cloudflare-deploy');

const PROYECTO = process.env.CF_PAGES_PROJECT || 'generales-29n-viz';

const ensayo = process.argv.includes('--ensayo');

function abortar(...lineas) {
	for (const l of lineas) console.error(l);
	process.exit(1);
}

if (!existsSync(BUILD) || !statSync(BUILD).isDirectory()) {
	abortar(
		`No hay carpeta build/ en ${RAIZ}.`,
		'Este script se lanza con `npm run deploy:cf`, que compila antes.'
	);
}

// Defensa en profundidad: `sin-simulados.mjs` ya saca esta carpeta del build en
// el predeploy, pero si alguien ejecuta este script a mano con un build viejo,
// aquí se para. Es la comprobación que más barata sale y más caro cuesta no
// tener.
if (existsSync(join(BUILD, 'data-simulado'))) {
	abortar(
		'build/data-simulado/ existe: eso son datos que NO son resultados.',
		'No se sube. Lanza `npm run deploy:cf`, que pasa por el predeploy entero.'
	);
}

const indice = join(BUILD, 'index.html');
if (!existsSync(indice)) {
	abortar('build/index.html no existe: el build está incompleto.');
}

// --- Montar el envoltorio -------------------------------------------------

rmSync(ENVOLTORIO, { recursive: true, force: true });
mkdirSync(ENVOLTORIO, { recursive: true });
const destino = join(ENVOLTORIO, PREFIJO);
cpSync(BUILD, destino, { recursive: true });

/**
 * Desambigua las rutas que son fichero **y** carpeta a la vez.
 *
 * El adaptador estático escribe una ruta como `senado.html`, pero `/senado`
 * tiene además rutas hijas, así que existe también una carpeta `senado/` (con
 * `provincias.html` dentro) y **sin `index.html`**. Qué sirve un host para
 * `/senado` depende del host: GitHub Pages devuelve `senado.html` y funciona,
 * pero un servidor que prefiera la carpeta redirige a `/senado/` y, al no haber
 * índice, sirve un **listado de directorio** en vez del panel del Senado.
 * Comprobado en local, donde pasa exactamente eso.
 *
 * No merece la pena averiguar de qué lado cae cada host: se deja resuelto por
 * los dos. Copiando `senado.html` como `senado/index.html`, las dos formas de
 * resolverlo acaban en la misma página. Los bytes son idénticos y todas las
 * rutas del build son absolutas (`/GENERALES-29N-VIZ/...`), así que servir el
 * mismo fichero desde otra ruta no cambia nada.
 *
 * Se hace **solo en la copia que se sube**, nunca en `build/`: lo que publica
 * GitHub Pages hoy funciona y está verificado, y no se toca por esto.
 */
function desambiguar(dir, relativo = '') {
	let arregladas = [];
	for (const e of readdirSync(dir, { withFileTypes: true })) {
		if (!e.isDirectory()) continue;
		const carpeta = join(dir, e.name);
		arregladas = arregladas.concat(desambiguar(carpeta, `${relativo}/${e.name}`));
		const hermano = join(dir, `${e.name}.html`);
		if (existsSync(hermano) && !existsSync(join(carpeta, 'index.html'))) {
			cpSync(hermano, join(carpeta, 'index.html'));
			arregladas.push(`${relativo}/${e.name}`);
		}
	}
	return arregladas;
}

const desambiguadas = desambiguar(destino);
for (const r of desambiguadas) {
	console.log(`  ${r} es fichero y carpeta: añadido index.html para que no dependa del host`);
}

const ficheros = (function contar(dir) {
	let n = 0;
	for (const e of readdirSync(dir, { withFileTypes: true })) {
		n += e.isDirectory() ? contar(join(dir, e.name)) : 1;
	}
	return n;
})(ENVOLTORIO);

console.log(`Preparado ${ENVOLTORIO}/${PREFIJO}/ — ${ficheros} ficheros`);
console.log(`La URL será  https://<proyecto>.pages.dev/${PREFIJO}/`);

if (ensayo) {
	console.log('');
	console.log('--ensayo: no se sube nada. Para comprobarlo en local:');
	console.log(`  npx http-server ${ENVOLTORIO} -p 8788`);
	console.log(`  y abre  http://localhost:8788/${PREFIJO}/`);
	console.log('');
	console.log('Ojo: `python3 -m http.server` también sirve, pero no es');
	console.log('equivalente para ficheros que se piden por rangos.');
	process.exit(0);
}

// --- Subir ----------------------------------------------------------------

const wrangler = join(RAIZ, 'node_modules', '.bin', 'wrangler');
if (!existsSync(wrangler)) {
	abortar(
		'Falta wrangler. Está declarado como devDependency a propósito —y no se usa',
		'`npx`— para que la noche electoral no haya que descargar nada:',
		'  npm install'
	);
}

console.log(`\nSubiendo a Cloudflare Pages, proyecto "${PROYECTO}"...`);

try {
	execFileSync(
		wrangler,
		[
			'pages',
			'deploy',
			ENVOLTORIO,
			'--project-name',
			PROYECTO,
			// Pages trata una rama como "producción" y el resto como vistas
			// previas con URL propia. Se fija a `main` para que cada subida
			// pise la anterior en la URL de producción, que es la que va en el
			// iframe: si cada deploy generase una URL nueva habría que editar
			// el CMS en cada envío.
			'--branch',
			'main',
			'--commit-dirty',
			'true',
			'--commit-message',
			`panel 29N ${new Date().toISOString()}`
		],
		{ stdio: 'inherit' }
	);
} catch {
	abortar(
		'',
		'La subida ha fallado. Las dos causas habituales:',
		'  1. Sin autenticar. `./node_modules/.bin/wrangler login` (abre el navegador),',
		'     o exporta CLOUDFLARE_API_TOKEN en la terminal. NO lo metas en un .env',
		'     de este repo: aquí no viven credenciales (ver AGENTS.md, "Secretos").',
		`  2. El proyecto "${PROYECTO}" no existe todavía. Créalo una vez en el panel`,
		'     de Cloudflare (Workers & Pages -> Create -> Pages -> Direct upload),',
		'     o cambia el nombre con CF_PAGES_PROJECT=<otro> npm run deploy:cf'
	);
}

console.log('');
console.log('Subido. Dos cosas que hacer a mano, por este orden:');
console.log(`  1. Abre  https://${PROYECTO}.pages.dev/${PREFIJO}/  y comprueba que`);
console.log('     el panel carga CON estilos y con las cifras del último envío.');
console.log('  2. Cambia el src del iframe en el CMS a esa URL.');
