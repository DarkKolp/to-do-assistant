import { Icon, Plumb } from "../icons";
import page from "../page.module.css";
import { type Act, hour, longDate, weekday } from "../today-data";
import { type Edit, Marks, Tick, Title } from "../today-tasks";
import ui from "../ui.module.css";
import styles from "./plan.module.css";
import { count, doneOf, type Shown, type Task, tally } from "./plan-data";
import { Repeats } from "./plan-day";

const number = (day: string) => Number(day.slice(8));

/** One block per task, the done ones first. */
function Blocks({ tasks }: { tasks?: Task[] }) {
	const done = doneOf(tasks ?? []);
	return (
		<span
			className={tasks?.length === 0 ? styles.none : styles.blocks}
			aria-hidden="true"
		>
			{tasks?.map((task, index) => (
				<i key={task.id} data-done={index < done || undefined} />
			))}
		</span>
	);
}

type Week = {
	days: Shown[];
	today: string;
	chosen: string;
	filtered: boolean;
	onPick: (day: string) => void;
};

/** The week on a phone: seven piles. */
export function Piles({ days, today, chosen, filtered, onPick }: Week) {
	return (
		<section className={`${ui.card} ${styles.piles}`} aria-label="A semana">
			{days.map(({ day, tasks }) => (
				<button
					key={day}
					type="button"
					aria-pressed={day === chosen}
					aria-current={day === today ? "date" : undefined}
					aria-label={`${longDate(day)}${tasks ? `, ${tally(tasks, filtered)}` : ""}`}
					onClick={() => onPick(day)}
				>
					<span>{day === today ? "hoje" : weekday(day).slice(0, 3)}</span>
					<b>{number(day)}</b>
					<Blocks tasks={tasks} />
					<small>
						{!tasks
							? "…"
							: tasks.length === 0
								? filtered
									? "0"
									: "livre"
								: doneOf(tasks)
									? `${doneOf(tasks)}/${tasks.length}`
									: tasks.length}
					</small>
				</button>
			))}
		</section>
	);
}

/** The week on a desktop: a column per day, a row per hour that stacks its tasks. */
export function Board({
	days,
	today,
	/** "15:10", in Lisbon. */
	now,
	chosen,
	filtered,
	onPick,
	act,
	onEdit,
}: Week & { now: string; act: Act; onEdit: Edit }) {
	const hours = days.flatMap(({ tasks }) =>
		(tasks ?? []).flatMap((task) =>
			task.time ? [Number(task.time.slice(0, 2))] : [],
		),
	);
	const thisHour = Number(now.slice(0, 2));
	if (days.some(({ day }) => day === today)) hours.push(thisHour);
	// At least the working day, so the week keeps its shape.
	const first = Math.min(9, ...hours);
	const span = Array.from(
		{ length: Math.max(18, ...hours) - first + 1 },
		(_, index) => first + index,
	);

	return (
		<div
			className={styles.board}
			style={{
				gridTemplateRows: `auto auto repeat(${span.length}, minmax(48px, auto))`,
			}}
		>
			<div className={styles.axis} aria-hidden="true">
				<span />
				<span>sem hora</span>
				{span.map((one) => (
					<span key={one}>{one}:00</span>
				))}
			</div>
			{days.map(({ day, tasks }) => {
				const isToday = day === today;
				const next = isToday
					? tasks?.find(
							(task) => !task.done && task.time && task.time.slice(0, 5) >= now,
						)
					: undefined;
				const card = (task: Task) => (
					<div
						key={task.id}
						className={`${styles.event} ${task.done ? page.done : ""}`}
						data-shared={task.space_id}
						data-next={task === next || undefined}
					>
						<Tick task={task} act={act} />
						{task.time ? <time>{hour(task.time)}</time> : null}
						<Title task={task} onEdit={onEdit} />
						<small className={page.sub}>
							{task === next ? <span>a seguir</span> : null}
							<Marks spaceId={task.space_id} tags={task.tags} />
							<Repeats task={task} />
						</small>
					</div>
				);
				return (
					<section
						key={day}
						className={styles.column}
						data-today={isToday || undefined}
						data-chosen={day === chosen || undefined}
						aria-label={`${longDate(day)}${tasks ? `, ${tally(tasks, filtered)}` : ""}`}
					>
						<header>
							<h2>
								{isToday ? "hoje" : weekday(day).slice(0, 3)}
								<b>{number(day)}</b>
							</h2>
							<button
								type="button"
								aria-pressed={day === chosen}
								aria-label={`Nova tarefa para ${longDate(day)}`}
								onClick={() => onPick(day)}
							>
								<Icon name="plus" />
							</button>
							<Blocks tasks={tasks} />
							<small>
								{!tasks
									? "…"
									: tasks.length === 0
										? filtered
											? "0 tarefas"
											: "dia livre"
										: doneOf(tasks)
											? tally(tasks, filtered)
											: count(tasks.length)}
							</small>
						</header>
						<div>{tasks?.filter((task) => !task.time).map(card)}</div>
						{span.map((one) => {
							const here =
								tasks?.filter(
									(task) => task.time && Number(task.time.slice(0, 2)) === one,
								) ?? [];
							if (!isToday || one !== thisHour) {
								return <div key={one}>{here.map(card)}</div>;
							}
							const past = (task: Task) => (task.time ?? "").slice(0, 5) < now;
							return (
								<div key={one}>
									{here.filter(past).map(card)}
									<p className={styles.now}>
										<Plumb />
										agora, {hour(now)}
									</p>
									{here.filter((task) => !past(task)).map(card)}
								</div>
							);
						})}
					</section>
				);
			})}
		</div>
	);
}
