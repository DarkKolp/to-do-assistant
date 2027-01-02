import { useCallback } from "react";
import { ApiError, api, ok, type Schemas } from "../../lib/api";
import { addDays, type Day, type Routine, useLive } from "../today-data";

// A space the person was removed from answers 404: the others still count.
function gone(error: unknown) {
	if (error instanceof ApiError && error.status === 404) return [];
	throw error;
}

/** This week's routines of one space, their `week` reaching back 4 weeks. */
async function fourWeeks(space_id: number, today: string): Promise<Routine[]> {
	const weeks = await Promise.all(
		[21, 14, 7, 0].map((back) =>
			ok(
				api.GET("/routines", {
					params: { query: { space_id, day: addDays(today, -back) } },
				}),
			).catch(gone),
		),
	);
	if (!weeks.every(Array.isArray)) throw new Error("not routines");
	return weeks[3].map((routine) => ({
		...routine,
		week: weeks.flatMap(
			(list) => list.find((one) => one.id === routine.id)?.week ?? [],
		),
	}));
}

/** Shaped as a day, so the ticks and counts of "Hoje" serve. */
export function useRoutines(spaces: Schemas["SpaceOut"][], today: string) {
	const get = useCallback(
		async (): Promise<Day> => ({
			day: today,
			tasks: [],
			overdue: [],
			ending: [],
			routines: (
				await Promise.all(spaces.map(({ id }) => fourWeeks(id, today)))
			).flat(),
		}),
		[spaces, today],
	);
	return useLive(spaces, `rotinas ${today}`, get);
}

/** What a sheet holds. The page keeps it, so nothing typed is lost with the sheet. */
export type Draft = {
	name: string;
	period: "day" | "week";
	space: number;
	target: string;
	unit: string;
	step: string;
	/** The step being written, and those written and not yet saved. */
	title: string;
	steps: string[];
	weekdays: number[];
	/** Not chosen: 4 weeks from today. */
	until?: string;
	/** Of a new routine, once the API has it: a retry never makes a second one. */
	made?: number;
	error: string;
};

export const newDraft = (space: number, routine?: Routine): Draft => ({
	name: routine?.name ?? "",
	period: routine?.period === "week" ? "week" : "day",
	space: routine?.space_id ?? space,
	target: String(routine?.target ?? ""),
	unit: routine?.unit ?? "",
	step: String(routine?.step ?? 1),
	title: "",
	steps: [],
	weekdays: [0, 1, 2, 3, 4, 5, 6],
	error: "",
});
