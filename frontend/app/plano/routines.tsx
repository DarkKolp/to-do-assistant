import { type CSSProperties, useRef, useState } from "react";
import { api, ok } from "../../lib/api";
import { Icon, Plumb } from "../icons";
import { Messages } from "../messages";
import page from "../page.module.css";
import { useAccount } from "../session";
import {
	type Act,
	addCount,
	addDays,
	ownSpace,
	type Routine,
	shortDate,
	weekday,
} from "../today-data";
import { Marks, Tick } from "../today-tasks";
import ui from "../ui.module.css";
import { RoutineSheet } from "./routine-sheet";
import styles from "./routines.module.css";
import { type Draft, newDraft, useRoutines } from "./routines-data";

type Open = { id?: number; habit: boolean; atStep?: boolean };
type Edit = (routine: Routine, atStep?: boolean) => void;

const list = new Intl.ListFormat("pt-PT");
// Outside the view, so a draft outlives a change of view or page. Its key has the
// personal space: nobody else who signs in sees it.
const drafts = new Map<string, Draft>();
// Outside too: one save at a time, even after another view.
let locked = false;
const isComplete = ({ done, total }: { done: number; total: number }) =>
	total > 0 && done >= total;

/** One mark for each part, or one bar when there are too many. */
function Parts({ done, total }: { done: number; total: number }) {
	return (
		<span className={styles.parts} aria-hidden="true">
			{total <= 10 ? (
				Array.from({ length: total }, (_, index) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: equal marks
					<i key={index} data-on={index < done || undefined} />
				))
			) : (
				<i
					className={styles.bar}
					style={{ "--v": Math.min(done / total, 1) } as CSSProperties}
				/>
			)}
		</span>
	);
}

function Pencil() {
	return (
		<svg viewBox="0 0 24 24" aria-hidden="true" className={ui.icon}>
			<path d="M4 20l1-4L16 5l3 3L8 19zM14 7l3 3" />
		</svg>
	);
}

/** The days up to today of a daily routine or habit; today as it is on screen. */
const daysOf = (routine: Routine, today: string) =>
	routine.week
		.filter((one) => one.day <= today)
		.map((one) =>
			one.day === today
				? { ...one, done: routine.done, total: routine.total }
				: one,
		);

/** A routine of steps: its name, how it goes and what to tick. */
function Steps({
	routine,
	today,
	startOpen,
	act,
	edit,
}: {
	routine: Routine;
	today: string;
	startOpen: boolean;
	act: Act;
	edit: Edit;
}) {
	// Kept from the first render: completing a routine does not close it.
	const [open] = useState(startOpen);
	const { id, name, done, total, complete, period } = routine;
	const weekly = period === "week";
	const kept = weekly
		? [0, 7, 14, 21].filter((at) => {
				if (at === 21) return complete;
				const week = routine.week.slice(at, at + 7);
				return isComplete({
					done: week.reduce((sum, one) => sum + one.done, 0),
					total: week.reduce((sum, one) => sum + one.total, 0),
				});
			}).length
		: daysOf(routine, today).slice(-7).filter(isComplete).length;
	const Title = weekly ? "h3" : "h2";
	return (
		<>
			<div className={styles.head}>
				<Title id={`routine-${id}`}>{name}</Title>
				<Marks spaceId={routine.space_id} />
				<button
					type="button"
					className={styles.edit}
					aria-label={`Mudar: ${name}`}
					onClick={() => edit(routine)}
				>
					<Pencil />
				</button>
			</div>
			<details className={styles.steps} open={open}>
				<summary>
					<b className={complete ? styles.ok : ""}>
						{complete ? <Icon name="check" /> : null}
						{total === 0
							? `sem passos ${weekly ? "esta semana" : "hoje"}`
							: `${done} de ${total} ${total === 1 ? "passo" : "passos"}`}
					</b>
					<span className={ui.mut}>
						completa em {kept} de {weekly ? "4 semanas" : "7 dias"}
					</span>
					<Icon name="down" />
					<Parts done={done} total={total} />
				</summary>
				<ul>
					{routine.tasks.map((task) => (
						<li
							key={task.id}
							className={`${ui.row} ${task.done ? page.done : ""}`}
						>
							<Tick task={task} act={act} />
							<div className={ui.tx}>
								<b>{task.title}</b>
								{weekly ? <small>{weekday(task.day)}</small> : null}
							</div>
						</li>
					))}
				</ul>
				<button
					type="button"
					className={styles.add}
					aria-label={`Juntar um passo: ${name}`}
					onClick={() => edit(routine, true)}
				>
					<Icon name="plus" />
					Juntar um passo
				</button>
			</details>
		</>
	);
}

