import { randomUUID } from "node:crypto";
import {
	type APIRequestContext,
	expect,
	type Page,
	type Route,
	test,
} from "@playwright/test";
import type { Asked, World } from "./fake-api";
import {
	alert,
	answer,
	ENDED,
	expire,
	fakeSupabase,
	stored,
	submit,
	user,
} from "./helpers";

const FAKE = "http://127.0.0.1:3101/world";
const HOME = 1;
const MINE = 2;
const spaces: World["spaces"] = [
	{ id: HOME, name: "Casa da Praia", kind: "shared" },
	{ id: MINE, name: "Só minha", kind: "personal" },
];
// A Monday, 10:00 in Lisbon.
const DAY = "2027-01-04";
const NOW = `${DAY}T10:00:00Z`;

test.use({ viewport: { width: 375, height: 812 } });

let nextId = 100;
const task = (
	title: string,
	more: Partial<World["tasks"][number]> = {},
): World["tasks"][number] => ({
	id: nextId++,
	space_id: MINE,
	title,
	day: DAY,
	time: null,
	done: false,
	series_id: null,
	routine_id: null,
	tags: [],
	...more,
});
const routine = (
	id: number,
	name: string,
	more: Partial<World["routines"][number]> = {},
): World["routines"][number] => ({
	id,
	space_id: MINE,
	name,
	period: "day",
	target: null,
	unit: null,
	step: 1,
	...more,
});
const habit = (id: number, name: string, target: number, unit: string) =>
	routine(id, name, { target, unit });

/** Seeds a world, signs in to it at "/" and waits for the day. */
async function open(
	page: Page,
	request: APIRequestContext,
	seed: Partial<World> = {},
	now = NOW,
) {
	const name = randomUUID();
	const world: World = {
		day: DAY,
		spaces,
		tasks: [],
		ending: [],
		repetitions: {},
		routines: [],
		counts: {},
		...seed,
	};
	const save = (next: World) => request.post(`${FAKE}/${name}`, { data: next });
	await save(world);
	await page.clock.setFixedTime(now);
	let issued = 0;
	await fakeSupabase(
		page,
		() => `invented-day.${name}.${++issued}`,
		() => user,
		() => Date.parse(now),
	);
	await page.goto("/");
	await submit(page);
	await expect(heading(page)).toBeVisible();
	await expect(card(page, "Tarefas")).toBeVisible();
	const asked = async (): Promise<Asked[]> =>
		(await request.get(`${FAKE}/${name}`)).json();
	/** What was sent, without the token. */
	const sent = async () =>
		(await asked()).map(({ method, path, body }) => ({ method, path, body }));
	return { world, save, asked, sent };
}

const heading = (page: Page) =>
	page.getByRole("heading", { level: 1, name: "Hoje" });
const card = (page: Page, name: string) =>
	page.getByRole("region", { name, exact: true });
const rings = (page: Page) =>
	page.getByRole("list", { name: "O dia em resumo" }).getByRole("listitem");
const bars = (page: Page) =>
	page.getByRole("img", { name: /^Tarefas feitas por dia/ });
const button = (page: Page, name: string) =>
	page.getByRole("button", { name, exact: true });
/** A fold of the phone: "Ficou para trás", "Acaba em breve" or "n feitas". */
const fold = (page: Page, title: string) =>
	page.locator("summary").filter({ hasText: title });

/** Holds the requests that match until `release`, then lets `then` answer. */
async function hold(
	page: Page,
	url: string | RegExp,
	then: (route: Route) => Promise<unknown> = (route) => route.continue(),
) {
	let release = () => {};
	const held = new Promise<void>((resolve) => {
		release = resolve;
	});
	let count = 0;
	await page.route(url, async (route) => {
		count++;
		await held;
		await then(route);
	});
	return { release, count: () => count };
}

const comeBack = (page: Page) =>
	page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));

