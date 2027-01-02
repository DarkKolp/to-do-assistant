import {
	type APIRequestContext,
	expect,
	type Page,
	test,
} from "@playwright/test";
import type { World } from "./fake-api";
import { alert, answer, DAY, HOME, MINE, openWorld, task } from "./helpers";

const button = (page: Page, name: string) =>
	page.getByRole("button", { name, exact: true });
const sheet = (page: Page) => page.getByRole("dialog");
const inSheet = (page: Page, name: string) =>
	sheet(page).getByRole("button", { name, exact: true });
const write = (page: Page, label: string, value: string) =>
	sheet(page).getByLabel(label, { exact: true }).fill(value);
const card = (page: Page, name: string) =>
	page.getByRole("region", { name, exact: true });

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
const night = () => ({
	routines: [
		routine(1, "Noite"),
		routine(2, "Água", { target: 8, unit: "copos" }),
	],
	tasks: [task(1, "Lavar os dentes", { routine_id: 1 })],
});

async function open(
	page: Page,
	request: APIRequestContext,
	seed: Partial<World> = {},
) {
	const sent = await openWorld(page, request, seed);
	await button(page, "Rotinas").click();
	return sent;
}
const step = (path: string, title: string) => ({
	method: "POST",
	path,
	body: { title, day: DAY, until: "2027-02-01", weekdays: null },
});

test("a routine is created with its steps", async ({ page, request }) => {
	const sent = await open(page, request);
	await button(page, "Nova rotina").click();
	await write(page, "Nome", "Manhã");
	await write(page, "Novo passo", "Fazer a cama");
	await inSheet(page, "Outro passo").click();
	await write(page, "Novo passo", "Abrir a janela");
	await inSheet(page, "Criar rotina").click();
	await expect(sheet(page)).toHaveCount(0);
	await expect(card(page, "Manhã")).toContainText("0 de 2 passos");
	expect(await sent()).toEqual([
		{
			method: "POST",
			path: "/routines",
			body: { space_id: MINE, period: "day", step: 1, name: "Manhã" },
		},
		step("/routines/50/steps", "Fazer a cama"),
		step("/routines/50/steps", "Abrir a janela"),
	]);
});

test("a step that fails is retried, and no second routine is made", async ({
	page,
	request,
}) => {
	const sent = await open(page, request);
	await button(page, "Nova rotina").click();
	await write(page, "Nome", "Manhã");
	await write(page, "Novo passo", "Fazer a cama");
	await page.route("**/api/routines/*/steps", (route) =>
		answer(route, 500, { detail: "Invented" }),
	);
	await inSheet(page, "Criar rotina").click();
	await expect(sheet(page).getByRole("alert")).toContainText(
		"A rotina está guardada, mas não consegui juntar: Fazer a cama.",
	);
	await page.unroute("**/api/routines/*/steps");
	await inSheet(page, "Juntar os passos").click();
	await expect(sheet(page)).toHaveCount(0);
	await expect(card(page, "Manhã")).toContainText("0 de 1 passo");
	expect((await sent()).map((one) => `${one.method} ${one.path}`)).toEqual([
		"POST /routines",
		// The name may have changed meanwhile: it is sent again, to the same one.
		"PATCH /routines/50",
		"POST /routines/50/steps",
	]);
});

test("a habit is created", async ({ page, request }) => {
	const sent = await open(page, request);
	await button(page, "Novo hábito").click();
	await write(page, "Nome", "Leitura");
	await write(page, "Meta por dia", "20");
	await write(page, "Unidade", "páginas");
	await write(page, "De cada vez", "5");
	await inSheet(page, "Criar hábito").click();
	await expect(card(page, "Hábitos")).toContainText("0 de 20");
	expect((await sent())[0].body).toEqual({
		space_id: MINE,
		period: "day",
		name: "Leitura",
		target: 20,
		unit: "páginas",
		step: 5,
	});
});

test("a habit is changed", async ({ page, request }) => {
	const sent = await open(page, request, night());
	await button(page, "Mudar: Água").click();
	await write(page, "Nome", "Beber água");
	await write(page, "Meta por dia", "6");
	await inSheet(page, "Guardar").click();
	await expect(button(page, "Mudar: Beber água")).toBeVisible();
	await expect(card(page, "Hábitos")).toContainText("0 de 6");
	expect(await sent()).toEqual([
		{
			method: "PATCH",
			path: "/routines/2",
			body: { name: "Beber água", target: 6 },
		},
	]);
});

