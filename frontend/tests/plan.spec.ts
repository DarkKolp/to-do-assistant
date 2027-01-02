import { expect, type Page, type Route, test } from "@playwright/test";
import { alert, answer, DAY, HOME, MINE, openWorld, task } from "./helpers";

test.use({ viewport: { width: 375, height: 812 } });

const button = (page: Page, name: string) =>
	page.getByRole("button", { name, exact: true });
const piles = (page: Page) => page.getByRole("region", { name: "A semana" });
const pile = (page: Page, name: string) =>
	piles(page).getByRole("button", { name });
const chosen = (page: Page, name: string) =>
	page.getByRole("region", { name, exact: true });
const monday = (page: Page) => chosen(page, "segunda, 4 de janeiro");
const goTo = (page: Page, day: string) =>
	page.getByLabel("Ir para uma data").fill(day);
const field = (page: Page, name = "hoje") =>
	page.getByRole("textbox", { name: `Nova tarefa para ${name}` });
const edit = (page: Page) => page.getByRole("dialog", { name: /^Tarefa/ });
const newSheet = (page: Page) =>
	page.getByRole("dialog", { name: "Nova tarefa" });
const inEdit = (page: Page, name: string) =>
	edit(page).getByRole("button", { name, exact: true });
const title = (page: Page) => edit(page).getByLabel("Título");

async function openTask(page: Page, name: string) {
	await button(page, name).click();
	await expect(edit(page)).toBeVisible();
}
/** Waits for the repetition of a repeated task to be there. */
async function openSeries(page: Page, name: string) {
	await openTask(page, name);
	await expect(inEdit(page, "Quarta")).toBeVisible();
}
async function save(page: Page) {
	await inEdit(page, "Guardar").click();
	await expect(edit(page)).toHaveCount(0);
}

// Mondays and Wednesdays, up to the 13th.
const series = () =>
	["2027-01-04", "2027-01-06", "2027-01-11", "2027-01-13"].map((day, at) =>
		task(10 + at, "Regar a horta", { day, series_id: "invented-a" }),
	);
const repetition = "/tasks/10/repetition";

test('"Tags" keeps one tag on the page, and a new task is never behind it', async ({
	page,
	request,
}) => {
	const sea = { id: 500, name: "mar", description: null };
	await openWorld(page, request, {
		tasks: [
			task(1, "Lavar o barco", { tags: [sea] }),
			task(2, "Comprar pilhas"),
			task(3, "Pintar a cerca", { space_id: HOME, day: "2027-01-05" }),
		],
	});
	await button(page, "Tags").click();
	await button(page, "mar").click();
	await expect(monday(page)).toContainText("Lavar o barco");
	await expect(monday(page)).not.toContainText("Comprar pilhas");
	await expect(pile(page, "terça, 5 de janeiro, 0 tarefas")).toBeVisible();
	await button(page, "Filtro: mar").click();
	await button(page, "Casa da Praia").click();
	await expect(pile(page, "terça, 5 de janeiro, 0 de 1")).toBeVisible();
	await expect(monday(page)).toContainText("Nada neste dia com este filtro.");
	await field(page).fill("Buscar lenha");
	await field(page).press("Enter");
	await expect(monday(page)).toContainText("Buscar lenha");
	await expect(button(page, "Tags")).toBeVisible();
});

test("the arrows and the date field cross months and the year", async ({
	page,
	request,
}) => {
	await openWorld(page, request, {
		tasks: [task(1, "Arrumar o sótão", { day: "2026-12-28" })],
	});
	await button(page, "Semana anterior").click();
	await expect(chosen(page, "segunda, 28 de dezembro")).toContainText(
		"Arrumar o sótão",
	);
	await button(page, "Mês").click();
	await button(page, "Mês seguinte").click();
	await expect(chosen(page, "quinta, 28 de janeiro")).toBeVisible();
	await button(page, "Mês anterior").click();
	await expect(
		button(page, "segunda, 28 de dezembro, 0 de 1 feitas, 1 ficou para trás"),
	).toBeVisible();
	await button(page, "Semana").click();
	await goTo(page, "2027-03-17");
	await expect(chosen(page, "quarta, 17 de março")).toBeVisible();
	await expect(pile(page, "segunda, 15 de março, livre")).toBeVisible();
	await page
		.getByRole("main")
		.getByRole("button", { name: "Hoje", exact: true })
		.click();
	await expect(monday(page)).toBeVisible();
});