test("a tick and an untick show at once, are sent and survive a reload", async ({
	page,
	request,
}) => {
	const pots = task("Regar os vasos", { time: "18:00:00" });
	const step = task("Arrumar a mesa", { routine_id: 1, time: "21:30:00" });
	const { sent } = await open(page, request, {
		tasks: [
			pots,
			task("Comprar pilhas"),
			task("Pagar a água", { done: true }),
			step,
			task("Fechar as janelas", { routine_id: 1 }),
		],
		routines: [routine(1, "Noite")],
	});
	await expect(rings(page)).toHaveText([
		"1/333%Tarefas1 de 3faltam 2",
		"0/10%Rotinas0 de 1falta 1",
	]);
	await expect(bars(page)).toHaveAccessibleName(/hoje 1 de 3$/);
	await expect(fold(page, "1 feita")).toBeVisible();
	await expect(page.getByText("Pagar a água")).toBeHidden();

	await expect(card(page, "Rotinas")).toContainText("21:30");
	const saving = page.getByText("A guardar…");
	const slow = await hold(page, "**/api/tasks/*");
	await button(page, "Concluir: Regar os vasos").click();
	// A quick save says nothing: only after a second.
	await expect(saving).toBeHidden();
	// Nothing has been answered yet.
	await expect(rings(page).first()).toContainText("2/3");
	await expect(bars(page)).toHaveAccessibleName(/hoje 2 de 3$/);
	await expect(fold(page, "2 feitas")).toBeVisible();
	await button(page, "Concluir: Arrumar a mesa").click();
	await expect(card(page, "Rotinas")).toContainText("1 de 2 passos");
	await expect(saving).toBeVisible();
	slow.release();
	await expect(saving).toHaveCount(0);
	await expect.poll(sent).toEqual([
		{ method: "PATCH", path: `/tasks/${pots.id}`, body: { done: true } },
		{ method: "PATCH", path: `/tasks/${step.id}`, body: { done: true } },
	]);

	await page.reload();
	await expect(rings(page).first()).toContainText("2/3");
	await expect(card(page, "Rotinas")).toContainText("1 de 2 passos");
	await fold(page, "2 feitas").click();
	await button(page, "Reabrir: Regar os vasos").click();
	await expect(rings(page).first()).toContainText("1/3");
	await expect(bars(page)).toHaveAccessibleName(/hoje 1 de 3$/);
	await expect.poll(async () => (await sent()).length).toBe(3);
	expect((await sent())[2]).toEqual({
		method: "PATCH",
		path: `/tasks/${pots.id}`,
		body: { done: false },
	});
	await page.reload();
	await expect(button(page, "Concluir: Regar os vasos")).toBeVisible();
	await expect(rings(page).first()).toContainText("1/3");

	// On a desktop nothing folds the done ones away.
	await page.setViewportSize({ width: 1280, height: 812 });
	await expect(page.getByText("Pagar a água")).toBeVisible();
	await expect(fold(page, "feita")).toHaveCount(0);
});

test("a tick that fails goes back and says so, a step too", async ({
	page,
	request,
}) => {
	const bins = task("Pôr o lixo", { day: "2027-01-07", series_id: "invented" });
	const { sent } = await open(page, request, {
		tasks: [
			task("Regar os vasos"),
			task("Arrumar a mesa", { routine_id: 1 }),
			bins,
		],
		ending: [bins.id],
		repetitions: { [bins.id]: { weekdays: [3], until: "2027-01-07" } },
		routines: [routine(1, "Noite"), habit(2, "Água", 8, "copos")],
	});
	for (const [title, ring] of [
		["Regar os vasos", 0],
		["Arrumar a mesa", 1],
	] as const) {
		const broken = await hold(page, "**/api/tasks/*", (route) =>
			answer(route, 500, { detail: "Invented" }),
		);
		await button(page, `Concluir: ${title}`).click();
		await expect(rings(page).nth(ring)).toContainText("1/1");
		broken.release();
		await expect(alert(page)).toHaveText(
			"Não consegui guardar. Ficou como estava.",
		);
		await expect(rings(page).nth(ring)).toContainText("0/1");
		await expect(button(page, `Concluir: ${title}`)).toBeVisible();
		await page.unroute("**/api/tasks/*");
	}
	const broken = await hold(page, "**/api/routines/*/count", (route) =>
		answer(route, 500, { detail: "Invented" }),
	);
	await button(page, "Mais 1: Água").click();
	await expect(card(page, "Hábitos")).toContainText("1 de 8 copos");
	await expect(alert(page)).toHaveCount(0);
	broken.release();
	await expect(alert(page)).toHaveText(
		"Não consegui guardar. Ficou como estava.",
	);
	await expect(card(page, "Hábitos")).toContainText("0 de 8 copos");
	await page.unroute("**/api/routines/*/count");

	// A later success does not wipe the failure of an earlier tap.
	const first = await hold(page, "**/api/tasks/*", (route) =>
		answer(route, 500, { detail: "Invented" }),
	);
	await button(page, "Concluir: Regar os vasos").click();
	await fold(page, "Acaba em breve").click();
	await button(page, "Prolongar: Pôr o lixo").click();
	const reloaded = page.waitForResponse("**/api/today");
	first.release();
	await (await reloaded).finished();
	expect((await sent()).map((one) => one.method)).toEqual(["PUT"]);
	await expect(alert(page)).toHaveText(
		"Não consegui guardar. Ficou como estava.",
	);
	await expect(page.getByText(/^Prolongada/)).toHaveCount(0);
	// The next tap does.
	await button(page, "Mais 1: Água").click();
	await expect(alert(page)).toHaveCount(0);
});

