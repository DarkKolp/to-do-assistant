import type { ReactNode } from "react";
import { Icon } from "../icons";
import page from "../page.module.css";
import { type Act, hour, longDate } from "../today-data";
import { type Edit, Marks, Tick, Title } from "../today-tasks";
import ui from "../ui.module.css";
import styles from "./plan.module.css";
import { count, type Shown, type Task } from "./plan-data";

export function Repeats({ task }: { task: Task }) {
	return task.series_id ? (
		<span className={styles.repeats}>
			<Icon name="repeat" />
			<span className={ui.sr}>repete-se</span>
		</span>
	) : null;
}

const PARTS: [string, (time: string | null) => boolean][] = [
	["Manhã", (time) => !!time && time < "12"],
	["Tarde", (time) => !!time && time >= "12" && time < "19"],
	["Noite", (time) => !!time && time >= "19"],
	["Sem hora", (time) => !time],
];

function away(day: string, today: string) {
	const days = (Date.parse(day) - Date.parse(today)) / 86_400_000;
	if (days === 0) return "hoje";
	if (days === 1) return "amanhã";
	if (days === -1) return "ontem";
	return days > 0 ? `daqui a ${days} dias` : `há ${-days} dias`;
}

/** The chosen day and its tasks. */
export function ChosenDay({
	day: { day, tasks },
	today,
	parts,
	filtered,
	failed,
	filter,
	act,
	onEdit,
}: {
	day: Shown;
	today: string;
	/** By Manhã, Tarde and Noite. */
	parts?: boolean;
	filtered: boolean;
	failed: boolean;
	filter?: ReactNode;
	act: Act;
	onEdit: Edit;
}) {
	const groups = parts
		? PARTS.map(([name, has]) => ({
				name,
				list: tasks?.filter((task) => has(task.time)) ?? [],
			})).filter((group) => group.list.length > 0)
		: [{ name: "", list: tasks ?? [] }];

	return (
		<section className={styles.chosen} aria-labelledby="chosen-day">
			<div className={styles.dayhead}>
				<span className={styles.hero} aria-hidden="true">
					{Number(day.slice(8))}
				</span>
				<div className={page.grow}>
					<h2 id="chosen-day">{longDate(day)}</h2>
					<p className={ui.mut}>
						{away(day, today)}
						{tasks ? `, ${count(tasks.length)}` : ""}
					</p>
				</div>
				{filter}
			</div>
			{tasks?.length ? (
				<div className={ui.card}>
					{groups.map((group) => (
						<div key={group.name}>
							{group.name ? (
								<h3 className={styles.part}>{group.name}</h3>
							) : null}
							<ul className={ui.list}>
								{group.list.map((task) => (
									<li
										key={task.id}
										className={`${ui.row} ${task.done ? page.done : ""}`}
									>
										<Tick task={task} act={act} />
										<span className={task.time ? styles.hr : styles.nohr}>
											{task.time ? hour(task.time) : "sem hora"}
										</span>
										<div className={ui.tx}>
											<Title task={task} onEdit={onEdit} />
											<small className={page.sub}>
												<Marks spaceId={task.space_id} tags={task.tags} />
												<Repeats task={task} />
											</small>
										</div>
									</li>
								))}
							</ul>
						</div>
					))}
				</div>
			) : tasks ? (
				<p className={`${ui.card} ${page.empty}`}>
					{filtered ? "Nada neste dia com este filtro." : "Nada neste dia."}
				</p>
			) : failed ? null : (
				<p role="status" className={`${ui.mut} ${page.saving}`}>
					A carregar…
				</p>
			)}
		</section>
	);
}