test("the late answer of a week already left is dropped", async ({
	page,
	request,
}) => {
	await openWorld(page, request, {
		tasks: [
			task(1, "Da semana que passou por cima", { day: "2027-01-11" }),
			task(2, "Da terceira semana", { day: "2027-01-18" }),
		],
	});
	await expect(pile(page, "segunda, 4 de janeiro, livre")).toBeVisible();
	let release = () => {};
	const held = new Promise<void>((resolve) => {
		release = resolve;
	});
	await page.route(/\/api\/tasks\?.*start=2027-01-11/, async (route) => {
		await held;
		await route.continue();
	});
	await button(page, "Semana seguinte").click();
	await expect(pile(page, "segunda, 11 de janeiro")).toBeVisible();
	await button(page, "Semana seguinte").click();
	const third = chosen(page, "segunda, 18 de janeiro");
	await expect(third).toContainText("Da terceira semana");
	const late = page.waitForResponse(/start=2027-01-11/);
	release();
	await (await late).finished();
	await expect(third).toContainText("Da terceira semana");
	await expect(page.getByText("Da semana que passou por cima")).toHaveCount(0);
});

test('a tick in the plan is there on "Hoje"', async ({ page, request }) => {
	await openWorld(page, request, { tasks: [task(1, "Comprar pilhas")] });
	await button(page, "Concluir: Comprar pilhas").click();
	await expect(pile(page, "segunda, 4 de janeiro, 1 de 1")).toBeVisible();
	await page.getByRole("link", { name: "Hoje" }).click();
	await expect(
		page.getByRole("list", { name: "O dia em resumo" }),
	).toContainText("1/1");
});

test("Enter and the sheet create for the chosen day", async ({
	page,
	request,
}) => {
	const sent = await openWorld(page, request);
	await pile(page, "quarta, 6 de janeiro").click();
	await field(page, "quarta").fill("Ligar à Rita");
	await field(page, "quarta").press("Enter");
	const wednesday = chosen(page, "quarta, 6 de janeiro");
	await expect(wednesday).toContainText("Ligar à Rita");
	await field(page, "quarta").fill("Pôr o lixo");
	await button(page, "Opções").click();
	await newSheet(page).getByRole("button", { name: "Criar tarefa" }).click();
	await expect(wednesday).toContainText("Pôr o lixo");
	await expect
		.poll(async () =>
			(await sent()).map((one) => (one.body as { day: string }).day),
		)
		.toEqual(["2027-01-06", "2027-01-06"]);
});

test("a title that failed for one day is not created for another unseen", async ({
	page,
	request,
}) => {
	const sent = await openWorld(page, request);
	await page.route("**/api/tasks", (route) =>
		answer(route, 500, { detail: "Invented" }),
	);
	await field(page).fill("Levar o vidro");
	await field(page).press("Enter");
	await expect(alert(page).first()).toBeVisible();
	await page.unroute("**/api/tasks");
	await pile(page, "quarta, 6 de janeiro").click();
	await field(page, "quarta").press("Enter");
	await expect(newSheet(page)).toContainText(
		"Era para segunda, 4 de janeiro: confirma o dia.",
	);
	await expect(newSheet(page).getByLabel("Dia", { exact: true })).toHaveValue(
		DAY,
	);
	expect(await sent()).toEqual([]);
});

test("a space that answers 404 leaves the others on the page", async ({
	page,
	request,
}) => {
	await openWorld(page, request, {
		gone: [HOME],
		tasks: [task(1, "Comprar pilhas"), task(2, "Da casa", { space_id: HOME })],
	});
	await expect(monday(page)).toContainText("Comprar pilhas");
	await expect(monday(page)).not.toContainText("Da casa");
	await expect(alert(page)).toHaveCount(0);
});