test('"Para hoje" moves an old task, "Prolongar" adds 28 days across the year', async ({
	page,
	request,
}) => {
	const old = task("Levar o vidro", { day: "2026-12-18", time: "09:00:00" });
	const bins = task("Pôr o lixo", {
		day: "2026-12-24",
		series_id: "invented-a",
	});
	const floor = task("Lavar o chão", {
		day: "2026-12-24",
		series_id: "invented-b",
		routine_id: 1,
		space_id: HOME,
	});
	const { sent } = await open(
		page,
		request,
		{
			day: "2026-12-21",
			tasks: [old, bins, floor],
			ending: [bins.id, floor.id],
			repetitions: {
				[bins.id]: { weekdays: [3], until: "2026-12-24" },
				[floor.id]: { weekdays: [3, 5], until: "2026-12-24" },
			},
			routines: [routine(1, "Limpeza", { space_id: HOME })],
		},
		"2026-12-21T10:00:00Z",
	);
	// The routine has no step today: no card and no ring for it.
	await expect(card(page, "Rotinas")).toHaveCount(0);
	await expect(rings(page)).toHaveCount(0);
	await expect(fold(page, "Ficou para trás")).toHaveText("Ficou para trás1");
	await expect(button(page, "Para hoje: Levar o vidro")).toHaveCount(0);

	const gone = await hold(page, "**/api/tasks/*", (route) =>
		answer(route, 404, { detail: "Invented" }),
	);
	await fold(page, "Ficou para trás").click();
	await button(page, "Para hoje: Levar o vidro").click();
	await expect(card(page, "Tarefas")).toContainText("Levar o vidro");
	gone.release();
	await expect(alert(page)).toHaveText(
		"Já não existe, ou deixaste de ter acesso.",
	);
	await expect(card(page, "Tarefas")).not.toContainText("Levar o vidro");
	await expect(fold(page, "Ficou para trás")).toHaveText("Ficou para trás1");
	await page.unroute("**/api/tasks/*");

	// The group left and came back, closed.
	await fold(page, "Ficou para trás").click();
	await expect(page.getByText("era sexta, 18 dez")).toBeVisible();
	await button(page, "Para hoje: Levar o vidro").click();
	await expect(button(page, "Para hoje: Levar o vidro")).toHaveCount(0);
	await expect(card(page, "Tarefas")).toContainText("Levar o vidro");

	await fold(page, "Acaba em breve").click();
	const ending = card(page, "Por resolver").getByRole("listitem");
	await expect(ending).toHaveText([
		"Pôr o lixoàs quintas, a última é a 24 dezProlongar",
		"Lavar o chãoLimpeza, às quintas e aos sábados, a última é a 24 dezCasa da PraiaProlongar",
	]);
	await button(page, "Prolongar: Pôr o lixo").click();
	await expect(
		page.getByText("Prolongada por 4 semanas: Pôr o lixo"),
	).toBeVisible();
	await expect(ending).toHaveCount(1);
	await button(page, "Prolongar: Lavar o chão").click();
	await expect(card(page, "Por resolver")).toHaveCount(0);

	await expect.poll(sent).toEqual([
		{
			method: "PATCH",
			path: `/tasks/${old.id}`,
			body: { day: "2026-12-21" },
		},
		{
			method: "PUT",
			path: `/tasks/${bins.id}/repetition`,
			body: { weekdays: [3], until: "2027-01-21" },
		},
		{
			method: "PUT",
			path: `/tasks/${floor.id}/repetition`,
			body: { weekdays: [3, 5], until: "2027-01-21" },
		},
	]);
	await page.reload();
	await expect(card(page, "Tarefas")).toContainText("Levar o vidro");
	await expect(card(page, "Por resolver")).toHaveCount(0);
});

