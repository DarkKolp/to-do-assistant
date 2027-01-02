// Stands in for the API: playwright.config.ts starts it with `node` on port 3101.
import { createServer, type ServerResponse } from "node:http";
import type { components } from "../lib/api-types";

type Schemas = components["schemas"];

const config: Schemas["ConfigOut"] = {
	supabase_url: "https://supabase.example",
	supabase_publishable_key: "invented-publishable-key",
};
const spaces: Schemas["SpaceOut"][] = [
	{ id: 1, name: "Casa da Praia", kind: "shared" },
	{ id: 2, name: `Horta${"abobrinha".repeat(12)}`, kind: "personal" },
];
// Every path asked for, so a test can prove that a request never got here.
const seen: string[] = [];

// A day of one invented account, kept so that a reload shows what was saved.
// A test seeds it with POST /world/<name> and signs in with the token
// "invented-day.<name>.<anything>". GET /world/<name> reads what was asked.
export type World = {
	day: string;
	spaces: Schemas["SpaceOut"][];
	tasks: Schemas["TaskOut"][];
	/** Ids of the last copies that end soon. */
	ending: number[];
	repetitions: Record<number, Schemas["Repetition"]>;
	routines: Pick<
		Schemas["RoutineOut"],
		"id" | "space_id" | "name" | "period" | "target" | "unit" | "step"
	>[];
	/** Habit counts, by "<routine id>:<day>". */
	counts: Record<string, number>;
	/** Spaces still listed that answer 404: the person was removed from them. */
	gone?: number[];
	/** The id of the next task made: a deleted id is never given again. */
	next?: number;
	/** Tags by space id. */
	tags?: Record<number, Schemas["TagOut"][]>;
};
export type Asked = {
	method: string;
	path: string;
	body: unknown;
	token: string;
};
const worlds = new Map<string, World & { log: Asked[] }>();

const plus = (day: string, days: number) =>
	new Date(Date.parse(day) + days * 86_400_000).toISOString().slice(0, 10);
const inOrder = (a: Schemas["TaskOut"], b: Schemas["TaskOut"]) =>
	a.day.localeCompare(b.day) ||
	(a.time ?? "99").localeCompare(b.time ?? "99") ||
	a.id - b.id;

function routinesOf(world: World, day: string): Schemas["RoutineOut"][] {
	const monday = plus(day, -((new Date(day).getUTCDay() + 6) % 7));
	const week = Array.from({ length: 7 }, (_, index) => plus(monday, index));
	return world.routines.map((routine) => {
		const count = (on: string) => world.counts[`${routine.id}:${on}`] ?? 0;
		const own = world.tasks
			.filter(
				(task) =>
					task.routine_id === routine.id &&
					(routine.period === "week"
						? week.includes(task.day)
						: task.day === day),
			)
			.sort(inOrder);
		const habit = routine.target !== null;
		const done = habit ? count(day) : own.filter((task) => task.done).length;
		const total = routine.target ?? own.length;
		return {
			...routine,
			done,
			total,
			complete: total > 0 && done >= total,
			tasks: habit ? [] : own,
			week: week.map((on) => {
				if (habit) return { day: on, done: count(on), total };
				const steps = world.tasks.filter(
					(task) => task.routine_id === routine.id && task.day === on,
				);
				return {
					day: on,
					done: steps.filter((task) => task.done).length,
					total: steps.length,
				};
			}),
		};
	});
}

function todayOf(world: World): Schemas["TodayOut"] {
	const { day } = world;
	const tasks = [...world.tasks].sort(inOrder);
	return {
		day,
		overdue: tasks.filter(
			(task) =>
				!task.done &&
				task.series_id === null &&
				task.routine_id === null &&
				task.day >= plus(day, -14) &&
				task.day < day,
		),
		tasks: tasks.filter((task) => task.day === day && task.routine_id === null),
		ending: tasks.filter((task) => world.ending.includes(task.id)),
		routines: routinesOf(world, day),
	};
}

function createIn(
	world: World,
	body: Schemas["TaskCreate"],
	day: string,
	series_id: string | null,
	routine_id: number | null = null,
): Schemas["TaskOut"] {
	const tags = world.tags?.[body.space_id] ?? [];
	world.next ??= 1000 + world.tasks.length;
	const task = {
		id: world.next++,
		space_id: body.space_id,
		title: body.title,
		day,
		time: body.time ? `${body.time}:00` : null,
		done: false,
		series_id,
		routine_id,
		tags: tags.filter((tag) => body.tag_ids?.includes(tag.id)),
	};
	world.tasks.push(task);
	return task;
}