test("a step is added to a routine", async ({ page, request }) => {
	const sent = await open(page, request, night());
	await button(page, "Juntar um passo: Noite").click();
	await write(page, "Novo passo", "Fechar as portas");
	await inSheet(page, "Juntar passo").click();
	await expect(sheet(page)).toContainText("Passo juntado até");
	await inSheet(page, "Fechar").click();
	await expect(card(page, "Noite")).toContainText("0 de 2 passos");
	expect(await sent()).toEqual([step("/routines/1/steps", "Fechar as portas")]);
});

test("a routine is deleted only once confirmed", async ({ page, request }) => {
	const sent = await open(page, request, night());
	await button(page, "Mudar: Noite").click();
	await inSheet(page, "Apagar rotina").click();
	await inSheet(page, "Não apagar").click();
	expect(await sent()).toEqual([]);
	await inSheet(page, "Apagar rotina").click();
	await inSheet(page, "Sim, apagar").click();
	await expect(card(page, "Noite")).toHaveCount(0);
	expect(await sent()).toEqual([{ method: "DELETE", path: "/routines/1" }]);
});

test("four weeks of history take one request per week and space", async ({
	page,
	request,
}) => {
	const asked: string[] = [];
	page.on("request", (one) => {
		const url = new URL(one.url());
		if (url.pathname === "/api/routines") asked.push(url.search);
	});
	await open(page, request, {
		...night(),
		counts: { "2:2026-12-15": 8, "2:2026-12-23": 8 },
	});
	await expect(
		card(page, "Últimas 4 semanas")
			.getByRole("listitem")
			.filter({ hasText: "Água" }),
	).toContainText("2 de 22 dias");
	const weeks = ["2026-12-14", "2026-12-21", "2026-12-28", DAY];
	expect([...asked].sort()).toEqual(
		[HOME, MINE]
			.flatMap((space) => weeks.map((day) => `?space_id=${space}&day=${day}`))
			.sort(),
	);
});

test("a step is ticked and a habit added to", async ({ page, request }) => {
	const sent = await open(page, request, night());
	await button(page, "Concluir: Lavar os dentes").click();
	await expect(card(page, "Noite")).toContainText("1 de 1 passo");
	await button(page, "Mais 1: Água").click();
	await expect(card(page, "Hábitos")).toContainText("1 de 8");
	await expect.poll(sent).toEqual([
		{ method: "PATCH", path: "/tasks/1", body: { done: true } },
		{
			method: "POST",
			path: "/routines/2/count",
			body: { day: DAY, delta: 1 },
		},
	]);
});

test('routines that cannot load say so, and "Tentar outra vez" loads them', async ({
	page,
	request,
}) => {
	await page.route("**/api/routines?**", (route) =>
		answer(route, 502, { detail: "Invented" }),
	);
	await open(page, request, night());
	await expect(alert(page)).toHaveText("Não consegui carregar as rotinas.");
	await page.unroute("**/api/routines?**");
	await button(page, "Tentar outra vez").click();
	await expect(card(page, "Noite")).toBeVisible();
});

test("with nothing yet, both can be created", async ({ page, request }) => {
	await open(page, request);
	await expect(
		page.getByText("Ainda não há rotinas nem hábitos."),
	).toBeVisible();
	await expect(button(page, "Nova rotina")).toBeVisible();
	await expect(button(page, "Novo hábito")).toBeVisible();
});

test("no side scroll at 375px with long names", async ({ page, request }) => {
	await page.setViewportSize({ width: 375, height: 812 });
	const long = "abobrinha".repeat(8);
	await open(page, request, {
		routines: [
			routine(1, long),
			routine(2, `${long}2`, { target: 10_000, unit: "copos" }),
			routine(3, `${long}3`, { period: "week", space_id: HOME }),
		],
		tasks: [
			task(1, long, { routine_id: 1 }),
			task(2, long, { routine_id: 3, space_id: HOME }),
		],
	});
	await expect(card(page, "Hábitos")).toBeVisible();
	expect(
		await page.evaluate(
			() =>
				document.documentElement.scrollWidth -
				document.documentElement.clientWidth,
		),
	).toBe(0);
});

