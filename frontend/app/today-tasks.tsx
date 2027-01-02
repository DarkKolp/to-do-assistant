import {
	type ReactNode,
	type RefObject,
	useEffect,
	useRef,
	useState,
} from "react";
import { api, ok, type Schemas } from "../lib/api";
import { Icon, Plumb } from "./icons";
import styles from "./page.module.css";
import { useAccount } from "./session";
import {
	type Act,
	addDays,
	type Day,
	hour,
	moveToToday,
	setDone,
	shortDate,
	weekday,
} from "./today-data";
import ui from "./ui.module.css";

type Task = Schemas["TaskOut"];

/** The mark of a shared space, and the tags. */
export function Marks({
	spaceId,
	tags = [],
}: {
	spaceId: number;
	tags?: Task["tags"];
}) {
	const space = useAccount().spaces.find((one) => one.id === spaceId);
	return (
		<>
			{space?.kind === "shared" ? (
				<span className={`${styles.chip} ${styles.house}`}>
					<Icon name="people" />
					{space.name}
				</span>
			) : null}
			{tags.map((tag) => (
				<span key={tag.id} className={styles.chip}>
					{tag.name}
				</span>
			))}
		</>
	);
}

export type Edit = (task: Task) => void;

/** The title, which opens the task. */
export function Title({ task, onEdit }: { task: Task; onEdit: Edit }) {
	return (
		<b>
			<button
				type="button"
				className={styles.open}
				aria-haspopup="dialog"
				onClick={(event) => {
					// Safari does not focus a tapped button, so nothing would return here.
					event.currentTarget.focus();
					onEdit(task);
				}}
			>
				{task.title}
			</button>
		</b>
	);
}

/** The round check of a task or of a routine step. */
export function Tick({
	task,
	act,
	after,
}: {
	task: Task;
	act: Act;
	after?: (button: HTMLButtonElement) => void;
}) {
	return (
		<button
			type="button"
			id={`tick-${task.id}`}
			className={styles.tick}
			data-done={task.done || undefined}
			aria-label={`${task.done ? "Reabrir" : "Concluir"}: ${task.title}`}
			onClick={(event) => {
				const done = !task.done;
				act(setDone(task.id, done), () =>
					ok(
						api.PATCH("/tasks/{task_id}", {
							params: { path: { task_id: task.id } },
							body: { done },
						}),
					),
				);
				after?.(event.currentTarget);
			}}
		>
			<i />
		</button>
	);
}

/** The row is about to go: the focus moves to the same control of a row that stays. */
function leave(control: HTMLButtonElement) {
	const row = control.parentElement;
	if (!row?.parentElement || document.activeElement !== control) return;
	const rows = [...row.parentElement.children];
	const at = rows.indexOf(row);
	// A struck row is also on its way out.
	const stays = (one: Element) => !one.classList.contains(styles.done);
	const other =
		rows.slice(at + 1).find(stays) ?? rows.slice(0, at).reverse().find(stays);
	const same = other?.children[[...row.children].indexOf(control)];
	((same ?? document.getElementById("tasks-title")) as HTMLElement).focus();
}

function Row({
	task,
	act,
	after,
	onEdit,
	className = "",
}: {
	task: Task;
	act: Act;
	onEdit: Edit;
	after: (button: HTMLButtonElement) => void;
	className?: string;
}) {
	return (
		<li className={`${ui.row} ${task.done ? styles.done : ""} ${className}`}>
			<Tick task={task} act={act} after={after} />
			<div className={ui.tx}>
				<Title task={task} onEdit={onEdit} />
				<small className={styles.sub}>
					<Marks spaceId={task.space_id} tags={task.tags} />
				</small>
			</div>
			<span className={task.time && !task.done ? styles.end : styles.soft}>
				{task.time ? hour(task.time) : "sem hora"}
			</span>
		</li>
	);
}

const minutes = (time: string) =>
	Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

function until(wait: number) {
	if (wait === 0) return "agora";
	const hours = Math.floor(wait / 60);
	const rest = wait % 60;
	return `daqui a ${[hours && `${hours} h`, rest && `${rest} min`].filter(Boolean).join(" ")}`;
}