function Habits({
	habits,
	today,
	act,
	edit,
}: {
	habits: Routine[];
	today: string;
	act: Act;
	edit: Edit;
}) {
	return (
		<section className={ui.card} aria-labelledby="habits-title">
			<div className={ui.title}>
				<h2 id="habits-title">Hábitos</h2>
				<span className={`${ui.mut} ${page.aside}`}>
					{habits.filter((one) => one.complete).length} de {habits.length}{" "}
					cumpridos
				</span>
			</div>
			<ul>
				{habits.map((habit) => {
					const { id, name, done, total, unit, step, complete } = habit;
					const left = total - done;
					// "−" takes what there is: the count never goes below zero.
					const count = (asked: number) => {
						const delta = Math.max(asked, -done);
						act(addCount(id, delta), () =>
							ok(
								api.POST("/routines/{routine_id}/count", {
									params: { path: { routine_id: id } },
									body: { day: today, delta },
								}),
							),
						);
					};
					return (
						<li key={id} className={styles.habit}>
							<div className={ui.tx}>
								<button
									type="button"
									className={styles.name}
									aria-label={`Mudar: ${name}`}
									onClick={() => edit(habit)}
								>
									<b>{name}</b>
									<Pencil />
								</button>
								<small className={`${page.sub} ${complete ? page.ok : ""}`}>
									{complete ? <Icon name="check" /> : null}
									{complete
										? "cumprido"
										: left === 1
											? "falta 1"
											: `faltam ${left}${unit ? ` ${unit}` : ""}`}
									<Marks spaceId={habit.space_id} />
								</small>
							</div>
							<p className={styles.count}>
								<b>{done}</b> de {total}
							</p>
							<div className={page.stepper}>
								<button
									type="button"
									aria-label={`Menos ${step}: ${name}`}
									disabled={done === 0}
									onClick={(event) => {
										// At 0 it turns off, and would drop the focus.
										if (done <= step) {
											const plus = event.currentTarget.nextElementSibling;
											(plus as HTMLElement).focus();
										}
										count(-step);
									}}
								>
									<Icon name="minus" />
								</button>
								<button
									type="button"
									className={page.plus}
									aria-label={`Mais ${step}: ${name}`}
									onClick={() => count(step)}
								>
									<Icon name="plus" />
								</button>
							</div>
							<Parts done={done} total={total} />
						</li>
					);
				})}
			</ul>
		</section>
	);
}

const inWeeks = <T,>(all: T[]) =>
	[0, 7, 14, 21].map((at) => all.slice(at, at + 7));