test('"Prolongar" leaves alone a repetition already extended elsewhere', async ({
	page,
	request,
}) => {
	const bins = task("Pôr o lixo", { day: "2027-01-07", series_id: "invented" });
	const { sent } = await open(page, request, {
		tasks: [bins],
		ending: [bins.id],
		// The series now runs past the copy on screen.
		repetitions: { [bins.id]: { weekdays: [3], until: "2027-02-04" } },
	});
	await fold(page, "Acaba em breve").click();
	await button(page, "Prolongar: Pôr o lixo").click();
	await expect(
		page.getByText("A repetição já tinha mudado, ficou como está: Pôr o lixo"),
	).toBeVisible();
	expect(await sent()).toEqual([]);
});

test('habits: one more, two quick taps make two, "−" is off at zero', async ({
	page,
	request,
}) => {
	const { world, save, sent } = await open(page, request, {
		routines: [
			habit(1, "Água", 8, "copos"),
			routine(2, "Leitura", { target: 20, unit: "páginas", step: 10 }),
		],
	});
	const habits = card(page, "Hábitos");
	await expect(button(page, "Menos 1: Água")).toBeDisabled();
	await button(page, "Mais 1: Água").click();
	await expect(habits).toContainText("1 de 8 copos");
	await expect(button(page, "Menos 1: Água")).toBeEnabled();

	const slow = await hold(page, "**/api/routines/*/count");
	await button(page, "Mais 1: Água").click();
	await button(page, "Mais 1: Água").click();
	await expect(habits).toContainText("3 de 8 copos");
	slow.release();
	await expect.poll(async () => (await sent()).length).toBe(3);
	const more = {
		method: "POST",
		path: "/routines/1/count",
		body: { day: DAY, delta: 1 },
	};
	expect(await sent()).toEqual([more, more, more]);
	await page.reload();
	await expect(habits).toContainText("3 de 8 copos");

	await button(page, "Mais 10: Leitura").click();
	await button(page, "Mais 10: Leitura").click();
	await expect(habits).toContainText("20 de 20 páginas, cumprido");
	await expect(rings(page)).toHaveText(["1/250%Hábitos1 de 2falta 1"]);
	await button(page, "Menos 10: Leitura").click();
	await button(page, "Menos 10: Leitura").press("Enter");
	await expect(button(page, "Menos 10: Leitura")).toBeDisabled();
	await expect(button(page, "Mais 10: Leitura")).toBeFocused();
	await expect.poll(async () => (await sent()).length).toBe(7);
	expect((await sent())[6].body).toEqual({ day: DAY, delta: -10 });
	await page.reload();
	await expect(habits).toContainText("0 de 20 páginas");
	await expect(button(page, "Menos 10: Leitura")).toBeDisabled();

	// Less than a step left: only what there is leaves.
	await save({ ...world, counts: { [`2:${DAY}`]: 5 } });
	await page.reload();
	await button(page, "Menos 10: Leitura").click();
	await expect.poll(sent).toEqual([
		{
			method: "POST",
			path: "/routines/2/count",
			body: { day: DAY, delta: -5 },
		},
	]);
	await expect(habits).toContainText("0 de 20 páginas");
});

test('a new account has "Nada para hoje." and nothing else', async ({
	page,
	request,
}) => {
	const problems: string[] = [];
	page.on("console", (message) => {
		if (message.type() === "error") problems.push(message.text());
	});
	page.on("pageerror", (error) => problems.push(error.message));
	await open(page, request);
	await page.waitForLoadState("networkidle");
	await expect(card(page, "Tarefas")).toContainText("Nada para hoje.");
	await expect(page.getByRole("main").getByRole("heading")).toHaveText([
		"Hoje",
		"Tarefas",
	]);
	await expect(page.getByRole("main")).toContainText("segunda, 4 de janeiro");
	await expect(rings(page)).toHaveCount(0);
	await expect(card(page, "Por resolver")).toHaveCount(0);
	await expect(alert(page)).toHaveCount(0);
	const tabs = page
		.getByRole("navigation", { name: "Principal" })
		.getByRole("link");
	await expect(tabs).toHaveText(["Hoje", "Plano", "Perfil"]);
	await expect(tabs.first()).toHaveAttribute("aria-current", "page");
	await expect(page).toHaveURL("/");
	expect(problems).toEqual([]);
});