export function Tasks({
	data,
	now,
	wide,
	act,
	onEdit,
}: {
	data: Day;
	/** "15:10", in Lisbon. */
	now: string;
	wide: boolean;
	act: Act;
	onEdit: Edit;
}) {
	const summary: RefObject<HTMLElement | null> = useRef(null);
	const done = data.tasks.filter((task) => task.done);
	const open = data.tasks.filter((task) => !task.done);
	const late = open.filter((task) => task.time && task.time.slice(0, 5) < now);
	const ahead = open.filter((task) => !late.includes(task));
	const next = ahead.find((task) => task.time);

	// A ticked row changes place: the focus follows it, or goes to the fold.
	function follow(button: HTMLButtonElement) {
		if (document.activeElement !== button) return;
		requestAnimationFrame(() => {
			const moved = document.getElementById(button.id);
			moved?.focus({ preventScroll: true });
			if (document.activeElement !== moved) {
				summary.current?.focus({ preventScroll: true });
			}
		});
	}

	const row = (task: Task, className?: string) => (
		<Row
			key={task.id}
			task={task}
			act={act}
			after={follow}
			onEdit={onEdit}
			className={className}
		/>
	);

	return (
		<section className={ui.card} aria-labelledby="tasks-title">
			<div className={ui.title}>
				<h2 id="tasks-title" tabIndex={-1}>
					Tarefas
				</h2>
			</div>
			{data.tasks.length === 0 ? (
				<div className={styles.empty}>
					<Icon name="today" />
					<p>Nada para hoje.</p>
				</div>
			) : (
				<ol className={styles.thread}>
					{done.length === 0 ? null : wide ? (
						done.map((task) => row(task, styles.past))
					) : (
						<li className={styles.past}>
							<details className={styles.fold}>
								<summary ref={summary}>
									<span className={styles.dot}>
										<Icon name="check" />
									</span>
									<span className={styles.grow}>
										{done.length === 1 ? "1 feita" : `${done.length} feitas`}
									</span>
									<Icon name="down" />
								</summary>
								<ul>{done.map((task) => row(task))}</ul>
							</details>
						</li>
					)}
					{late.map((task) => row(task, styles.past))}
					<li className={styles.now}>
						<Plumb />
						<span>agora, {hour(now)}</span>
					</li>
					{ahead.map((task) =>
						task === next && task.time ? (
							<li key={task.id} className={styles.next}>
								<Tick task={task} act={act} after={follow} />
								<div className={ui.tx}>
									<span className={styles.big}>{hour(task.time)}</span>
									<Title task={task} onEdit={onEdit} />
									<small className={styles.sub}>
										a seguir, {until(minutes(task.time) - minutes(now))}
										<Marks spaceId={task.space_id} tags={task.tags} />
									</small>
								</div>
							</li>
						) : (
							row(task)
						),
					)}
				</ol>
			)}
		</section>
	);
}

/** Closed on a phone, always open on a desktop. Nothing inside is made until seen. */
function Fold({
	title,
	count,
	wide,
	children,
}: {
	title: string;
	count: number;
	wide: boolean;
	children: ReactNode;
}) {
	const [open, setOpen] = useState(false);
	const badge = <span className={styles.count}>{count}</span>;
	if (wide) {
		return (
			<div className={styles.group}>
				<div className={`${ui.title} ${styles.heading}`}>
					<h2>{title}</h2>
					{badge}
				</div>
				{children}
			</div>
		);
	}
	return (
		<details
			className={`${styles.group} ${styles.fold}`}
			onToggle={(event) => setOpen(event.currentTarget.open)}
		>
			<summary>
				<b className={styles.grow}>{title}</b>
				{badge}
				<Icon name="down" />
			</summary>
			{open ? children : null}
		</details>
	);
}

const WEEKDAYS = [
	"segundas",
	"terças",
	"quartas",
	"quintas",
	"sextas",
	"sábados",
	"domingos",
];
const list = new Intl.ListFormat("pt-PT");

/** [3] as "às quintas": 0 is Monday, and the weekend is masculine. */
function when(days: number[]) {
	if (days.length === 7) return "todos os dias";
	const named = (article: string, some: number[]) =>
		some.length && `${article} ${list.format(some.map((d) => WEEKDAYS[d]))}`;
	return [
		named(
			"às",
			days.filter((d) => d < 5),
		),
		named(
			"aos",
			days.filter((d) => d >= 5),
		),
	]
		.filter(Boolean)
		.join(" e ");
}

