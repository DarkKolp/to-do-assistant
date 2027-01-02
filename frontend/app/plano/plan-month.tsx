import { Fragment } from "react";
import { longDate } from "../today-data";
import ui from "../ui.module.css";
import styles from "./plan.module.css";
import { doneOf, type Shown, type Task, tally } from "./plan-data";

/** One part per task; too many to tell apart, and only the share is drawn. */
function Ring({ tasks, late }: { tasks: Task[]; late: boolean }) {
	const total = tasks.length;
	if (total === 0) return null;
	const done = doneOf(tasks);
	// The circle measures 100.
	const gap = total > 1 && total <= 12 ? 4.5 : 0;
	const part = 100 / total - gap;
	const circle = { cx: 18, cy: 18, r: 15.9155 };
	return (
		<svg viewBox="0 0 36 36" aria-hidden="true">
			<circle
				{...circle}
				data-late={late || undefined}
				strokeDasharray={gap ? `${part} ${gap}` : undefined}
			/>
			{done > 0 ? (
				<circle
					{...circle}
					data-done
					strokeDasharray={
						gap
							? `${`${part} ${gap} `.repeat(done - 1)}${part} 100`
							: `${(100 * done) / total} 100`
					}
				/>
			) : null}
		</svg>
	);
}

/** Of a week on a desktop: how many, and how many are done. */
function Total({ days }: { days: Shown[] }) {
	if (days.some((day) => !day.tasks)) return <div className={styles.total} />;
	const tasks = days.flatMap((day) => day.tasks ?? []);
	const done = doneOf(tasks);
	return (
		<div className={styles.total}>
			<b>
				{tasks.length}
				<span className={ui.sr}> tarefas na semana</span>
			</b>
			<span className={styles.bar} aria-hidden="true">
				<i style={{ width: `${(done / (tasks.length || 1)) * 100}%` }} />
				<u style={{ width: tasks.length > done ? "100%" : 0 }} />
			</span>
			<small>
				{done ? `${done} feitas` : tasks.length ? "por fazer" : "livre"}
			</small>
		</div>
	);
}

const WEEKDAYS = ["seg", "ter", "qua", "qui", "sex", "sáb", "dom"];

export function Month({
	days,
	today,
	chosen,
	wide,
	filtered,
	onPick,
}: {
	/** Whole weeks, from a Monday to a Sunday. */
	days: Shown[];
	today: string;
	chosen: string;
	wide: boolean;
	filtered: boolean;
	onPick: (day: string) => void;
}) {
	const weeks = Array.from({ length: days.length / 7 }, (_, index) =>
		days.slice(index * 7, index * 7 + 7),
	);
	return (
		<>
			<div className={styles.calendar}>
				{WEEKDAYS.map((name) => (
					<span key={name} aria-hidden="true">
						{name}
					</span>
				))}
				{wide ? <span>semana</span> : null}
				{weeks.map((week) => (
					<Fragment key={week[0].day}>
						{week.map(({ day, tasks }) => {
							const done = doneOf(tasks ?? []);
							const left = day < today ? (tasks?.length ?? 0) - done : 0;
							const label = [
								longDate(day),
								tasks && tally(tasks, filtered),
								left > 0 &&
									`${left} ${left === 1 ? "ficou" : "ficaram"} para trás`,
							];
							return (
								<button
									key={day}
									type="button"
									className={styles.cell}
									data-out={day.slice(0, 7) !== chosen.slice(0, 7) || undefined}
									aria-pressed={day === chosen}
									aria-current={day === today ? "date" : undefined}
									aria-label={label.filter(Boolean).join(", ")}
									onClick={() => onPick(day)}
								>
									<span className={styles.ring}>
										<Ring tasks={tasks ?? []} late={day < today} />
										<b>{Number(day.slice(8))}</b>
									</span>
									{wide && tasks ? (
										<small>
											{day === today ? "hoje, " : ""}
											{tasks.length === 0
												? filtered
													? "0"
													: "livre"
												: done
													? `${done} de ${tasks.length}`
													: tasks.length}
										</small>
									) : null}
								</button>
							);
						})}
						{wide ? <Total days={week} /> : null}
					</Fragment>
				))}
			</div>
			<p className={styles.key}>
				<span>
					<i data-done />
					feita
				</span>
				<span>
					<i />
					por fazer
				</span>
				<span>
					<i data-late />
					ficou para trás
				</span>
			</p>
		</>
	);
}