test('a week that cannot load says so, and "Tentar outra vez" loads it', async ({
	page,
	request,
}) => {
	await openWorld(page, request, { tasks: [task(1, "Comprar pilhas")] });
	await page.route("**/api/tasks?**", (route) =>
		answer(route, 502, { detail: "Invented" }),
	);
	await button(page, "Semana seguinte").click();
	await expect(alert(page)).toHaveText("Não consegui carregar estes dias.");
	await page.unroute("**/api/tasks?**");
	await button(page, "Tentar outra vez").click();
	await expect(pile(page, "segunda, 11 de janeiro, livre")).toBeVisible();
	await expect(alert(page)).toHaveCount(0);
});

test("at midnight the plan moves to the new day and its week", async ({
	page,
	request,
}) => {
	await openWorld(
		page,
		request,
		{ tasks: [task(1, "Da semana nova", { day: "2027-01-11" })] },
		"/plano",
		"2027-01-10T23:59:00Z",
	);
	await expect(chosen(page, "domingo, 10 de janeiro")).toBeVisible();
	await page.clock.setFixedTime("2027-01-11T00:01:00Z");
	await expect(chosen(page, "segunda, 11 de janeiro")).toContainText(
		"Da semana nova",
		{ timeout: 10_000 },
	);
});

test('"só esta" changes the open task alone', async ({ page, request }) => {
	const sent = await openWorld(page, request, { tasks: series() });
	await openSeries(page, "Regar a horta");
	await title(page).fill("Regar os vasos");
	await inEdit(page, "Só esta").click();
	await save(page);
	await expect(monday(page)).toContainText("Regar os vasos");
	await pile(page, "quarta, 6 de janeiro").click();
	await expect(chosen(page, "quarta, 6 de janeiro")).toContainText(
		"Regar a horta",
	);
	expect(await sent()).toEqual([
		{
			method: "PATCH",
			path: "/tasks/10?scope=one",
			body: { title: "Regar os vasos" },
		},
	]);
});

test('"esta e as seguintes" changes the later ones too', async ({
	page,
	request,
}) => {
	const sent = await openWorld(page, request, { tasks: series() });
	await openSeries(page, "Regar a horta");
	await title(page).fill("Regar os vasos");
	await edit(page).getByLabel("Hora, se tiver").fill("08:30");
	await save(page);
	await button(page, "Semana seguinte").click();
	await expect(chosen(page, "segunda, 11 de janeiro")).toContainText("8:30");
	expect(await sent()).toEqual([
		{
			method: "PATCH",
			path: "/tasks/10?scope=following",
			body: { title: "Regar os vasos", time: "08:30" },
		},
	]);
});

test("after the weekdays change, the same task is ticked by its new id", async ({
	page,
	request,
}) => {
	const sent = await openWorld(page, request, { tasks: series() });
	await openSeries(page, "Regar a horta");
	await inEdit(page, "Sexta").click();
	await save(page);
	await expect(pile(page, "sexta, 8 de janeiro, 0 de 1")).toBeVisible();
	await button(page, "Concluir: Regar a horta").click();
	await expect(pile(page, "segunda, 4 de janeiro, 1 de 1")).toBeVisible();
	await expect(alert(page)).toHaveCount(0);
	const [put, tick] = await sent();
	expect(put).toEqual({
		method: "PUT",
		path: repetition,
		body: { weekdays: [0, 2, 4], until: "2027-01-13" },
	});
	expect(tick.path).not.toBe("/tasks/10");
	expect(tick.body).toEqual({ done: true });
});

test('"Prolongar 4 semanas" adds 28 days to the last one', async ({
	page,
	request,
}) => {
	const sent = await openWorld(page, request, { tasks: series() });
	await openSeries(page, "Regar a horta");
	await inEdit(page, "Prolongar 4 semanas").click();
	await save(page);
	await goTo(page, "2027-02-10");
	await expect(pile(page, "quarta, 10 de fevereiro, 0 de 1")).toBeVisible();
	expect(await sent()).toEqual([
		{
			method: "PUT",
			path: repetition,
			body: { weekdays: [0, 2], until: "2027-02-10" },
		},
	]);
});