const weekdayOf = (day: string) => (new Date(day).getUTCDay() + 6) % 7;
const daysOn = (day: string, until: string, weekdays: number[]) => {
	const days = [];
	for (let on = day; on <= until; on = plus(on, 1)) {
		if (weekdays.includes(weekdayOf(on))) days.push(on);
	}
	return days;
};
// "following": this one and the later ones of its series.
const reached = (world: World, task: Schemas["TaskOut"], url: URL) =>
	url.searchParams.get("scope") === "following" && task.series_id
		? world.tasks.filter(
				(one) => one.series_id === task.series_id && one.day >= task.day,
			)
		: [task];

// As backend/app/services/tasks.py: the copies to do are replaced, with new ids.
function repetition(
	world: World,
	method: string,
	task: Schemas["TaskOut"],
	body: Schemas["Repetition"],
) {
	const own = world.tasks.filter((one) => one.series_id === task.series_id);
	if (method === "GET") {
		const until = own
			.map((one) => one.day)
			.sort()
			.at(-1) as string;
		const last = own.filter((one) => one.day > plus(until, -7));
		return (
			world.repetitions[task.id] ?? {
				weekdays: [...new Set(last.map((one) => weekdayOf(one.day)))].sort(),
				until,
			}
		);
	}
	const ahead = own.filter((one) => one.day >= task.day);
	const kept = new Set(ahead.filter((one) => one.done).map((one) => one.day));
	world.next ??= 1000 + world.tasks.length;
	world.tasks = world.tasks.filter((one) => one.done || !ahead.includes(one));
	delete world.repetitions[task.id];
	world.ending = world.ending.filter((one) => one !== task.id);
	return daysOn(task.day, body.until, body.weekdays)
		.filter((day) => !kept.has(day))
		.map((day) => {
			const made = { ...task, id: world.next as number, day, done: false };
			world.next = made.id + 1;
			world.tasks.push(made);
			return made;
		});
}

// As backend/app/services/routines.py.
function routineChange(
	world: World,
	method: string,
	path: string,
	body: object,
): unknown {
	if (path === "/routines") {
		const made = body as Schemas["RoutineCreate"];
		const routine = {
			id: 50 + world.routines.length,
			space_id: made.space_id,
			name: made.name,
			period: made.period,
			target: made.target ?? null,
			unit: made.unit ?? null,
			step: made.step,
		};
		world.routines.push(routine);
		return routine;
	}
	const id = Number(path.split("/")[2]);
	const routine = world.routines.find((one) => one.id === id);
	if (!routine) return undefined;
	if (path.endsWith("/steps")) {
		const step = body as Schemas["RoutineStepCreate"];
		const weekdays =
			step.weekdays ??
			(routine.period === "day"
				? [0, 1, 2, 3, 4, 5, 6]
				: [weekdayOf(step.day)]);
		const of = { ...step, space_id: routine.space_id, tag_ids: [] };
		const series = `step-${world.next ?? 1000 + world.tasks.length}`;
		return daysOn(step.day, step.until, weekdays).map((day) =>
			createIn(world, of, day, series, id),
		);
	}
	if (method === "PATCH") return Object.assign(routine, body);
	world.routines = world.routines.filter((one) => one !== routine);
	world.tasks = world.tasks.filter((one) => one.routine_id !== id);
	for (const key of Object.keys(world.counts)) {
		if (key.startsWith(`${id}:`)) delete world.counts[key];
	}
	return {};
}

