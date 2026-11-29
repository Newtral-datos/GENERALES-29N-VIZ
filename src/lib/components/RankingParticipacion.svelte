<script lang="ts">
	import { CONVOCATORIA_ANTERIOR } from '#lib/config';
	import {
		getParticipacion,
		getCcaaProvincias,
		getCodigosCcaa,
		agregarComunidadesParticipacion,
		type ArrastreAvance,
		type ParticipacionProvincia
	} from '#lib/data';
	import { pctDelCorte } from '#lib/participacion';

	// activeIdx viene de ParticipacionView: mismo avance activo que las
	// cajitas de arriba y el mapa.
	let { activeIdx }: { activeIdx: number } = $props();

	// Qué ámbitos lista la tabla. Lo elige el lector y es independiente del nivel
	// del mapa: estar mirando una provincia en el mapa no obliga a perder de
	// vista el ranking de comunidades. No hay nivel municipal aquí — un ranking
	// de los 8.132 municipios de España no es una lista.
	let ambito = $state<'ccaa' | 'provincia'>('ccaa');

	let provincias = $state<Record<string, ParticipacionProvincia> | null>(null);
	let comunidades = $state<Record<string, ParticipacionProvincia> | null>(null);

	$effect(() => {
		getParticipacion().then((d) => {
			provincias = d.provincias;
		});

		Promise.all([getParticipacion(), getCcaaProvincias(), getCodigosCcaa()]).then(
			([d, ccaaDeProv, codigos]) => {
				comunidades = agregarComunidadesParticipacion(d.provincias, ccaaDeProv, codigos);
			}
		);
	});

	let ambitos = $derived(ambito === 'ccaa' ? comunidades : provincias);

	// Cómo se ordena. La tabla enseña siempre las dos cifras —el porcentaje de
	// hoy y la diferencia con 2023—, así que esto no cambia qué se ve: cambia
	// qué pregunta responde la lista. Dónde se vota más y dónde más ha cambiado
	// el comportamiento casi nunca son los mismos territorios.
	let ordenarPor = $state<'pct' | 'delta'>('delta');

	// Mismo motivo que el rótulo de los dos mapas: con las tres cajas de arriba
	// enseñando cifra, el ranking tiene que decir de qué corte es el suyo.
	let corteActivo = $derived.by(() => {
		if (!ambitos || activeIdx < 0) return null;
		return Object.values(ambitos)[0]?.avances[activeIdx] ?? null;
	});

	let filas = $derived.by(() => {
		if (!ambitos || activeIdx < 0) return [];
		return Object.entries(ambitos)
			.map(([cod, p]) => {
				const resuelto = pctDelCorte(p.avances[activeIdx]);
				return {
					cod,
					nombre: p.nombre,
					pct: resuelto.pct,
					// De qué corte es la cifra cuando no es del activo (ver
					// pctDelCorte). `null` = cifra propia de este corte.
					arrastrado: resuelto.arrastrado,
					// El mismo corte en la convocatoria anterior. Es el listón que
					// marca la referencia negra sobre la barra. Solo tiene sentido
					// con cifra propia: contra un porcentaje de otra hora compararía
					// dos cortes distintos.
					previo: resuelto.arrastrado
						? null
						: (p.avances[activeIdx]?.participacionPctAnterior ?? null)
				};
			})
			.filter((p): p is Fila => p.pct !== null)
			.map((p) => ({
				...p,
				// La diferencia en puntos con el mismo corte de la convocatoria
				// anterior. `null` cuando no hay con qué comparar — no un 0, que
				// significaría "igual que entonces" (misma norma que el resto del
				// panel con `pctVotosAnterior`).
				delta: p.previo === null ? null : Math.round((p.pct - p.previo) * 100) / 100
			}));
	});

	type Fila = {
		cod: string;
		nombre: string;
		pct: number;
		arrastrado: ArrastreAvance | null;
		previo: number | null;
	};

	/**
	 * El ranking lo forman **solo** las provincias con cifra propia de este corte.
	 *
	 * Las que todavía no han notificado se listan aparte, debajo, con su hora.
	 * Podrían entrar en la lista con su cifra arrastrada —el mapa sí las pinta,
	 * porque allí cada provincia se lee por separado—, pero esto es un ranking: un
	 * orden. Y la participación de las 14:00 es por definición más baja que la de
	 * las 18:00, así que mezclarlas mandaría al fondo de la tabla a provincias que
	 * no están votando menos, solo contando más tarde — el mismo error que el
	 * AGENTS.md avisa del filtro de "está en juego": el titular sugiere una
	 * selección que no existe.
	 *
	 * El orden lo elige el lector (ver `ordenarPor`); las dos cifras se ven en
	 * los dos casos.
	 */
	let ranking = $derived.by(() => {
		// `.sort()` sobre el array que acaba de devolver `.filter()`, que ya es una
		// copia: nada de `toSorted`, que es Safari 17+ y aquí no aporta nada.
		// Las que no tienen comparativa no pueden colocarse en ningún sitio del
		// orden: van al final, con un guion, en vez de colarse arriba o abajo
		// como si su delta fuera 0.
		const lista = filas.filter((p) => !p.arrastrado);
		if (ordenarPor === 'pct') return lista.sort((a, b) => b.pct - a.pct);
		return lista.sort((a, b) => {
			if (a.delta === null && b.delta === null) return b.pct - a.pct;
			if (a.delta === null) return 1;
			if (b.delta === null) return -1;
			return b.delta - a.delta;
		});
	});

	// Fuera del orden, pero no fuera de la pieza: antes se caían de la lista sin
	// dejar rastro y el ranking pasaba de 52 filas a 30 sin decir por qué.
	let sinNotificar = $derived(filas.filter((p) => p.arrastrado).sort((a, b) => b.pct - a.pct));