test('new weekdays with "só esta": the new copy gets the change alone', async ({
	page,
	request,
}) => {
	const sent = await openWorld(page, request, { tasks: series() });
	await openSeries(page, "Regar a horta");
	await inEdit(page, "Sexta").click();
	await title(page).fill("Regar os vasos");
	await inEdit(page, "Só esta").click();
	await save(page);
	await expect(monday(page)).toContainText("Regar os vasos");
	await expect(alert(page)).toHaveCount(0);
	const [put, patch] = await sent();
	expect(put.method).toBe("PUT");
	expect(patch).toEqual({
		method: "PATCH",
		path: expect.stringMatching(/^\/tasks\/10\d\d\?scope=one$/),
		body: { title: "Regar os vasos" },
	});
});

test("a save that fails half way says what is saved, and a retry sends the rest", async ({
	page,
	request,
}) => {
	const sent = await openWorld(page, request, { tasks: series() });
	await openSeries(page, "Regar a horta");
	await inEdit(page, "Sexta").click();
	await title(page).fill("Regar os vasos");
	await inEdit(page, "Só esta").click();
	await page.route(/\/api\/tasks\/\d+\?scope=one/, (route) =>
		answer(route, 500, { detail: "Invented" }),
	);
	await inEdit(page, "Guardar").click();
	await expect(edit(page).getByRole("alert")).toHaveText(
		"Guardei a repetição, mas não o que mudaste só nesta. Tenta outra vez.",
	);
	await page.unroute(/\/api\/tasks\/\d+\?scope=one/);
	await inEdit(page, "Guardar outra vez").click();
	await expect(edit(page)).toHaveCount(0);
	await expect(monday(page)).toContainText("Regar os vasos");
	expect((await sent()).map((one) => one.method)).toEqual(["PUT", "PATCH"]);
});

for (const [scope, name, path, left] of [
	["Só esta", "Apagar só esta", "/tasks/10?scope=one", "0 de 1"],
	[
		"Esta e as seguintes",
		"Apagar esta e as seguintes",
		"/tasks/10?scope=following",
		"livre",
	],
] as const) {
	test(`delete "${scope}" takes what it says`, async ({ page, request }) => {
		const sent = await openWorld(page, request, { tasks: series() });
		await openSeries(page, "Regar a horta");
		await inEdit(page, scope).click();
		await inEdit(page, "Apagar").click();
		await inEdit(page, name).click();
		await expect(edit(page)).toHaveCount(0);
		await expect(pile(page, "segunda, 4 de janeiro, livre")).toBeVisible();
		await expect(pile(page, `quarta, 6 de janeiro, ${left}`)).toBeVisible();
		expect(await sent()).toEqual([{ method: "DELETE", path }]);
	});
}

test('a task is edited from "Hoje", and one without a series has no repetition', async ({
	page,
	request,
}) => {
	const asked: string[] = [];
	page.on("request", (one) => asked.push(one.url()));
	const sent = await openWorld(
		page,
		request,
		{ tasks: [task(1, "Comprar pilhas")] },
		"/",
	);
	await openTask(page, "Comprar pilhas");
	await expect(edit(page)).toHaveAccessibleName("Tarefa");
	await expect(edit(page)).not.toContainText("Mudar os dias");
	await expect(inEdit(page, "Só esta")).toHaveCount(0);
	await title(page).fill("Comprar velas");
	await save(page);
	await expect(button(page, "Comprar velas")).toBeVisible();
	expect(asked.filter((url) => url.includes("/repetition"))).toEqual([]);
	expect(await sent()).toEqual([
		{
			method: "PATCH",
			path: "/tasks/1?scope=one",
			body: { title: "Comprar velas" },
		},
	]);
});