test('a day that cannot load says so, and "Tentar outra vez" loads it', async ({
	page,
	request,
}) => {
	await open(page, request, { tasks: [task("Comprar pilhas")] });
	await page.route("**/api/today", (route) =>
		answer(route, 502, { detail: "Invented" }),
	);
	await page.reload();
	await expect(alert(page)).toHaveText("Não consegui carregar o dia.");
	await expect(card(page, "Tarefas")).toHaveCount(0);
	await page.unroute("**/api/today");
	await button(page, "Tentar outra vez").click();
	await expect(card(page, "Tarefas")).toContainText("Comprar pilhas");
	await expect(alert(page)).toHaveCount(0);
});

test("the last 7 days never hold back the day, and may fail on their own", async ({
	page,
	request,
}) => {
	await open(page, request, {
		tasks: [task("Comprar pilhas")],
		routines: [habit(1, "Água", 8, "copos")],
	});
	const history = /\/api\/(tasks|routines)\?/;
	const slow = await hold(page, history, (route) =>
		answer(route, 502, { detail: "Invented" }),
	);
	await page.reload();
	await expect(button(page, "Concluir: Comprar pilhas")).toBeVisible();
	await expect(button(page, "Mais 1: Água")).toBeVisible();
	await expect(card(page, "Últimos 7 dias")).toHaveCount(0);
	slow.release();

	const failed = "Não consegui carregar os últimos 7 dias.";
	await expect(card(page, "Últimos 7 dias")).toContainText(failed);
	await expect(card(page, "Hábitos")).toContainText(failed);
	await expect(alert(page)).toHaveCount(0);
	await button(page, "Mais 1: Água").click();
	await expect(card(page, "Hábitos")).toContainText("1 de 8 copos");
	await button(page, "Concluir: Comprar pilhas").click();
	await expect(rings(page).first()).toContainText("1/1");
});

test("a late answer of /today does not undo a tap", async ({
	page,
	request,
}) => {
	await open(page, request, { tasks: [task("Comprar pilhas")] });
	await expect(bars(page)).toBeVisible();
	// The first answer is read before the tap and delivered after it.
	let release = () => {};
	const held = new Promise<void>((resolve) => {
		release = resolve;
	});
	let taken = 0;
	let delivered = false;
	await page.route("**/api/today", async (route) => {
		if (taken++ > 0) return route.continue();
		const old = await route.fetch();
		await held;
		await route.fulfill({ response: old });
		delivered = true;
	});
	await comeBack(page);
	await expect.poll(() => taken).toBe(1);
	const after = page.waitForResponse("**/api/today");
	await button(page, "Concluir: Comprar pilhas").click();
	// The tap is saved and the day asked again before the old answer lands.
	await (await after).finished();
	release();
	await expect.poll(() => delivered).toBe(true);
	// Nothing on screen should change, so there is nothing to wait for.
	await page.waitForTimeout(500);
	await expect(rings(page).first()).toContainText("1/1");
	await expect(fold(page, "1 feita")).toBeVisible();
});

test("a day that already has a tap on its way does not count it twice", async ({
	page,
	request,
}) => {
	const { asked } = await open(page, request, {
		routines: [habit(1, "Água", 8, "copos")],
	});
	const habits = card(page, "Hábitos");
	const day = await hold(page, "**/api/today");
	await comeBack(page);
	await expect.poll(day.count).toBe(1);
	// The API saves the tap at once; only its answer is held.
	let release = () => {};
	const held = new Promise<void>((resolve) => {
		release = resolve;
	});
	await page.route("**/api/routines/*/count", async (route) => {
		const saved = await route.fetch();
		await held;
		await route.fulfill({ response: saved });
	});
	await button(page, "Mais 1: Água").click();
	await expect.poll(async () => (await asked()).length).toBe(1);
	const fresh = page.waitForResponse("**/api/today");
	day.release();
	await (await fresh).finished();
	// Nothing on screen should change, so there is nothing to wait for.
	await page.waitForTimeout(500);
	await expect(habits).toContainText("1 de 8 copos");
	release();
	await expect(habits).toContainText("1 de 8 copos");
});

test("coming back to the page brings new data without wiping the screen", async ({
	page,
	request,
}) => {
	const first = task("Comprar pilhas");
	const { world, save } = await open(page, request, { tasks: [first] });
	await save({ ...world, tasks: [first, task("Regar os vasos")] });
	const slow = await hold(page, "**/api/today");
	await comeBack(page);
	await expect.poll(slow.count).toBe(1);
	await expect(card(page, "Tarefas")).toContainText("Comprar pilhas");
	await expect(page.getByText("A carregar…")).toHaveCount(0);
	slow.release();
	await expect(card(page, "Tarefas")).toContainText("Regar os vasos");
});