/** Four weeks: a column for each on a phone, a row for each on a desktop. */
function History({
	items,
	today,
	wide,
}: {
	items: Routine[];
	today: string;
	wide: boolean;
}) {
	const days = daysOf(items[0], today).map((one) => one.day);
	// More than five columns do not fit a phone: they go on below.
	const size = wide ? items.length : 5;
	const blocks = Array.from(
		{ length: Math.ceil(items.length / size) },
		(_, index) => items.slice(index * size, (index + 1) * size),
	);
	const label = (day: string, index: number) => {
		if (!wide && day === today) return "hoje";
		if (index !== 0) return null;
		if (!wide) return shortDate(day);
		const end = addDays(day, 6);
		const start =
			day.slice(0, 7) === end.slice(0, 7)
				? Number(day.slice(8))
				: shortDate(day);
		return `${start} a ${shortDate(end)}`;
	};
	return (
		<>
			{blocks.map((block) => (
				<ul key={block[0].id} className={styles.history}>
					<li className={styles.axis} aria-hidden="true">
						<span className={styles.cells}>
							{inWeeks(days).map((week) => (
								<span key={week[0] ?? "none"}>
									{week.map((day, index) => (
										<span
											key={day}
											className={day === today ? styles.today : undefined}
										>
											<b>{label(day, index)}</b>
											<small>{weekday(day)[0]}</small>
										</span>
									))}
								</span>
							))}
						</span>
						<Plumb className={styles.plumb} />
					</li>
					{block.map((item) => {
						const all = daysOf(item, today);
						return (
							<li key={item.id}>
								<span className={styles.who}>
									<b title={item.name}>{item.name}</b>
									{wide ? <Marks spaceId={item.space_id} /> : null}
								</span>
								<span className={styles.total}>
									<b>{all.filter(isComplete).length}</b>{" "}
									<small>de {all.length} dias</small>
								</span>
								<span className={styles.cells} aria-hidden="true">
									{inWeeks(all).map((week) => (
										<span key={week[0]?.day ?? "none"}>
											{week.map((one) => (
												<i
													key={one.day}
													data-state={
														isComplete(one)
															? "full"
															: one.done > 0
																? "part"
																: undefined
													}
												/>
											))}
										</span>
									))}
								</span>
							</li>
						);
					})}
				</ul>
			))}
			<p className={styles.key}>
				<span>
					<i />
					nada
				</span>
				<span>
					<i data-state="part" />
					em parte
				</span>
				<span>
					<i data-state="full" />
					completa
				</span>
			</p>
		</>
	);
}

/** How many of today's are complete, and what is missing. */
function Today({ items }: { items: Routine[] }) {
	const due = items.filter((one) => one.total > 0);
	if (due.length === 0) return null;
	const done = due.filter((one) => one.complete).length;
	const missing = due
		.filter((one) => !one.complete)
		.map((one) => {
			const left = one.total - one.done;
			const steps = left === 1 ? "passo" : "passos";
			// A habit's unit is written in the plural: with one left it stays out.
			const unit = left === 1 ? "" : (one.unit ?? "");
			return `${one.name} (${`${left} ${one.target === null ? steps : unit}`.trim()})`;
		});
	return (
		<div className={styles.summary}>
			<p>
				<b>{done}</b> de {due.length} completas hoje
			</p>
			<Parts done={done} total={due.length} />
			<p className={ui.mut}>
				{missing.length
					? `Por acabar: ${list.format(missing)}.`
					: "Está tudo feito por hoje."}
			</p>
		</div>
	);
}