test("Escape closes the sheet and the focus returns to the title", async ({
	page,
	request,
}) => {
	const sent = await openWorld(page, request, {
		tasks: [task(1, "Comprar pilhas")],
	});
	await button(page, "Comprar pilhas").focus();
	await page.keyboard.press("Enter");
	await title(page).fill("Nada disto");
	await page.keyboard.press("Escape");
	await expect(edit(page)).toHaveCount(0);
	await expect(button(page, "Comprar pilhas")).toBeFocused();
	expect(await sent()).toEqual([]);
});

const busy = () =>
	Array.from({ length: 15 }, (_, at) =>
		task(
			at + 1,
			at % 3 ? `Tarefa ${at}` : `Comprar ${"abobrinhas".repeat(8)} ${at}`,
			{ time: at % 2 ? `${10 + (at % 4)}:00:00` : null },
		),
	);

for (const width of [375, 900, 1024, 1280]) {
	test(`no side scroll at ${width}px with long titles and 15 tasks in a day`, async ({
		page,
		request,
	}) => {
		await page.setViewportSize({ width, height: 800 });
		const sent = await openWorld(page, request, { tasks: busy() });
		await expect(button(page, "Tarefa 1")).toBeVisible();
		expect(
			await page.evaluate(
				() =>
					document.documentElement.scrollWidth -
					document.documentElement.clientWidth,
			),
		).toBe(0);
		if (width !== 900) return;
		// A card of the board is narrow: its title and its tick do not cover each other.
		for (const name of ["Tarefa 1", "Tarefa 2"]) {
			await openTask(page, name);
			await page.keyboard.press("Escape");
			await button(page, `Concluir: ${name}`).click();
			await expect(button(page, `Reabrir: ${name}`)).toBeVisible();
		}
		await expect
			.poll(async () => (await sent()).map((one) => one.path))
			.toEqual(["/tasks/2", "/tasks/3"]);
	});
}

/** Holds the requests that match until `release`, then answers them with `then`. */
async function hold(
	page: Page,
	url: string | RegExp,
	then: (route: Route) => Promise<unknown> = (route) => route.continue(),
) {
	let release = () => {};
	const held = new Promise<void>((resolve) => {
		release = resolve;
	});
	await page.route(url, async (route) => {
		await held;
		await then(route);
	});
	return () => release();
}
const broken = (route: Route) => answer(route, 500, { detail: "Invented" });

test("a copy moved off the repetition's days is not prolonged away", async ({
	page,
	request,
}) => {
	const sent = await openWorld(page, request, {
		tasks: ["2027-01-06", "2027-01-11", "2027-01-18"].map((day, at) =>
			task(10 + at, "Regar a horta", { day, series_id: "invented-a" }),
		),
	});
	await pile(page, "quarta, 6 de janeiro").click();
	await openTask(page, "Regar a horta");
	await inEdit(page, "Prolongar 4 semanas").click();
	await inEdit(page, "Guardar").click();
	await expect(edit(page).getByRole("alert")).toContainText(
		"Esta passou para quarta, fora dos dias da repetição, e seria apagada.",
	);
	expect(await sent()).toEqual([]);
	await inEdit(page, "Quarta").click();
	await save(page);
	expect(await sent()).toEqual([
		{
			method: "PUT",
			path: repetition,
			body: { weekdays: [0, 2], until: "2027-02-15" },
		},
	]);
});

test('a task on its way survives a visit to "Rotinas"', async ({
	page,
	request,
}) => {
	const sent = await openWorld(page, request);
	const release = await hold(page, "**/api/tasks");
	await field(page).fill("Levar o vidro");
	await field(page).press("Enter");
	await button(page, "Rotinas").click();
	await button(page, "Semana").click();
	release();
	await expect(monday(page)).toContainText("Levar o vidro");
	await expect(field(page)).toHaveValue("");
	await expect(alert(page)).toHaveCount(0);
	expect(await sent()).toHaveLength(1);
});