test("past midnight it asks each minute until the API turns the day too", async ({
	page,
	request,
}) => {
	const next = "2027-01-05";
	const first = task("Comprar pilhas", { day: next });
	const { world, save } = await open(
		page,
		request,
		{ tasks: [first] },
		`${DAY}T23:59:50Z`,
	);
	let asks = 0;
	page.on("request", (one) => {
		if (one.url().endsWith("/api/today")) asks++;
	});
	// Midnight here, and the API still says Monday.
	await page.clock.setFixedTime(`${next}T00:00:05Z`);
	await expect.poll(() => asks, { timeout: 10_000 }).toBeGreaterThan(0);
	await page.waitForLoadState("networkidle");
	await expect(page.getByRole("main")).toContainText("segunda, 4 de janeiro");

	await save({ ...world, day: next });
	await page.clock.setFixedTime(`${next}T00:01:05Z`);
	await expect(page.getByRole("main")).toContainText("terça, 5 de janeiro", {
		timeout: 10_000,
	});
	await page.waitForLoadState("networkidle");
	const before = asks;
	await page.clock.setFixedTime(`${next}T00:02:05Z`);
	// The line shows the clock has ticked.
	await expect(card(page, "Tarefas")).toContainText("agora, 0:02", {
		timeout: 10_000,
	});
	await page.waitForTimeout(500);
	expect(asks).toBe(before);
});

test("past midnight it asks once when the API has turned the day too", async ({
	page,
	request,
}) => {
	const next = "2027-01-05";
	const { world, save } = await open(page, request, {}, `${DAY}T23:59:50Z`);
	await page.waitForLoadState("networkidle");
	await save({ ...world, day: next });
	let asks = 0;
	page.on("request", (one) => {
		if (one.url().endsWith("/api/today")) asks++;
	});
	await page.clock.setFixedTime(`${next}T00:00:05Z`);
	await expect(page.getByRole("main")).toContainText("terça, 5 de janeiro", {
		timeout: 10_000,
	});
	// A second request would be on its way by now.
	await page.waitForTimeout(500);
	expect(asks).toBe(1);
});

test("taps go through the messages that lie over the page", async ({
	page,
	request,
}) => {
	const { sent } = await open(page, request, {
		// Enough above and below to put "+" anywhere on the screen.
		tasks: Array.from({ length: 10 }, (_, index) => task(`Recado ${index}`)),
		routines: [
			habit(1, "Água", 8, "copos"),
			habit(2, "Leitura", 20, "páginas"),
			habit(3, "Passeio", 2, "voltas"),
		],
	});
	await expect(bars(page)).toBeVisible();
	const slow = await hold(page, "**/api/routines/*/count");

	// "+" just above the field for a new task, where the messages show.
	const field = await page
		.locator("form")
		.filter({ has: page.getByLabel("Nova tarefa para hoje") })
		.boundingBox();
	const plus = button(page, "Mais 1: Água");
	const start = await plus.boundingBox();
	if (!field || !start) throw new Error("not on screen");
	await page.evaluate(
		(by) => window.scrollBy(0, by),
		start.y + start.height / 2 - (field.y - 30),
	);
	const box = await plus.boundingBox();
	if (!box) throw new Error("not on screen");
	const x = box.x + box.width / 2;
	const y = box.y + box.height / 2;
	expect(Math.abs(y - (field.y - 30))).toBeLessThan(2);

	const saving = page.getByText("A guardar…");
	const habits = card(page, "Hábitos");
	// The mouse, not the button: whatever is on top gets the click.
	await page.mouse.click(x, y);
	await page.mouse.click(x, y);
	await expect(habits).toContainText("2 de 8 copos");
	await expect(saving).toBeVisible();
	// The line does lie over the point about to be clicked.
	const line = await saving.locator("..").boundingBox();
	if (!line) throw new Error("not on screen");
	expect(y).toBeGreaterThan(line.y);
	expect(y).toBeLessThan(line.y + line.height);
	await page.mouse.click(x, y);
	await expect(habits).toContainText("3 de 8 copos");

	slow.release();
	await expect.poll(async () => (await sent()).length).toBe(3);
	await page.reload();
	await expect(habits).toContainText("3 de 8 copos");
});

