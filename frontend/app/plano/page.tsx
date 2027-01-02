"use client";

import { useState } from "react";
import type { Schemas } from "../../lib/api";
import { Icon } from "../icons";
import { Messages } from "../messages";
import page from "../page.module.css";
import { useAccount } from "../session";
import { TaskEdit } from "../task-edit";
import { Picker } from "../task-sheet";
import { addDays, dayName, useClock, useWide, weekday } from "../today-data";
import { NewTask } from "../today-new";
import ui from "../ui.module.css";
import styles from "./plan.module.css";
import {
	addMonths,
	daysBetween,
	doneOf,
	keysOf,
	monday,
	type Only,
	usePlan,
} from "./plan-data";
import { ChosenDay } from "./plan-day";
import { Filter } from "./plan-filter";
import { Month } from "./plan-month";
import { Board, Piles } from "./plan-week";
import { Routines } from "./routines";

const full = new Intl.DateTimeFormat("pt-PT", {
	day: "numeric",
	month: "long",
	year: "numeric",
	timeZone: "UTC",
});
const VIEWS = ["Semana", "Mês", "Rotinas"] as const;

const monthName = new Intl.DateTimeFormat("pt-PT", {
	month: "long",
	timeZone: "UTC",
});

export default function Plan() {
	const { spaces } = useAccount();
	const [today, time] = useClock().split(" ");
	const wide = useWide();
	const [view, setView] = useState<(typeof VIEWS)[number]>("Semana");
	const monthly = view === "Mês";
	const routines = view === "Rotinas";
	const [editing, setEditing] = useState<Schemas["TaskOut"]>();
	// Only a chosen day is kept: the rest of the time it moves with today.
	const [picked, setPicked] = useState<string>();
	const day = picked ?? today;
	const choose = (next: string) => setPicked(next === today ? undefined : next);
	const [only, setOnly] = useState<Only>();

	const firstOfMonth = `${day.slice(0, 8)}01`;
	const start = monday(monthly ? firstOfMonth : day);
	const end = addDays(
		monday(monthly ? addDays(addMonths(firstOfMonth, 1), -1) : day),
		6,
	);
	const { data, answered, stale, message, saving, act, load } = usePlan(
		spaces,
		start,
		end,
	);
	const tasks = data?.tasks.filter(
		(task) => !only || keysOf(task).includes(only.key),
	);
	const days = daysBetween(start, end).map((one) => ({
		day: one,
		tasks: tasks?.filter((task) => task.day === one),
	}));
	const chosen = days.find((one) => one.day === day) ?? { day };
	const inMonth = tasks?.filter((task) => task.day.startsWith(day.slice(0, 7)));
	const month = monthName.format(new Date(day));
	const filtered = !!only;

	const filter = (
		<Filter tasks={data?.tasks ?? []} only={only} onPick={setOnly} />
	);
	const arrow = (by: -1 | 1) => (
		<button
			type="button"
			className={`${ui.btn} ${ui.quiet} ${styles.arrow}`}
			aria-label={
				monthly
					? `Mês ${by < 0 ? "anterior" : "seguinte"}`
					: `Semana ${by < 0 ? "anterior" : "seguinte"}`
			}
			onClick={() =>
				choose(monthly ? addMonths(day, by) : addDays(day, by * 7))
			}
		>
			<Icon name={by < 0 ? "left" : "right"} />
		</button>
	);
	const back = (
		<button
			type="button"
			className={`${ui.btn} ${ui.quiet} ${styles.back}`}
			onClick={() => setPicked(undefined)}
		>
			Hoje
		</button>
	);
	const chosenDay = (
		<ChosenDay
			day={chosen}
			today={today}
			parts={!monthly}
			filtered={filtered}
			failed={stale}
			filter={wide ? null : filter}
			act={act}
			onEdit={setEditing}
		/>
	);

	return (
		<main className={`${page.page} ${styles.plan}`}>
			<header className={page.top}>
				<div>
					<h1>Plano</h1>
					<p className={ui.mut}>
						{routines
							? "rotinas e hábitos"
							: monthly
								? inMonth
									? `${doneOf(inMonth)} de ${inMonth.length} tarefas feitas em ${month}`
									: month
								: full
										.formatRange(new Date(start), new Date(end))
										.replace(/\s*–\s*/, " a ")}
						{only && !routines ? (
							<span className={styles.only}>, só {only.label}</span>
						) : null}
					</p>
				</div>
				{/* Kept once there is something: another week must not empty the field. */}
				{answered ? (
					<NewTask
						today={today}
						day={day}
						name={
							day === today
								? "hoje"
								: monthly
									? `dia ${Number(day.slice(8))}`
									: weekday(day)
						}
						hidden={routines}
						wide={wide}
						act={act}
						onCreated={(task, fromSheet) => {
							// What was just created is on the page, not behind the filter.
							if (only && !keysOf(task).includes(only.key)) setOnly(undefined);
							if (fromSheet) choose(task.day);
						}}
					/>
				) : null}
			</header>
			<div className={styles.tools}>
				<fieldset className={styles.views} aria-label="Vista">
					{VIEWS.map((name) => (
						<button
							key={name}
							type="button"
							aria-pressed={view === name}
							onClick={() => setView(name)}
						>
							{name}
						</button>
					))}
				</fieldset>
				{wide && !routines ? filter : null}
				{monthly || routines ? null : (
					<div className={styles.nav}>
						{arrow(-1)}
						<Picker
							icon="calendar"
							type="date"
							className={styles.date}
							aria-label="Ir para uma data"
							text={dayName(day, today)}
							value={day}
							onChange={(event) => {
								// A year half typed, 0202, is no date to go to.
								const { value } = event.target;
								if (value.length === 10 && value >= "1900") choose(value);
							}}
						/>
						{arrow(1)}
						{back}
					</div>
				)}
			</div>
			{routines ? (
				<Routines today={today} wide={wide} />
			) : (
				<>
					{!data && stale ? (
						<div className={page.empty}>
							<Icon name="warning" />
							<p role="alert">Não consegui carregar estes dias.</p>
							<button
								type="button"
								className={`${ui.btn} ${ui.quiet}`}
								onClick={load}
							>
								Tentar outra vez
							</button>
						</div>
					) : null}
					{monthly ? (
						<div className={styles.monthly}>
							<div className={`${ui.card} ${styles.month}`}>
								<div className={styles.nav}>
									<h2>
										{month} <small>{day.slice(0, 4)}</small>
									</h2>
									{arrow(-1)}
									{arrow(1)}
									{back}
								</div>
								<Month
									days={days}
									today={today}
									chosen={day}
									wide={wide}
									filtered={filtered}
									onPick={choose}
								/>
							</div>
							{chosenDay}
						</div>
					) : wide ? (
						<Board
							days={days}
							today={today}
							now={time}
							chosen={day}
							filtered={filtered}
							onPick={(next) => {
								choose(next);
								document.getElementById("new-task")?.focus();
							}}
							act={act}
							onEdit={setEditing}
						/>
					) : (
						<>
							<Piles
								days={days}
								today={today}
								chosen={day}
								filtered={filtered}
								onPick={choose}
							/>
							<p className={styles.key}>
								<span>
									<i data-done />
									feita
								</span>
								<span>
									<i />
									por fazer
								</span>
								{tasks ? (
									<b>
										{doneOf(tasks)} de {tasks.length} feitas
									</b>
								) : null}
							</p>
							{chosenDay}
						</>
					)}
					{editing ? (
						<TaskEdit
							key={editing.id}
							task={editing}
							today={today}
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
				</>
			)}
		</main>
	);
}