test("what is typed while an edit saves changes nothing", async ({
	page,
	request,
}) => {
	const sent = await openWorld(page, request, {
		tasks: [task(1, "Comprar pilhas")],
	});
	await openTask(page, "Comprar pilhas");
	await title(page).fill("Comprar velas");
	const release = await hold(page, /\/api\/tasks\/1\?/);
	await inEdit(page, "Guardar").click();
	await expect(inEdit(page, "A guardar…")).toBeVisible();
	// Inert: it takes no focus, so the keys do not reach it.
	await title(page).focus();
	await expect(title(page)).not.toBeFocused();
	await page.keyboard.type("xyz");
	await expect(title(page)).toHaveValue("Comprar velas");
	release();
	await expect(edit(page)).toHaveCount(0);
	expect((await sent()).map((one) => one.body)).toEqual([
		{ title: "Comprar velas" },
	]);
});

/** Saves a new title, closes the sheet and leaves the failure on its way. */
async function failLater(page: Page) {
	await openTask(page, "Comprar pilhas");
	await title(page).fill("Comprar velas");
	const release = await hold(page, /\/api\/tasks\/1\?/, broken);
	await inEdit(page, "Guardar").click();
	await expect(inEdit(page, "A guardar…")).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(edit(page)).toHaveCount(0);
	return release;
}
const notSaved = "Não consegui guardar. Ficou como estava.";

test('a save that fails after the move to "Rotinas" is said there', async ({
	page,
	request,
}) => {
	await openWorld(page, request, { tasks: [task(1, "Comprar pilhas")] });
	const release = await failLater(page);
	await button(page, "Rotinas").click();
	release();
	await expect(alert(page)).toHaveText(notSaved);
});

test('a save that fails on "Perfil" is said on "Hoje", and only there', async ({
	page,
	request,
}) => {
	await openWorld(page, request, { tasks: [task(1, "Comprar pilhas")] });
	const release = await failLater(page);
	await page.getByRole("link", { name: "Perfil" }).click();
	await expect(page).toHaveURL("/perfil");
	const answered = page.waitForResponse(/\/api\/tasks\/1\?/);
	release();
	await (await answered).finished();
	await page.getByRole("link", { name: "Hoje" }).click();
	await expect(alert(page)).toHaveText(notSaved);
	await page.getByRole("link", { name: "Plano" }).click();
	await expect(monday(page)).toContainText("Comprar pilhas");
	await expect(alert(page)).toHaveCount(0);
});

test("a sheet opened during a save asks for the repetition after it", async ({
	page,
	request,
}) => {
	let asked = 0;
	page.on("request", (one) => {
		if (one.method() === "GET" && one.url().endsWith("/repetition")) asked++;
	});
	await openWorld(page, request, { tasks: series() });
	await openSeries(page, "Regar a horta");
	await title(page).fill("Regar os vasos");
	const release = await hold(page, /\/api\/tasks\/10\?/);
	await inEdit(page, "Guardar").click();
	await expect(inEdit(page, "A guardar…")).toBeVisible();
	await page.keyboard.press("Escape");
	await pile(page, "quarta, 6 de janeiro").click();
	await openTask(page, "Regar a horta");
	await expect(edit(page)).toContainText("A carregar a repetição…");
	// Time for a request that should not be there to go out.
	await page.waitForTimeout(500);
	expect(asked).toBe(1);
	release();
	await expect(inEdit(page, "Quarta")).toBeVisible();
	expect(asked).toBe(2);
});

test('in "Acaba em breve" a task opens by its title, a routine step does not', async ({
	page,
	request,
}) => {
	const ends = { day: "2027-01-07", series_id: "invented-a" };
	await openWorld(
		page,
		request,
		{
			tasks: [
				task(1, "Pôr o lixo", ends),
				task(2, "Lavar o chão", {
					...ends,
					series_id: "invented-b",
					routine_id: 1,
				}),
			],
			ending: [1, 2],
			routines: [
				{
					id: 1,
					space_id: HOME,
					name: "Limpeza",
					period: "day",
					target: null,
					unit: null,
					step: 1,
				},
			],
		},
		"/",
	);
	await page.getByText("Acaba em breve").click();
	const pending = page.getByRole("region", { name: "Por resolver" });
	await expect(pending).toContainText("Lavar o chão");
	await expect(
		pending.getByRole("button", { name: "Lavar o chão", exact: true }),
	).toHaveCount(0);
	await pending
		.getByRole("button", { name: "Pôr o lixo", exact: true })
		.click();
	await expect(title(page)).toHaveValue("Pôr o lixo");
});