test.describe("with the browser in another time zone", () => {
	// 23:10 there when it is 15:10 in Lisbon, in summer time.
	test.use({ timezoneId: "Asia/Tokyo" });

	test('"agora" and "a seguir" follow Lisbon, and late ones stay above', async ({
		page,
		request,
	}) => {
		const day = "2027-07-05";
		const at = (title: string, time: string | null, done = false) =>
			task(title, { day, time, done });
		await open(
			page,
			request,
			{
				day,
				tasks: [
					at("Sem hora", null),
					at("Jantar", "18:30:00"),
					at("Correio", "16:00:00"),
					at("Vidrão", "09:00:00"),
					at("Pão", "14:30:00", true),
					at("Banco", "15:00:00"),
				],
			},
			`${day}T14:10:00Z`,
		);
		const rows = card(page, "Tarefas").locator("ol > li");
		await expect(rows).toHaveText([
			/^1 feita/,
			/^Vidrão.*9:00$/,
			/^Banco.*15:00$/,
			"agora, 15:10",
			/^16:00Correioa seguir, daqui a 50 min$/,
			/^Jantar.*18:30$/,
			/^Sem hora/,
		]);
		// The page follows the clock on its own.
		await page.clock.setFixedTime(`${day}T15:01:00Z`);
		await expect(rows).toHaveText(
			[
				/^1 feita/,
				/^Vidrão/,
				/^Banco/,
				/^Correio/,
				"agora, 16:01",
				/^18:30Jantara seguir, daqui a 2 h 29 min$/,
				/^Sem hora/,
			],
			{ timeout: 10_000 },
		);
	});
});

test("seven days across a Monday: habits join two weeks, bars count tasks without a routine", async ({
	page,
	request,
}) => {
	// Wednesday: the window runs from Thursday 31 December.
	const day = "2027-01-06";
	const done = (on: string, space: number, routineId: number | null = null) =>
		task(`Feita ${on}`, {
			day: on,
			done: true,
			space_id: space,
			routine_id: routineId,
		});
	// A space the person has since left: its history answers 404.
	await page.route(/\/api\/(tasks|routines)\?space_id=3&/, (route) =>
		answer(route, 404, { detail: "Invented" }),
	);
	await open(
		page,
		request,
		{
			day,
			spaces: [...spaces, { id: 3, name: "Antiga", kind: "shared" }],
			tasks: [
				done("2026-12-30", MINE),
				done("2026-12-31", MINE),
				done("2026-12-31", HOME),
				done("2027-01-02", HOME),
				done("2027-01-02", HOME, 2),
				done("2027-01-05", MINE),
				task("Por fazer antiga", { day: "2027-01-03" }),
				done(day, HOME),
				task("Por fazer hoje", { day }),
			],
			routines: [
				habit(1, "Água", 2, "copos"),
				routine(2, "Noite", { space_id: HOME }),
			],
			counts: {
				"1:2026-12-30": 2,
				"1:2026-12-31": 2,
				"1:2027-01-02": 3,
				"1:2027-01-05": 2,
				"1:2027-01-06": 1,
			},
		},
		`${day}T10:00:00Z`,
	);
	await expect(bars(page)).toHaveAccessibleName(
		"Tarefas feitas por dia: quinta 2, sexta 0, sábado 1, domingo 0, segunda 0, terça 1, hoje 1 de 2",
	);
	await expect(card(page, "Últimos 7 dias")).toContainText("5 tarefas feitas");
	const week = page.getByRole("img", {
		name: "Água: meta cumprida em 3 dos últimos 7 dias",
	});
	await expect(week).toHaveText("qssdstq");
	// How full each day is, Thursday to today.
	expect(
		await week
			.locator("i")
			.evaluateAll((all) =>
				all.map((one) => one.style.getPropertyValue("--v")),
			),
	).toEqual(["1", "0", "1", "0", "0", "1", "0.5"]);
});

const long = (start: string) => `${start} ${"abobrinha".repeat(14)}`;