// The requests of the pages, answered from the world.
function inWorld(
	world: World,
	method: string,
	url: URL,
	body: object,
): unknown {
	const path = url.pathname;
	const space = Number(url.searchParams.get("space_id"));
	const id = Number(path.split("/")[2]);
	if (path === "/spaces") return world.spaces;
	if (path === "/today") return todayOf(world);
	const asked = space || (body as { space_id?: number } | undefined)?.space_id;
	if (asked && world.gone?.includes(asked)) return undefined;
	if (path === "/routines" && method === "GET") {
		return routinesOf(world, url.searchParams.get("day") ?? "").filter(
			(routine) => routine.space_id === space,
		);
	}
	if (path.startsWith("/routines") && !path.endsWith("/count")) {
		return routineChange(world, method, path, body);
	}
	if (path === "/tags") {
		world.tags ??= {};
		if (method === "GET") return world.tags[space] ?? [];
		const { space_id, name } = body as Schemas["TagCreate"];
		world.tags[space_id] ??= [];
		const list = world.tags[space_id];
		// As the API: a name the space has answers that tag.
		let tag = list.find((one) => one.name === name);
		if (!tag) {
			const all = Object.values(world.tags).flat();
			tag = { id: 500 + all.length, name, description: null };
			list.push(tag);
		}
		return tag;
	}
	if (path === "/tasks" && method === "POST") {
		const { day } = body as Schemas["TaskCreate"];
		return createIn(world, body as Schemas["TaskCreate"], day, null);
	}
	if (path === "/tasks/repeat") {
		const { day, until, weekdays } = body as Schemas["TaskRepeat"];
		const series = `made-${world.next ?? 1000 + world.tasks.length}`;
		return daysOn(day, until, weekdays).map((on) =>
			createIn(world, body as Schemas["TaskRepeat"], on, series),
		);
	}
	if (path === "/tasks") {
		const start = url.searchParams.get("start") ?? "";
		const end = url.searchParams.get("end") ?? "";
		return world.tasks
			.filter((t) => t.space_id === space && t.day >= start && t.day <= end)
			.sort(inOrder);
	}
	if (path.endsWith("/count")) {
		const { day, delta } = body as Schemas["CountChange"];
		const key = `${id}:${day}`;
		world.counts[key] = Math.max(0, (world.counts[key] ?? 0) + (delta ?? 1));
		return { day, count: world.counts[key] };
	}
	const task = world.tasks.find((one) => one.id === id);
	if (!task) return undefined;
	if (path.endsWith("/repetition")) {
		return repetition(world, method, task, body as Schemas["Repetition"]);
	}
	if (method === "DELETE") {
		const gone = reached(world, task, url);
		world.tasks = world.tasks.filter((one) => !gone.includes(one));
		return {};
	}
	// The title, the time and the tags reach the following ones; not the rest.
	const { title, time, tag_ids, day, done } = body as Schemas["TaskUpdate"];
	const tags = world.tags?.[task.space_id] ?? [];
	for (const one of reached(world, task, url)) {
		if (title != null) one.title = title;
		if (time !== undefined) one.time = time && `${time}:00`;
		if (tag_ids) one.tags = tags.filter((tag) => tag_ids.includes(tag.id));
	}
	if (day != null) task.day = day;
	if (done != null) task.done = done;
	return task;
}

function send(
	response: ServerResponse,
	status: number,
	body: unknown,
	headers: Record<string, string> = {},
) {
	response.writeHead(status, {
		"content-type": "application/json",
		...headers,
	});
	response.end(typeof body === "string" ? body : JSON.stringify(body));
}

createServer(async (request, response) => {
	const url = new URL(request.url ?? "/", "http://127.0.0.1:3101");
	if (url.pathname === "/seen") {
		const marker = url.searchParams.get("marker") ?? "";
		return send(
			response,
			200,
			seen.filter((path) => path.includes(marker)),
		);
	}
	seen.push(request.url ?? "");
	const chunks: Buffer[] = [];
	for await (const chunk of request) chunks.push(chunk);
	const body = Buffer.concat(chunks);

	const [, root, name] = url.pathname.split("/");
	if (root === "world") {
		if (request.method === "POST") {
			worlds.set(name, { ...JSON.parse(body.toString()), log: [] });
		}
		return send(response, 200, worlds.get(name)?.log ?? []);
	}
	const token = request.headers.authorization?.replace("Bearer ", "") ?? "";
	const world = token.startsWith("invented-day.")
		? worlds.get(token.split(".")[1])
		: undefined;
	if (world) {
		const method = request.method ?? "GET";
		const json = body.length ? JSON.parse(body.toString()) : undefined;
		if (method !== "GET") {
			const path = url.pathname + url.search;
			world.log.push({ method, path, body: json, token });
		}
		const out = inWorld(world, method, url, json);
		return out === undefined
			? send(response, 404, { detail: "Invented: not found." })
			: send(response, 200, out);
	}

	switch (url.pathname) {
		case "/health":
			return send(response, 200, { status: "ok" });
		case "/config":
			return send(response, 200, config);
		case "/spaces":
			return request.headers.authorization === "Bearer invented-access-token"
				? send(response, 200, spaces)
				: send(response, 401, { detail: "Invented: sign in first." });
		case "/no-content":
			response.writeHead(204);
			return response.end();
		case "/html":
			return send(response, 200, "<h1>Invented page</h1>", {
				"content-type": "text/html",
			});
		case "/redirect":
			return send(response, 302, "{}", {
				location: `/echo${url.search}`,
			});
		case "/broken":
			return send(response, 500, "Internal Server Error", {
				"content-type": "text/plain",
			});
		case "/invalid":
			return send(response, 422, { detail: [{ msg: "Field required" }] });
		case "/cookie":
			return send(
				response,
				200,
				{ ok: true },
				{
					"set-cookie": "session=invented",
					"x-extra": "invented",
					"access-control-allow-origin": "*",
					"cache-control": "public, max-age=600",
				},
			);
		case "/drop":
			return request.socket.destroy();
		case "/slow":
			return setTimeout(() => send(response, 200, { slow: true }), 3000);
		default:
			return send(response, 200, {
				method: request.method,
				path: url.pathname,
				query: url.search,
				headers: request.headers,
				length: body.length,
				body: body.toString("base64"),
			});
	}
}).listen(3101, "127.0.0.1");
