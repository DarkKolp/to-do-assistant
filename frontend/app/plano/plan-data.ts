import { useCallback } from "react";
import type { Schemas } from "../../lib/api";
import { addDays, type Day, tasksBetween, useLive } from "../today-data";

export type Task = Schemas["TaskOut"];
/** A day on screen; no tasks while they are not known. */
export type Shown = { day: string; tasks?: Task[] };

const weekIndex = (day: string) => (new Date(day).getUTCDay() + 6) % 7;
export const monday = (day: string) => addDays(day, -weekIndex(day));

export const daysBetween = (start: string, end: string) =>
	Array.from(
		{ length: (Date.parse(end) - Date.parse(start)) / 86_400_000 + 1 },
		(_, index) => addDays(start, index),
	);

/** The same day of another month, or its last. */
export function addMonths(day: string, months: number) {
	const [year, month, date] = day.split("-").map(Number);
	const at = month - 1 + months;
	const last = new Date(Date.UTC(year, at + 1, 0)).getUTCDate();
	return new Date(Date.UTC(year, at, Math.min(date, last)))
		.toISOString()
		.slice(0, 10);
}

/** The tasks between two days, shaped as a day so the ticks of "Hoje" serve. */
export function usePlan(
	spaces: Schemas["SpaceOut"][],
	start: string,
	end: string,
) {
	const get = useCallback(
		async (): Promise<Day> => ({
			day: start,
			tasks: await tasksBetween(spaces, start, end),
			overdue: [],
			ending: [],
			routines: [],
		}),
		[spaces, start, end],
	);
	return useLive(spaces, `${start} ${end}`, get);
}

export const doneOf = (tasks: Task[]) =>
	tasks.filter((task) => task.done).length;

export const count = (n: number) => (n === 1 ? "1 tarefa" : `${n} tarefas`);

/** "3 de 7 feitas", or "livre". */
export function tally(tasks: Task[], filtered: boolean) {
	if (tasks.length === 0) return filtered ? "0 tarefas" : "livre";
	return `${doneOf(tasks)} de ${tasks.length} feitas`;
}

/* The filter: a tag by its name in any space, or a shared space. */

export type Only = { key: string; label: string };
export const keysOf = (task: Task) => [
	`space:${task.space_id}`,
	...task.tags.map((tag) => `tag:${tag.name.toLowerCase()}`),
];