for (const width of [375, 900, 1280]) {
	test(`long titles at ${width}px: no sideways scroll, nothing under the tabs`, async ({
		page,
		request,
	}) => {
		await page.setViewportSize({ width, height: 812 });
		const tags = [{ id: 1, name: long("etiqueta"), description: null }];
		const ends = task(long("Acaba"), {
			day: "2027-01-07",
			series_id: "invented-a",
			routine_id: 1,
			space_id: HOME,
		});
		await open(page, request, {
			spaces: [{ id: HOME, name: long("Casa"), kind: "shared" }],
			tasks: [
				task(long("Seguinte"), { time: "18:00:00", space_id: HOME, tags }),
				task(long("Feita"), { done: true, space_id: HOME, tags }),
				task(long("Atrasada"), { time: "08:00:00", space_id: HOME }),
				task(long("Antiga"), { day: "2027-01-01", space_id: HOME, tags }),
				task(long("Passo"), { routine_id: 1, space_id: HOME }),
				ends,
			],
			ending: [ends.id],
			repetitions: {
				[ends.id]: { weekdays: [0, 1, 2, 3, 4, 5], until: "2027-01-07" },
			},
			routines: [
				routine(1, long("Rotina"), { space_id: HOME }),
				routine(2, long("Hábito"), {
					target: 100000,
					unit: long("unidade"),
					step: 25000,
					space_id: HOME,
				}),
			],
		});
		if (width < 900) {
			for (const title of ["1 feita", "Ficou para trás", "Acaba em breve"]) {
				await fold(page, title).click();
			}
		}
		await expect(bars(page)).toBeVisible();
		await expect(page.getByText("todos os dias")).toHaveCount(0);
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth),
		).toBeLessThanOrEqual(width);
		// Inside cards that clip, an overflow would not widen the page.
		for (const control of await page
			.getByRole("main")
			.locator("button")
			.all()) {
			if (!(await control.isVisible())) continue;
			const box = await control.boundingBox();
			if (!box) continue;
			expect(box.x + box.width).toBeLessThanOrEqual(width);
		}
		if (width < 900) {
			await page.evaluate(() =>
				window.scrollTo(0, document.documentElement.scrollHeight),
			);
			const last = await bars(page).boundingBox();
			const tabs = await page
				.getByRole("navigation", { name: "Principal" })
				.boundingBox();
			if (!last || !tabs) throw new Error("not on screen");
			expect(last.y + last.height).toBeLessThanOrEqual(tabs.y);
		}
	});
}

test("a tap sends the token as refreshed while the page was open", async ({
	page,
	request,
}) => {
	const { asked } = await open(page, request, {
		tasks: [task("Comprar pilhas")],
		routines: [habit(1, "Água", 8, "copos")],
	});
	await button(page, "Mais 1: Água").click();
	await expect.poll(async () => (await asked()).length).toBe(1);
	await expire(page, () => Date.parse(NOW));
	await button(page, "Concluir: Comprar pilhas").click();
	await expect.poll(async () => (await asked()).length).toBe(2);
	const [before, after] = (await asked()).map((one) => one.token);
	expect(before).toMatch(/\.1$/);
	expect(after).toMatch(/\.2$/);
});

test("a 401 on a tap ends the session", async ({ page, request }) => {
	await open(page, request, { tasks: [task("Comprar pilhas")] });
	await page.route("**/api/tasks/*", (route) =>
		answer(route, 401, { detail: "Invented" }),
	);
	await button(page, "Concluir: Comprar pilhas").click();
	await expect(alert(page)).toHaveText(ENDED);
	await expect.poll(() => stored(page)).toBeNull();
});

test('by keyboard, the focus stays on a useful control after "Para hoje"', async ({
	page,
	request,
}) => {
	await open(page, request, {
		tasks: [
			task("Levar o vidro", { day: "2027-01-01" }),
			task("Marcar a revisão", { day: "2027-01-02" }),
		],
	});
	await fold(page, "Ficou para trás").press("Enter");
	await button(page, "Para hoje: Levar o vidro").press("Enter");
	await expect(button(page, "Para hoje: Marcar a revisão")).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(
		page.getByRole("heading", { level: 2, name: "Tarefas" }),
	).toBeFocused();
	// A ticked task moves into the fold: the focus goes to the fold.
	await button(page, "Concluir: Levar o vidro").press("Enter");
	await expect(fold(page, "1 feita")).toBeFocused();
});

test("a tap on its way survives a visit to Perfil", async ({
	page,
	request,
}) => {
	const { asked } = await open(page, request, {
		tasks: [task("Comprar pilhas")],
	});
	const slow = await hold(page, "**/api/tasks/*");
	await button(page, "Concluir: Comprar pilhas").click();
	let days = 0;
	page.on("request", (one) => {
		if (one.url().endsWith("/api/today")) days++;
	});
	await page.getByRole("link", { name: "Perfil" }).click();
	await page.getByRole("link", { name: "Hoje" }).click();
	await expect(page.getByText("A carregar…")).toBeVisible();
	// Nothing should be asked, so there is nothing to wait for.
	await page.waitForTimeout(500);
	expect(days).toBe(0);
	slow.release();
	await expect(rings(page).first()).toContainText("1/1");
	expect((await asked()).length).toBe(1);
});