function Ending({
	task,
	routine,
	act,
	onEdit,
}: {
	task: Task;
	/** The routine it is a step of. */
	routine?: string;
	act: Act;
	onEdit: Edit;
}) {
	const [weekdays, setWeekdays] = useState<number[]>();
	const path = { task_id: task.id };

	useEffect(() => {
		let mounted = true;
		ok(
			api.GET("/tasks/{task_id}/repetition", {
				params: { path: { task_id: task.id } },
			}),
		).then(
			(answer) => mounted && setWeekdays(answer.weekdays),
			// The row still says when it ends, and "Prolongar" asks again.
			() => {},
		);
		return () => {
			mounted = false;
		};
	}, [task.id]);

	function extend() {
		let said = `Prolongada por 4 semanas: ${task.title}`;
		act(
			(day) => ({
				...day,
				ending: day.ending.filter((one) => one.id !== task.id),
			}),
			async () => {
				const now = await ok(
					api.GET("/tasks/{task_id}/repetition", { params: { path } }),
				);
				// `until` is the day of the series' last copy. Not this one: the series
				// changed elsewhere, and writing it again would remake edited copies.
				if (now.until !== task.day) {
					said = `A repetição já tinha mudado, ficou como está: ${task.title}`;
					return;
				}
				await ok(
					api.PUT("/tasks/{task_id}/repetition", {
						params: { path },
						body: { weekdays: now.weekdays, until: addDays(now.until, 28) },
					}),
				);
			},
			() => said,
		);
	}

	return (
		<li className={ui.row}>
			<div className={ui.tx}>
				{task.routine_id === null ? (
					<Title task={task} onEdit={onEdit} />
				) : (
					<b>{task.title}</b>
				)}
				<small className={styles.sub}>
					{routine ? `${routine}, ` : ""}
					{weekdays ? `${when(weekdays)}, ` : ""}a última é a{" "}
					{shortDate(task.day)}
					<Marks spaceId={task.space_id} />
				</small>
			</div>
			<button
				type="button"
				className={`${ui.btn} ${ui.quiet} ${styles.small}`}
				aria-label={`Prolongar: ${task.title}`}
				onClick={(event) => {
					leave(event.currentTarget);
					extend();
				}}
			>
				Prolongar
			</button>
		</li>
	);
}

export function Pending({
	data,
	wide,
	act,
	onEdit,
}: {
	data: Day;
	wide: boolean;
	act: Act;
	onEdit: Edit;
}) {
	const { overdue, ending } = data;
	if (overdue.length + ending.length === 0) return null;
	return (
		<section className={styles.pending} aria-label="Por resolver">
			{overdue.length > 0 ? (
				<Fold title="Ficou para trás" count={overdue.length} wide={wide}>
					<ul className={ui.list}>
						{overdue.map((task) => (
							<li
								key={task.id}
								className={`${ui.row} ${task.done ? styles.done : ""}`}
							>
								<Tick
									task={task}
									act={act}
									after={task.done ? undefined : leave}
								/>
								<div className={ui.tx}>
									<Title task={task} onEdit={onEdit} />
									<small className={styles.sub}>
										era {weekday(task.day)}, {shortDate(task.day)}
										<Marks spaceId={task.space_id} tags={task.tags} />
									</small>
								</div>
								<button
									type="button"
									className={`${ui.btn} ${ui.quiet} ${styles.small}`}
									aria-label={`Para hoje: ${task.title}`}
									onClick={(event) => {
										leave(event.currentTarget);
										act(moveToToday(task.id), () =>
											ok(
												api.PATCH("/tasks/{task_id}", {
													params: { path: { task_id: task.id } },
													body: { day: data.day },
												}),
											),
										);
									}}
								>
									Para hoje
								</button>
							</li>
						))}
					</ul>
				</Fold>
			) : null}
			{ending.length > 0 ? (
				<Fold title="Acaba em breve" count={ending.length} wide={wide}>
					<ul className={ui.list}>
						{ending.map((task) => (
							<Ending
								key={task.id}
								task={task}
								routine={
									data.routines.find((r) => r.id === task.routine_id)?.name
								}
								act={act}
								onEdit={onEdit}
							/>
						))}
					</ul>
				</Fold>
			) : null}
		</section>
	);
}
