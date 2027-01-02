import {
	useCallback,
	useEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { ApiError, api, ok, type Schemas } from "../lib/api";

export type Day = Schemas["TodayOut"];
type Task = Schemas["TaskOut"];
export type Routine = Schemas["RoutineOut"];
/** Done tasks of the last 7 days, and the habits as they were 7 days ago. */
export type History = { day: string; done: Task[]; routines: Routine[] };
type Change = (day: Day) => Day;
export type Act = (
	change: Change,
	send: () => Promise<unknown>,
	/** Read once it is saved: only `send` knows what it did. */
	success?: () => string,
) => void;

/* Dates. An ISO day is read as UTC midnight, so no time zone can move it. */

export const addDays = (day: string, days: number) =>
	new Date(Date.parse(day) + days * 86_400_000).toISOString().slice(0, 10);

const long = new Intl.DateTimeFormat("pt-PT", {
	weekday: "long",
	day: "numeric",
	month: "long",
	timeZone: "UTC",
});
/** "segunda, 4 de janeiro" */
export const longDate = (day: string) =>
	long.format(new Date(day)).replace("-feira", "");
export const weekday = (day: string) => longDate(day).split(",")[0];
/** "4 jan": Portuguese month names shorten to their first three letters. */
export const shortDate = (day: string) =>
	`${Number(day.slice(8))} ${longDate(day).split(" de ")[1].slice(0, 3)}`;

/** "hoje, 4 jan" or "sex, 8 jan" */
export const dayName = (day: string, today: string) =>
	`${day === today ? "hoje" : weekday(day).slice(0, 3)}, ${shortDate(day)}`;

/** "09:00:00" as "9:00" */
export const hour = (time: string) => time.slice(0, 5).replace(/^0/, "");

/* The clock of Lisbon, "2027-01-04 15:10", and the width of the window. */

const lisbon = new Intl.DateTimeFormat("sv-SE", {
	timeZone: "Europe/Lisbon",
	dateStyle: "short",
	timeStyle: "short",
});

export function useClock() {
	const [now, setNow] = useState(() => lisbon.format(new Date()));
	useEffect(() => {
		const timer = setInterval(() => setNow(lisbon.format(new Date())), 5000);
		return () => clearInterval(timer);
	}, []);
	return now;
}

const WIDE = "(min-width: 900px)";
const watchWidth = (changed: () => void) => {
	const query = matchMedia(WIDE);
	query.addEventListener("change", changed);
	return () => query.removeEventListener("change", changed);
};

export function useWide() {
	return useSyncExternalStore(
		watchWidth,
		() => matchMedia(WIDE).matches,
		() => false,
	);
}

/* Changes: what a tap does to the day before the API has answered. */

const byTime = (a: Task, b: Task) =>
	(a.time ?? "99").localeCompare(b.time ?? "99") || a.id - b.id;

export const setDone =
	(id: number, done: boolean): Change =>
	(day) => {
		const one = (task: Task) => (task.id === id ? { ...task, done } : task);
		return {
			...day,
			tasks: day.tasks.map(one),
			overdue: day.overdue.map(one),
			routines: day.routines.map((routine) => {
				if (!routine.tasks.some((task) => task.id === id)) return routine;
				const tasks = routine.tasks.map(one);
				const count = tasks.filter((task) => task.done).length;
				return {
					...routine,
					tasks,
					done: count,
					complete: count >= routine.total,
				};
			}),
		};
	};

export const moveToToday =
	(id: number): Change =>
	(day) => {
		const task = day.overdue.find((one) => one.id === id);
		if (!task) return day;
		return {
			...day,
			overdue: day.overdue.filter((one) => one.id !== id),
			tasks: [...day.tasks, { ...task, day: day.day }].sort(byTime),
		};
	};

export const addCount =
	(id: number, delta: number): Change =>
	(day) => ({
		...day,
		routines: day.routines.map((routine) => {
			if (routine.id !== id) return routine;
			const done = routine.done + delta;
			return {
				...routine,
				done,
				complete: done >= routine.total,
				week: routine.week.map((one) =>
					one.day === day.day ? { ...one, done } : one,
				),
			};
		}),
	});

/* A new task. */

export type Draft = Schemas["TaskCreate"] & {
	/** A tag still only a name: made first, and given to the task. */
	newTag?: string;
	repeat?: Pick<Schemas["TaskRepeat"], "weekdays" | "until">;
};

/** Where a task goes when nobody says otherwise. */
export const ownSpace = (spaces: Schemas["SpaceOut"][]) =>
	spaces.find((space) => space.kind === "personal") ?? spaces[0];

// On their way, by space and name: asked twice at once, the API would get two.
const tagging = new Map<string, Promise<Schemas["TagOut"]>>();

/** The API answers the tag it already has for a name. */
export function createTag(space_id: number, name: string) {
	const key = `${space_id}:${name.toLowerCase()}`;
	const post =
		tagging.get(key) ??
		ok(api.POST("/tags", { body: { space_id, name } })).finally(() =>
			tagging.delete(key),
		);
	tagging.set(key, post);
	return post;
}

/** Creates it, and says what was created. Of a repeated one, answers the first. */
export async function createTask(
	{ repeat, newTag, ...task }: Draft,
	today: string,
) {
	if (newTag) {
		const { id } = await createTag(task.space_id, newTag);
		task.tag_ids = [...new Set([...task.tag_ids, id])];
	}
	const made = repeat
		? await ok(api.POST("/tasks/repeat", { body: { ...task, ...repeat } }))
		: [await ok(api.POST("/tasks", { body: task }))];
	const [first] = made;
	const when = dayName(first.day, today);
	if (repeat) {
		const days = made.length === 1 ? "dia," : "dias, o primeiro";
		return [
			`Criada em ${made.length} ${days} ${when}: ${first.title}`,
			first,
		] as const;
	}
	const said = `Criada${first.day === today ? "" : ` para ${when}`}: ${first.title}`;
	return [said, first] as const;
}

/* Loading and saving. */

// A space the person was removed from answers 404: the others still count.
export function gone(error: unknown) {
	if (error instanceof ApiError && error.status === 404) return [];
	throw error;
}

/** The tasks of every space between two days, both counted; no routine steps. */
export async function tasksBetween(
	spaces: Schemas["SpaceOut"][],
	start: string,
	end: string,
) {
	const lists = await Promise.all(
		spaces.map(({ id }) =>
			ok(
				api.GET("/tasks", {
					params: { query: { space_id: id, start, end } },
				}),
			).catch(gone),
		),
	);
	if (!lists.every(Array.isArray)) throw new Error("not tasks");
	return lists
		.flat()
		.filter((task) => task.routine_id === null)
		.sort(byTime);
}

async function loadHistory(
	day: string,
	spaces: Schemas["SpaceOut"][],
): Promise<History> {
	const [tasks, routines] = await Promise.all([
		tasksBetween(spaces, addDays(day, -6), day),
		Promise.all(
			spaces.map(({ id }) =>
				ok(
					api.GET("/routines", {
						params: { query: { space_id: id, day: addDays(day, -7) } },
					}),
				).catch(gone),
			),
		),
	]);
	return {
		day,
		done: tasks.filter((task) => task.done),
		routines: routines.flat(),
	};
}

const failure = (error: unknown) =>
	error instanceof ApiError && error.status === 404
		? "Já não existe, ou deixaste de ter acesso."
		: "Não consegui guardar. Ficou como estava.";

/**
 * A title still not saved when its field went away, for the next one, with the day
 * it was meant for. By the personal space, so nobody else who signs in sees it.
 */
export const unsaved = new Map<number, { title: string; day: string }>();

// Outside the page: a save still on its way when it goes is waited for by the next one.
// It never rejects, so a save that failed does not stop those behind it.
let queue = Promise.resolve();
/** Once the saves asked for until now are done. */
export const settled = () => queue;

// Outside the page too: a save that fails after its page went away is said on the next
// one. With the personal space, so nobody else who signs in sees it.
type Message = { home: number; error: boolean; text: string };
let message: Message | undefined;
const watchers = new Set<() => void>();
function say(next?: Message) {
	message = next;
	for (const changed of watchers) changed();
}
const watchMessage = (changed: () => void) => {
	watchers.add(changed);
	return () => {
		watchers.delete(changed);
	};
};
/** It was on screen: the next page does not say it again. */
export const forgetMessage = () => say();

/**
 * What is on screen is the last answer of the API plus the taps still on their way.
 * Once none is, everything is asked again, so rings and bars agree with the server.
 * `get` answers for `key`: an answer is never shown under another key.
 */
export function useLive(
	spaces: Schemas["SpaceOut"][],
	key: string,
	get: () => Promise<Day>,
	/** Once an answer is on screen. */
	after?: (day: Day, current: () => boolean) => void,
) {
	const [server, setServer] = useState<{ key: string; day: Day }>();
	const [changes, setChanges] = useState<Change[]>([]);
	const [failed, setFailed] = useState<string>();
	const home = ownSpace(spaces)?.id;
	const said = useSyncExternalStore(
		watchMessage,
		() => message,
		() => undefined,
	);
	const latest = useRef(0);
	const sending = useRef(0);

	const load = useCallback(async () => {
		const mine = ++latest.current;
		// An answer older than a newer request, or than a tap, is dropped.
		const current = () => mine === latest.current;
		// Asked before a save ends, the answer would not have it.
		await queue;
		try {
			const day = await get();
			if (!current()) return;
			setServer({ key, day });
			setFailed(undefined);
			if (unsaved.has(home)) {
				const text = "Não consegui criar a tarefa. O título ficou no campo.";
				say({ home, error: true, text });
			}
			after?.(day, current);
		} catch {
			if (current()) setFailed(key);
		}
	}, [home, key, get, after]);

	// A save that ends asks for what is on screen then, not when it was tapped.
	const loader = useRef(load);
	useEffect(() => {
		loader.current = load;
		load();
	}, [load]);

	useEffect(() => {
		const back = () => {
			if (document.visibilityState === "visible") load();
		};
		document.addEventListener("visibilitychange", back);
		return () => document.removeEventListener("visibilitychange", back);
	}, [load]);

	const act: Act = (change, send, success) => {
		latest.current++;
		sending.current++;
		say();
		setChanges((list) => [...list, change]);
		// One at a time, in the order of the taps: an untick never overtakes its tick.
		queue = queue.then(async () => {
			try {
				await send();
				setServer((old) => old && { ...old, day: change(old.day) });
				const text = success?.();
				// A tap that failed is still said: a later success does not wipe it.
				if (text && !message?.error) say({ home, error: false, text });
			} catch (error) {
				// A title kept for the next field is said with it, by `load`.
				if (!unsaved.has(home))
					say({ home, error: true, text: failure(error) });
			}
			setChanges((list) => list.filter((one) => one !== change));
			if (--sending.current === 0) loader.current();
		});
	};

	return {
		data:
			server?.key === key
				? changes.reduce((day, change) => change(day), server.day)
				: undefined,
		/** Something was answered once, for this key or another. */
		answered: server !== undefined,
		stale: failed === key,
		message: said?.home === home ? said : undefined,
		saving: changes.length > 0,
		act,
		load,
	};
}

async function getToday() {
	const answer = await ok(api.GET("/today"));
	if (!Array.isArray(answer.tasks)) throw new Error("not a day");
	return answer;
}

export function useToday(
	spaces: Schemas["SpaceOut"][],
	date: string,
	time: string,
) {
	const [history, setHistory] = useState<History | "failed">();
	const past = useCallback(
		async ({ day }: Day, current: () => boolean) => {
			try {
				const answer = await loadHistory(day, spaces);
				if (current()) setHistory(answer);
			} catch {
				if (!current()) return;
				// A history of the same day stays on screen.
				setHistory((old) =>
					old !== "failed" && old?.day === day ? old : "failed",
				);
			}
		},
		[spaces],
	);
	const live = useLive(spaces, "today", getToday, past);
	const { data, load } = live;

	// The day turned in Lisbon with the page in front: ask, and again each minute
	// while the API, behind the device's clock, still answers the day before.
	const behind = data && data.day !== date ? time : "";
	useEffect(() => {
		if (behind) load();
	}, [load, behind]);

	return { ...live, history };
}