/** What goes under the header of "Plano" when the view is "Rotinas". */
export function Routines({ today, wide }: { today: string; wide: boolean }) {
	const { spaces } = useAccount();
	const { data, stale, message, saving, act, load } = useRoutines(
		spaces,
		today,
	);
	const [open, setOpen] = useState<Open>();
	const [sending, setSending] = useState(false);
	const opener = useRef<HTMLElement>(null);

	const routines = data?.routines ?? [];
	const steps = routines.filter((one) => one.target === null);
	const daily = steps.filter((one) => one.period === "day");
	const weekly = steps.filter((one) => one.period === "week");
	const habits = routines.filter((one) => one.target !== null);
	const first = daily.find((one) => !one.complete);
	const history = [...daily, ...habits];
	const changing = routines.find((one) => one.id === open?.id);
	const keyOf = ({ id, habit }: Open) =>
		`${ownSpace(spaces).id} ${id ?? "new"} ${habit}`;
	const key = open && keyOf(open);

	function show(next: Open) {
		// Not while saving: the answer would come back behind the sheet.
		if (locked) return;
		// Made, but not all of its steps: what is missing waits under its own pencil,
		// and "new" starts empty.
		const fresh = keyOf({ habit: next.habit });
		const made = drafts.get(fresh);
		if (made?.made) {
			drafts.set(keyOf({ id: made.made, habit: next.habit }), made);
			drafts.delete(fresh);
		}
		opener.current = document.activeElement as HTMLElement;
		setOpen(next);
	}
	const edit: Edit = (routine, atStep) =>
		show({ id: routine.id, habit: routine.target !== null, atStep });

	function run(send: () => Promise<void>, said: () => string) {
		locked = true;
		setSending(true);
		act(
			(day) => day,
			async () => {
				try {
					await send();
				} finally {
					locked = false;
					setSending(false);
				}
			},
			said,
		);
	}

	const create = (
		<div className={styles.new}>
			{["Nova rotina", "Novo hábito"].map((text, index) => (
				<button
					key={text}
					type="button"
					className={`${ui.btn} ${ui.quiet}`}
					// Not `disabled` while saving: the focus comes back here.
					aria-disabled={sending}
					onClick={() => show({ habit: !!index })}
				>
					<Icon name="plus" />
					{text}
				</button>
			))}
		</div>
	);
	const summary = <Today items={history} />;

	return (
		<>
			{!data ? (
				stale ? (
					<div className={page.empty}>
						<Icon name="warning" />
						<p role="alert">Não consegui carregar as rotinas.</p>
						<button
							type="button"
							className={`${ui.btn} ${ui.quiet}`}
							onClick={load}
						>
							Tentar outra vez
						</button>
					</div>
				) : (
					<p role="status" className={ui.mut}>
						A carregar…
					</p>
				)
			) : routines.length === 0 ? (
				<>
					<div className={page.empty}>
						<Icon name="repeat" />
						<p>Ainda não há rotinas nem hábitos.</p>
					</div>
					{create}
				</>
			) : (
				<>
					{wide ? create : summary}
					<div className={styles.layout}>
						{history.length > 0 ? (
							<section
								className={`${ui.card} ${styles.past}`}
								aria-labelledby="history-title"
							>
								<div className={ui.title}>
									<h2 id="history-title">Últimas 4 semanas</h2>
									<span className={`${ui.mut} ${page.aside}`}>
										dias completos
									</span>
								</div>
								<History items={history} today={today} wide={wide} />
								{wide ? summary : null}
							</section>
						) : null}
						<div className={page.stack}>
							{daily.map((routine) => (
								<section
									key={routine.id}
									className={ui.card}
									aria-labelledby={`routine-${routine.id}`}
								>
									<Steps
										routine={routine}
										today={today}
										startOpen={routine === first}
										act={act}
										edit={edit}
									/>
								</section>
							))}
						</div>
						<div className={`${page.stack} ${styles.side}`}>
							{habits.length > 0 ? (
								<Habits habits={habits} today={today} act={act} edit={edit} />
							) : null}
							<section
								className={`${ui.card} ${styles.later}`}
								aria-labelledby="weekly-title"
							>
								<div className={ui.title}>
									<h2 id="weekly-title">Rotinas da semana</h2>
									{weekly.length === 0 ? (
										<span className={`${ui.mut} ${page.aside}`}>nenhuma</span>
									) : null}
								</div>
								{weekly.length === 0 ? (
									<p className={ui.mut}>
										Servem para o que fazes uma vez por semana.
									</p>
								) : (
									<ul className={ui.list}>
										{weekly.map((routine) => (
											<li key={routine.id} className={styles.weekly}>
												<Steps
													routine={routine}
													today={today}
													startOpen={!routine.complete}
													act={act}
													edit={edit}
												/>
											</li>
										))}
									</ul>
								)}
							</section>
						</div>
					</div>
					{wide ? null : create}
				</>
			)}
			<Messages
				message={message}
				saving={saving}
				stale={!!data && stale}
				load={load}
			/>
			{open && key && (open.id === undefined || changing) ? (
				<RoutineSheet
					key={key}
					routine={changing}
					habit={open.habit}
					atStep={!!open.atStep}
					today={today}
					initial={drafts.get(key) ?? newDraft(ownSpace(spaces).id, changing)}
					keep={(draft) => drafts.set(key, draft)}
					forget={() => drafts.delete(key)}
					sending={sending}
					run={run}
					onClose={() => {
						const draft = drafts.get(key);
						// Of a change left unsaved without a failure, only the steps come back.
						if (open.id !== undefined && !locked && draft && !draft.error) {
							const { title, steps, weekdays, until } = draft;
							if (title || steps.length) {
								const clean = newDraft(ownSpace(spaces).id, changing);
								drafts.set(key, { ...clean, title, steps, weekdays, until });
							} else drafts.delete(key);
						}
						setOpen(undefined);
						// Safari does not focus a tapped button, so nothing would return here.
						opener.current?.focus();
					}}
				/>
			) : null}
		</>
	);
}