test("a routine left with a step to add does not block a new one", async ({
	page,
	request,
}) => {
	const sent = await open(page, request);
	await button(page, "Nova rotina").click();
	await write(page, "Nome", "Manhã");
	await write(page, "Novo passo", "Fazer a cama");
	await page.route("**/api/routines/*/steps", (route) =>
		answer(route, 500, { detail: "Invented" }),
	);
	await inSheet(page, "Criar rotina").click();
	await expect(sheet(page).getByRole("alert")).toContainText("Fazer a cama");
	await page.unroute("**/api/routines/*/steps");
	await inSheet(page, "Fechar").click();

	await button(page, "Nova rotina").click();
	await expect(sheet(page).getByLabel("Nome", { exact: true })).toHaveValue("");
	await expect(sheet(page)).not.toContainText("Fazer a cama");
	await write(page, "Nome", "Tarde");
	await inSheet(page, "Criar rotina").click();
	await expect(sheet(page)).toHaveCount(0);

	await button(page, "Mudar: Manhã").click();
	await expect(
		sheet(page).getByRole("list", { name: "Passos por juntar" }),
	).toHaveText("Fazer a cama");
	await inSheet(page, "Guardar").click();
	await expect(sheet(page)).toHaveCount(0);
	expect((await sent()).map((one) => `${one.method} ${one.path}`)).toEqual([
		"POST /routines",
		"POST /routines",
		"POST /routines/50/steps",
	]);
});

test("what is typed while a routine saves changes nothing", async ({
	page,
	request,
}) => {
	const sent = await open(page, request);
	await button(page, "Novo hábito").click();
	await write(page, "Nome", "Leitura");
	await write(page, "Meta por dia", "20");
	let release = () => {};
	const held = new Promise<void>((resolve) => {
		release = resolve;
	});
	await page.route("**/api/routines", async (route) => {
		await held;
		await route.continue();
	});
	await inSheet(page, "Criar hábito").click();
	await expect(inSheet(page, "A guardar…")).toBeVisible();
	await write(page, "Nome", "Outra coisa");
	await expect(sheet(page).getByLabel("Nome", { exact: true })).toHaveValue(
		"Leitura",
	);
	release();
	await expect(sheet(page)).toHaveCount(0);
	expect((await sent()).map((one) => one.body)).toMatchObject([
		{ name: "Leitura" },
	]);
});

test("a goal changed by someone else is not written back", async ({
	page,
	request,
}) => {
	let authorization = "";
	page.on("request", (one) => {
		authorization = one.headers().authorization ?? authorization;
	});
	const sent = await open(page, request, night());
	await expect(card(page, "Hábitos")).toContainText("0 de 8");
	await request.patch("http://127.0.0.1:3101/routines/2", {
		headers: { authorization },
		data: { target: 12 },
	});
	await button(page, "Mudar: Água").click();
	await write(page, "Nome", "Beber água");
	await inSheet(page, "Guardar").click();
	await expect(card(page, "Hábitos")).toContainText("0 de 12");
	expect((await sent()).at(-1)?.body).toEqual({ name: "Beber água" });
});

test("a weekly routine does not ask for the days unticked while it was daily", async ({
	page,
	request,
}) => {
	const sent = await open(page, request);
	await button(page, "Nova rotina").click();
	await write(page, "Nome", "Feira");
	for (const day of [
		"Segunda",
		"Terça",
		"Quarta",
		"Quinta",
		"Sexta",
		"Sábado",
		"Domingo",
	]) {
		await inSheet(page, day).click();
	}
	await inSheet(page, "Semana").click();
	await write(page, "Novo passo", "Comprar fruta");
	await inSheet(page, "Criar rotina").click();
	await expect(sheet(page)).toHaveCount(0);
	expect((await sent()).map((one) => one.path)).toEqual([
		"/routines",
		"/routines/50/steps",
	]);
});

test("a goal changed while the sheet is open is not written back", async ({
	page,
	request,
}) => {
	let authorization = "";
	page.on("request", (one) => {
		authorization = one.headers().authorization ?? authorization;
	});
	const sent = await open(page, request, night());
	await button(page, "Mudar: Água").click();
	await request.patch("http://127.0.0.1:3101/routines/2", {
		headers: { authorization },
		data: { target: 12 },
	});
	await page.evaluate(() =>
		document.dispatchEvent(new Event("visibilitychange")),
	);
	// The page behind the sheet has the new goal.
	await expect(page.getByRole("main")).toContainText("0 de 12");
	await write(page, "Nome", "Beber água");
	await inSheet(page, "Guardar").click();
	await expect(sheet(page)).toHaveCount(0);
	expect((await sent()).at(-1)?.body).toEqual({ name: "Beber água" });
});