</script>

<div class="panel">
	<p class="kicker">
		Ranking{#if corteActivo}
			— {corteActivo.etiqueta.toLowerCase()}{corteActivo.hora !== 'Cierre' ? ` (${corteActivo.hora})` : ''}
		{/if}
	</p>

	{#if !ambitos}
		<p class="loading">Cargando…</p>
	{:else if activeIdx < 0}
		<p class="loading">Esperando el primer avance de participación…</p>
	{:else}
		<!-- Dos grupos y dos preguntas: qué se lista y cómo se ordena. Botones y
		     no desplegables porque son dos opciones cada uno — se ven las dos a la
		     vez y cambiar cuesta un toque. El filete los separa para que no se
		     lean como un grupo de cuatro. -->
		<div class="orden">
			<div class="grupo">
				<button
					type="button"
					class:activo={ambito === 'ccaa'}
					aria-pressed={ambito === 'ccaa'}
					onclick={() => (ambito = 'ccaa')}>Comunidades</button
				>
				<button
					type="button"
					class:activo={ambito === 'provincia'}
					aria-pressed={ambito === 'provincia'}
					onclick={() => (ambito = 'provincia')}>Provincias</button
				>
			</div>

			<span class="sep" aria-hidden="true"></span>

			<div class="grupo">
				<button
					type="button"
					class:activo={ordenarPor === 'pct'}
					aria-pressed={ordenarPor === 'pct'}
					onclick={() => (ordenarPor = 'pct')}>% actual</button
				>
				<button
					type="button"
					class:activo={ordenarPor === 'delta'}
					aria-pressed={ordenarPor === 'delta'}
					onclick={() => (ordenarPor = 'delta')}>Dif. {CONVOCATORIA_ANTERIOR}</button
				>
			</div>
		</div>

		<ul class="ranking con-delta">
			{#each ranking as p, i (p.cod)}
				<li>
					<span class="rank">{i + 1}</span>
					<span class="nombre">{p.nombre}</span>
					<span class="bar-track">
						<span class="bar-fill" style="width:{p.pct}%"></span>
						{#if p.previo !== null}
							<!-- Marca de referencia: dónde estaba esta provincia en el
							     mismo corte de la convocatoria anterior. Negra y fina a
							     propósito — no es una segunda serie, es el listón contra
							     el que se lee la barra. -->
							<span
								class="marca-anterior"
								style="left:{p.previo}%"
								title={`${CONVOCATORIA_ANTERIOR}: ${p.previo.toLocaleString('es-ES', { minimumFractionDigits: 1 })}%`}
							></span>
						{/if}
					</span>
					<span class="valor">{p.pct.toLocaleString('es-ES', { minimumFractionDigits: 1 })}%</span>
					<!-- La clave de orden tiene que verse: una lista ordenada por algo
					     que no está en pantalla no se puede leer. -->
					{#if p.delta === null}
						<span class="delta sin-dato" title="Sin cifra comparable de {CONVOCATORIA_ANTERIOR}"
							>—</span
						>
					{:else}
						<span class="delta" class:up={p.delta > 0} class:down={p.delta < 0}
							>{p.delta > 0 ? '+' : ''}{p.delta.toLocaleString('es-ES', {
								minimumFractionDigits: 1,
								maximumFractionDigits: 1
							})}</span
						>
					{/if}
				</li>
			{/each}
		</ul>

		{#if sinNotificar.length > 0}
			<!-- Las que no han notificado este corte: fuera del orden (ver `ranking`)
			     pero a la vista, con la hora de la cifra que se enseña. Sin número de
			     posición, que es justo lo que no tienen. -->
			<p class="sub-kicker">
				Sin notificar este corte — última cifra disponible
			</p>
			<ul class="ranking pendientes">
				{#each sinNotificar as p (p.cod)}
					<li>
						<span class="rank rank-hora">{p.arrastrado?.hora}</span>
						<span class="nombre">{p.nombre}</span>
						<span class="bar-track">
							<span class="bar-fill" style="width:{p.pct}%"></span>
						</span>
						<span class="valor">{p.pct.toLocaleString('es-ES', { minimumFractionDigits: 1 })}%</span>
					</li>
				{/each}
			</ul>
		{/if}
	{/if}
</div>

<style>
	.panel {
		display: flex;
		flex-direction: column;
		height: 100%;
		min-height: 0;
	}

	.kicker {
		font-family: var(--font-display);
		font-size: 10px;
		font-weight: 700;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--ink);
		margin: 0 0 8px 0;
		text-align: center;
	}

	.loading {
		font-size: 12px;
		color: var(--grey);
		font-family: var(--font-body);
		padding: 24px 0;
		text-align: center;
	}

	.ranking {
		list-style: none;
		margin: 0;
		padding: 0;
		overflow-y: auto;
		max-height: 420px;
		border-top: 1px solid var(--border);
	}

	.ranking li {
		display: grid;
		grid-template-columns: 18px 84px 1fr 44px;
		align-items: center;
		gap: 8px;
		padding: 4px 4px;
		border-bottom: 1px solid #f0f0f0;
	}

	/* El ancho sale del nombre, no de la barra: a 390px la columna de la
	   provincia ya va con elipsis y quitarle 38px más la deja ilegible. */
	.ranking.con-delta li {
		grid-template-columns: 18px 84px 1fr 44px 38px;
	}

	.orden {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		align-items: center;
		gap: 6px;
		margin: 0 0 8px 0;
	}

	.grupo {
		display: flex;
		gap: 6px;
	}

	/* Separa "qué se lista" de "cómo se ordena". Se esconde si los dos grupos
	   caen en líneas distintas al envolver: ahí ya separa el salto. */
	.sep {
		width: 1px;
		align-self: stretch;
		background: var(--border);
		margin: 0 2px;
	}

	

	

	

	.orden button {
		font-family: var(--font-display);
		font-size: 9px;
		font-weight: 700;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--grey);
		background: none;
		border: 1px solid var(--border);
		padding: 3px 8px;
		cursor: pointer;
		transition:
			transform 0.12s,
			box-shadow 0.12s;
	}

	.orden button:hover {
		/* Sombra de sello del workspace, igual que el resto de lo pulsable. */
		transform: translate(-2px, -2px);
		box-shadow: var(--shadow-hard);
	}

	.orden button.activo {
		color: var(--ink);
		border-color: var(--ink);
	}

	.delta {
		font-family: var(--font-mono);
		font-size: 10px;
		font-weight: 700;
		text-align: right;
		color: var(--grey);
		font-variant-numeric: tabular-nums;
	}

	.delta.up {
		color: #0a7a4a;
	}

	.delta.down {
		color: var(--stamp);
	}

	.delta.sin-dato {
		color: var(--rule);
	}

	.rank {
		font-family: var(--font-mono);
		font-size: 9px;
		color: var(--grey);
		text-align: right;
		font-variant-numeric: tabular-nums;
	}

	.nombre {
		font-family: var(--font-body);
		font-size: 11px;
		color: var(--ink);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.bar-track {
		position: relative;
		height: 10px;
		background: var(--rule);
	}

	.bar-fill {
		position: absolute;
		left: 0;
		top: 0;
		bottom: 0;
		background: var(--c);
		border-radius: 0 4px 4px 0;
	}

	.marca-anterior {
		position: absolute;
		top: -2px;
		bottom: -2px;
		width: 2px;
		/* Sobresale un poco por arriba y por abajo para que se distinga del
		   final de la barra cuando los dos valores casi coinciden. */
		background: var(--ink);
		transform: translateX(-1px);
	}

	.valor {
		font-family: var(--font-mono);
		font-size: 10px;
		font-weight: 700;
		color: var(--ink);
		text-align: right;
		font-variant-numeric: tabular-nums;
	}

	/* Rótulo del grupo de las que no han notificado. Mismo lenguaje que el
	   `kicker` de arriba pero en minúscula y gris: encabeza un apartado
	   secundario, no otra pieza. */
	.sub-kicker {
		font-family: var(--font-body);
		font-size: 9px;
		font-style: italic;
		color: var(--grey);
		margin: 10px 0 4px 0;
		text-align: center;
	}

	/* El grupo de abajo, apagado: la cifra es real pero de otra hora, así que no
	   debe competir con el ranking de verdad. Sin `max-height` propio ni scroll
	   aparte — son pocas filas y solo durante los minutos en que entra un avance.
	   La primera columna crece porque ahí va la hora ("14:00") en vez de un
	   número de posición, que estas filas no tienen. */
	.pendientes {
		max-height: none;
		opacity: 0.75;
	}

	.pendientes li {
		grid-template-columns: 34px 84px 1fr 44px;
	}

	.rank-hora {
		font-size: 8px;
		letter-spacing: -0.02em;
	}

	@media (max-width: 640px) {
		.ranking li {
			grid-template-columns: 16px 68px 1fr 40px;
		}

		.pendientes li {
			grid-template-columns: 32px 68px 1fr 40px;
		}
	}
</style>
