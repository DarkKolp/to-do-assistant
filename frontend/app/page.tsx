"use client";

import { Icon } from "./icons";
import styles from "./page.module.css";
import { useAccount } from "./session";
import { type Day, longDate, useClock, useToday, useWide } from "./today-data";
import { NewTask } from "./today-new";
import { Habits, Routines, Week } from "./today-routines";
import { Pending, Tasks } from "./today-tasks";
import ui from "./ui.module.css";

function Rings({ rings }: { rings: [string, number, number][] }) {
	if (rings.length === 0) return null;
	return (
		<ul className={styles.rings} aria-label="O dia em resumo">
			{rings.map(([name, done, total]) => {
				const percent = Math.round((done / total) * 100);
				const left = total - done;
				return (
					<li key={name}>
						<span className={styles.ring}>
							<svg viewBox="0 0 36 36" aria-hidden="true">
								<circle cx="18" cy="18" r="15.9155" />
								{done > 0 ? (
									<circle
										cx="18"
										cy="18"
										r="15.9155"
										strokeDasharray={`${percent} 100`}
									/>
								) : null}
							</svg>
							<b>
								<span className={styles.narrowOnly}>
									{done}/{total}
								</span>
								<span className={styles.wideOnly}>{percent}%</span>
							</b>
						</span>
						<span>
							{name}
							<span className={`${styles.wideOnly} ${styles.number}`}>
								{done} <small>de {total}</small>
							</span>
							<small>
								{left === 0
									? "tudo feito"
									: `${left === 1 ? "falta" : "faltam"} ${left}`}
							</small>
						</span>
					</li>
				);
			})}
		</ul>
	);
}

const ringsOf = (
	data: Day,
	routines: Day["routines"],
	habits: Day["routines"],
) =>
	(
		[
			["Tarefas", data.tasks.filter((t) => t.done).length, data.tasks.length],
			["Rotinas", routines.filter((r) => r.complete).length, routines.length],
			["Hábitos", habits.filter((h) => h.complete).length, habits.length],
		] satisfies [string, number, number][]
	).filter(([, , total]) => total > 0);

export default function Today() {
	const { spaces } = useAccount();
	const [date, time] = useClock().split(" ");
	const wide = useWide();
	const { data, history, stale, message, saving, act, load } = useToday(
		spaces,
		date,
		time,
	);
	// A routine with nothing to do today is not shown.
	const routines =
		data?.routines.filter((r) => r.target === null && r.total > 0) ?? [];
	const habits = data?.routines.filter((r) => r.target !== null) ?? [];
	const retry = (
		<button type="button" className={`${ui.btn} ${ui.quiet}`} onClick={load}>
			Tentar outra vez
		</button>
	);

	return (
		<main className={styles.page}>
			<header className={styles.top}>
				<div>
					<h1>Hoje</h1>
					{data ? <p className={ui.mut}>{longDate(data.day)}</p> : null}
				</div>
				{data ? <NewTask today={data.day} wide={wide} act={act} /> : null}
			</header>
			{data ? (
				<>
					<Rings rings={ringsOf(data, routines, habits)} />
					<div className={styles.columns}>
						<div className={styles.stack}>
							<Tasks data={data} now={time} wide={wide} act={act} />
							<Pending data={data} wide={wide} act={act} />
						</div>
						<div className={styles.stack}>
							<Routines routines={routines} act={act} />
							<Habits
								habits={habits}
								day={data.day}
								history={history}
								act={act}
							/>
							<Week data={data} history={history} />
						</div>
					</div>
				</>
			) : stale ? (
				<div className={styles.empty}>
					<Icon name="warning" />
					<p role="alert">Não consegui carregar o dia.</p>
					{retry}
				</div>
			) : (
				<p role="status" className={ui.mut}>
					A carregar…
				</p>
			)}
			{/* At the foot of the window: a tap far down still shows what happened. */}
			<div className={styles.messages}>
				<div role="status">
					{message && !message.error ? (
						<p className={ui.notice}>
							<span>{message.text}</span>
						</p>
					) : null}
				</div>
				{/* No live role: a screen reader must not hear it at every tap. */}
				{saving && !message?.error ? (
					<p className={`${ui.notice} ${styles.saving}`}>
						<span>A guardar…</span>
					</p>
				) : null}
				{message?.error ? (
					<p role="alert" className={`${ui.notice} ${ui.error}`}>
						<Icon name="warning" />
						<span>{message.text}</span>
					</p>
				) : null}
				{data && stale ? (
					<div role="alert" className={`${ui.notice} ${ui.error}`}>
						<Icon name="warning" />
						<span>Não consegui atualizar: o que vês pode estar antigo.</span>
						{retry}
					</div>
				) : null}
			</div>
		</main>
	);
}