test('"só esta" changes the tags and the day', async ({ page, request }) => {
	const sent = await openWorld(page, request, {
		tasks: series(),
		tags: { [MINE]: [{ id: 500, name: "mar", description: null }] },
	});
	await openSeries(page, "Regar a horta");
	await inEdit(page, "mar").click();
	await edit(page).getByLabel("Dia, só desta").fill("2027-01-07");
	await inEdit(page, "Só esta").click();
	await save(page);
	await expect(pile(page, "quinta, 7 de janeiro, 0 de 1")).toBeVisible();
	expect(await sent()).toEqual([
		{
			method: "PATCH",
			path: "/tasks/10?scope=one",
			body: { tag_ids: [500], day: "2027-01-07" },
		},
	]);
});

test("an edit of a task that is gone says so", async ({ page, request }) => {
	await openWorld(page, request, { tasks: [task(1, "Comprar pilhas")] });
	await openTask(page, "Comprar pilhas");
	await title(page).fill("Comprar velas");
	await page.route(/\/api\/tasks\/1\?/, (route) =>
		answer(route, 404, { detail: "Invented" }),
	);
	await inEdit(page, "Guardar").click();
	await expect(edit(page).getByRole("alert")).toHaveText(
		"Já foi apagada ou trocada noutro sítio, ou deixaste de ter acesso. Fecha e vê a lista.",
	);
});

test('a repetition that fails after "esta e as seguintes" says what is saved', async ({
	page,
	request,
}) => {
	const sent = await openWorld(page, request, { tasks: series() });
	await openSeries(page, "Regar a horta");
	await title(page).fill("Regar os vasos");
	await inEdit(page, "Sexta").click();
	await page.route("**/api/tasks/*/repetition", broken);
	await inEdit(page, "Guardar").click();
	await expect(edit(page).getByRole("alert")).toHaveText(
		"Guardei o que mudaste nesta e nas seguintes, mas não a repetição. Tenta outra vez.",
	);
	expect((await sent()).map((one) => one.path)).toEqual([
		"/tasks/10?scope=following",
	]);
});

test("a tick that fails is said even with a new task behind it", async ({
	page,
	request,
}) => {
	const sent = await openWorld(
		page,
		request,
		{ tasks: [task(1, "Comprar pilhas")] },
		"/",
	);
	const release = await hold(page, "**/api/tasks/1", broken);
	await button(page, "Concluir: Comprar pilhas").click();
	await field(page).fill("Levar o vidro");
	await field(page).press("Enter");
	await page.getByRole("link", { name: "Plano" }).click();
	await expect(page).toHaveURL("/plano");
	release();
	await expect(monday(page)).toContainText("Levar o vidro");
	await expect(alert(page)).toHaveText(notSaved);
	expect((await sent()).map((one) => one.path)).toEqual(["/tasks"]);
});

test('only a copy that other days would delete says "que sai"', async ({
	page,
	request,
}) => {
	await openWorld(page, request, {
		tasks: ["2027-01-06", "2027-01-11", "2027-01-18"].map((day, at) =>
			task(10 + at, "Regar a horta", { day, series_id: "invented-a" }),
		),
	});
	await pile(page, "quarta, 6 de janeiro").click();
	await openTask(page, "Regar a horta");
	await expect(edit(page)).toContainText("depois desta");
	await expect(edit(page)).not.toContainText("que sai");
	await page.keyboard.press("Escape");
	await button(page, "Semana seguinte").click();
	await pile(page, "segunda, 11 de janeiro").click();
	await openTask(page, "Regar a horta");
	await inEdit(page, "Quarta").click();
	await inEdit(page, "Segunda").click();
	await expect(edit(page)).toContainText("depois desta, que sai");
});
