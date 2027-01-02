"use client";

import { useState } from "react";
import type { Schemas } from "../lib/api";
import { Icon } from "./icons";
import { Messages } from "./messages";
import styles from "./page.module.css";
import { useAccount } from "./session";
import { TaskEdit } from "./task-edit";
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
	const [editing, setEditing] = useState<Schemas["TaskOut"]>();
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
							<Tasks
								data={data}
								now={time}
								wide={wide}
								act={act}
								onEdit={setEditing}
							/>
							<Pending data={data} wide={wide} act={act} onEdit={setEditing} />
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
			{editing && data ? (
				<TaskEdit
					key={editing.id}
					task={editing}
					today={data.day}
					act={act}
					onClose={() => setEditing(undefined)}
				/>
			) : null}
			<Messages
				message={message}
				saving={saving}
				stale={!!data && stale}
				load={load}
			/>
		</main>
	);
}
