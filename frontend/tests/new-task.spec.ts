import { randomUUID } from "node:crypto";
import {
	type APIRequestContext,
	expect,
	type Page,
	type Route,
	test,
} from "@playwright/test";
import type { Asked, World } from "./fake-api";
import { answer, ENDED, fakeSupabase, submit, user } from "./helpers";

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
const OTHER = "ana@example.com";

test.use({ viewport: { width: 375, height: 812 } });

const task = (id: number, title: string): World["tasks"][number] => ({
	id,
	space_id: MINE,
	title,
	day: DAY,
	time: null,
	done: false,
	series_id: null,
	routine_id: null,
	tags: [],
});
const tag = (id: number, name: string) => ({ id, name, description: null });

/** Seeds a world, signs in to it at "/" and waits for the day. */
async function open(
	page: Page,
	request: APIRequestContext,
	seed: Partial<World> = {},
	start = NOW,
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
	await request.post(`${FAKE}/${name}`, { data: world });
	let now = start;
	await page.clock.setFixedTime(now);
	await fakeSupabase(
		page,
		// Anyone but Rita has an account of their own, with no tasks.
		(email) => `invented-day.${email === OTHER ? `${name}-other` : name}.1`,
		() => user,
		() => Date.parse(now),
	);
	await request.post(`${FAKE}/${name}-other`, {
		data: {
			...world,
			spaces: [{ id: 9, name: "Só dela", kind: "personal" }],
			tasks: [],
		},
	});
	await page.goto("/");
	await submit(page);
	await expect(field(page)).toBeVisible();
	/** What was sent, without the token. */
	const sent = async () =>
		((await (await request.get(`${FAKE}/${name}`)).json()) as Asked[]).map(
			({ method, path, body }) => ({ method, path, body }),
		);
	/** Moves the browser, and the day the API answers, to `next`. */
	const turn = async (next: string) => {
		now = next;
		await request.post(`${FAKE}/${name}`, {
			data: { ...world, day: next.slice(0, 10) },
		});
		await page.clock.setFixedTime(now);
	};
	return { sent, turn };
}

const field = (page: Page) =>
	page.getByRole("textbox", { name: "Nova tarefa para hoje" });
// Only in the page: Next.js announces a navigation in an alert outside it.
const alert = (page: Page) => page.getByRole("main").getByRole("alert");
const list = (page: Page) =>
	page.getByRole("region", { name: "Tarefas", exact: true });
const ring = (page: Page) =>
	page
		.getByRole("list", { name: "O dia em resumo" })
		.getByRole("listitem")
		.first();
const options = (page: Page) =>
	page.getByRole("button", { name: "Opções", exact: true });
const sheet = (page: Page) => page.getByRole("dialog", { name: "Nova tarefa" });
const inSheet = (page: Page, name: string) =>
	sheet(page).getByRole("button", { name, exact: true });
const what = (page: Page) => sheet(page).getByLabel("Título");
const dayField = (page: Page) => sheet(page).getByLabel("Dia", { exact: true });
const timeField = (page: Page) => sheet(page).getByLabel("Hora, se tiver");
const until = (page: Page) => sheet(page).getByLabel("Até", { exact: true });
const fold = (page: Page, name: "Tags" | "Repetir") =>
	sheet(page).locator("summary").filter({ hasText: name });
const create = (page: Page) => inSheet(page, "Criar tarefa");

async function openSheet(page: Page, title: string) {
	await field(page).fill(title);
	await options(page).click();
	await expect(sheet(page)).toBeVisible();
}

const post = (path: string, body: unknown) => ({ method: "POST", path, body });
const plain = (title: string) =>
	post("/tasks", { space_id: MINE, title, day: DAY, tag_ids: [] });

/** Holds the requests that match until `release`, then lets them through. */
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
	await page.route(url, async (route: Route) => {
		count++;
		await held;
		await then(route);
	});
	return { release, count: () => count };
}

test("Enter creates for today in the personal space, and again at once", async ({
	page,
	request,
}) => {
	const { sent } = await open(page, request, {
		tasks: [task(1, "Comprar pilhas")],
	});
	await expect(ring(page)).toContainText("0/1");
	await field(page).fill("  Regar os vasos ");
	await field(page).press("Enter");
	await expect(page.getByText("Criada: Regar os vasos")).toBeVisible();
	await expect(list(page)).toContainText("Regar os vasos");
	await expect(ring(page)).toContainText("0/2");
	await expect(field(page)).toHaveValue("");
	await expect(field(page)).toBeFocused();
	await page.keyboard.type("Levar o vidro");
	await page.keyboard.press("Enter");
	await expect(ring(page)).toContainText("0/3");
	expect(await sent()).toEqual([
		plain("Regar os vasos"),
		plain("Levar o vidro"),
	]);
	await page.reload();
	await expect(list(page)).toContainText("Regar os vasos");
	await expect(list(page)).toContainText("Levar o vidro");
});

test("two quick Enters create one, newer text stays, spaces send nothing", async ({
	page,
	request,
}) => {
	const { sent } = await open(page, request);
	const slow = await hold(page, "**/api/tasks");
	await field(page).fill("Regar os vasos");
	await field(page).press("Enter");
	await field(page).press("Enter");
	await expect.poll(slow.count).toBe(1);
	// Not emptied before the API says yes.
	await expect(field(page)).toHaveValue("Regar os vasos");
	await field(page).fill("Levar o vidro");
	slow.release();
	await expect(page.getByText("Criada: Regar os vasos")).toBeVisible();
	await expect(list(page)).toContainText("Regar os vasos");
	await expect(field(page)).toHaveValue("Levar o vidro");
	await expect(page.getByText("A guardar…")).toHaveCount(0);
	expect(await sent()).toEqual([plain("Regar os vasos")]);

	await field(page).fill("   ");
	await field(page).press("Enter");
	// Nothing should be asked, so there is nothing to wait for.
	await page.waitForTimeout(500);
	expect(slow.count()).toBe(1);
});

test("a failure keeps the text and says so, the next Enter creates it", async ({
	page,
	request,
}) => {
	const { sent } = await open(page, request);
	await page.route("**/api/tasks", (route) =>
		answer(route, 500, { detail: "Invented" }),
	);
	await field(page).fill("Regar os vasos");
	await field(page).press("Enter");
	await expect(alert(page)).toHaveText(
		"Não consegui guardar. Ficou como estava.",
	);
	await expect(field(page)).toHaveValue("Regar os vasos");
	await expect(field(page)).toBeFocused();
	await page.unroute("**/api/tasks");
	await field(page).press("Enter");
	await expect(list(page)).toContainText("Regar os vasos");
	await expect(field(page)).toHaveValue("");
	await expect(alert(page)).toHaveCount(0);
	expect(await sent()).toEqual([plain("Regar os vasos")]);
});

test("the sheet creates with day, hour, space, an old tag and a new one", async ({
	page,
	request,
}) => {
	const { sent } = await open(page, request, {
		tags: { [HOME]: [tag(7, "praia")] },
	});
	await openSheet(page, "Levar o carro");
	await expect(what(page)).toHaveValue("Levar o carro");
	await expect(what(page)).toBeFocused();
	await dayField(page).fill("2027-01-08");
	await timeField(page).fill("14:30");
	await inSheet(page, "Casa da Praia").click();
	await fold(page, "Tags").click();
	await inSheet(page, "praia").click();
	await inSheet(page, "Nova tag").click();
	await sheet(page).getByLabel("Nova tag").fill(" oficina ");
	await sheet(page).getByLabel("Nova tag").press("Enter");
	await expect(inSheet(page, "oficina")).toHaveAttribute(
		"aria-pressed",
		"true",
	);
	const slow = await hold(page, "**/api/tasks");
	await create(page).click();
	await expect(inSheet(page, "A criar…")).toBeDisabled();
	slow.release();
	await expect(
		page.getByText("Criada para sex, 8 jan: Levar o carro"),
	).toBeVisible();
	await expect(sheet(page)).toHaveCount(0);
	await expect(field(page)).toHaveValue("");
	await expect(options(page)).toBeFocused();
	await expect(list(page)).toContainText("Nada para hoje.");
	expect(await sent()).toEqual([
		post("/tags", { space_id: HOME, name: "oficina" }),
		post("/tasks", {
			space_id: HOME,
			title: "Levar o carro",
			day: "2027-01-08",
			time: "14:30",
			tag_ids: [7, 501],
		}),
	]);
});

test("a repetition is refused in Portuguese until it can be created", async ({
	page,
	request,
}) => {
	const { sent } = await open(page, request);
	await openSheet(page, "Regar os vasos");
	await fold(page, "Repetir").click();
	await until(page).fill("2027-01-15");
	await create(page).click();
	await expect(alert(page)).toHaveText(
		"Escolhe em que dias se repete, ou apaga o último dia.",
	);
	await inSheet(page, "Domingo").click();
	const refused = async (end: string, why: string) => {
		await until(page).fill(end);
		await create(page).click();
		await expect(alert(page)).toHaveText(why);
		await expect(what(page)).toHaveValue("Regar os vasos");
	};
	await refused("", "Escolhe até que dia se repete.");
	await refused("2027-01-03", "O último dia é antes do primeiro.");
	// 367 days, counting both ends.
	await refused("2028-01-05", "A repetição não pode passar de 366 dias.");
	await refused(
		"2027-01-08",
		"Nenhum dos dias escolhidos calha entre essas datas.",
	);
	expect(await sent()).toEqual([]);

	await inSheet(page, "Domingo").click();
	await inSheet(page, "Quinta").click();
	await inSheet(page, "Terça").click();
	await until(page).fill("2027-01-15");
	await create(page).click();
	await expect(
		page.getByText("Criada em 4 dias, o primeiro ter, 5 jan: Regar os vasos"),
	).toBeVisible();
	const repeat = (weekdays: number[], end: string, title: string) =>
		post("/tasks/repeat", {
			space_id: MINE,
			title,
			day: DAY,
			time: null,
			tag_ids: [],
			weekdays,
			until: end,
		});

	// 366 days pass.
	await openSheet(page, "Pôr o lixo");
	await fold(page, "Repetir").click();
	await inSheet(page, "Segunda").click();
	await until(page).fill("2028-01-04");
	await create(page).click();
	await expect(
		page.getByText("Criada em 53 dias, o primeiro hoje, 4 jan: Pôr o lixo"),
	).toBeVisible();
	await expect(list(page)).toContainText("Pôr o lixo");
	expect(await sent()).toEqual([
		repeat([1, 3], "2027-01-15", "Regar os vasos"),
		repeat([0], "2028-01-04", "Pôr o lixo"),
	]);
});

test("tags belong to the space on screen; Enter in one does not create the task", async ({
	page,
	request,
}) => {
	const { sent } = await open(page, request, {
		tags: { [MINE]: [tag(3, "recados")], [HOME]: [tag(7, "praia")] },
	});
	const mine = await hold(page, `**/api/tags?space_id=${MINE}`);
	await openSheet(page, "Levar o carro");
	await expect.poll(mine.count).toBeGreaterThan(0);
	await inSheet(page, "Casa da Praia").click();
	await fold(page, "Tags").click();
	await expect(inSheet(page, "praia")).toBeVisible();
	// The personal space answers late: its tags are not of this one.
	const late = page.waitForResponse(`**/api/tags?space_id=${MINE}`);
	mine.release();
	await (await late).finished();
	await page.waitForTimeout(300);
	await expect(inSheet(page, "recados")).toHaveCount(0);
	await inSheet(page, "praia").click();
	await expect(fold(page, "Tags")).toContainText("praia");

	await inSheet(page, "Só minha").click();
	await expect(fold(page, "Tags")).toContainText("nenhuma");
	await fold(page, "Tags").click();
	await expect(inSheet(page, "recados")).toBeVisible();
	await expect(inSheet(page, "praia")).toHaveCount(0);
	await inSheet(page, "Nova tag").click();
	await sheet(page).getByLabel("Nova tag").fill("recados");
	await sheet(page).getByLabel("Nova tag").press("Enter");
	await expect(inSheet(page, "recados")).toHaveAttribute(
		"aria-pressed",
		"true",
	);
	await expect(inSheet(page, "recados")).toHaveCount(1);
	await expect(sheet(page)).toBeVisible();
	expect(await sent()).toEqual([
		post("/tags", { space_id: MINE, name: "recados" }),
	]);

	// A tag still on its way when the space changes is not taken along.
	const slow = await hold(page, "**/api/tags");
	await sheet(page).getByLabel("Nova tag").fill("cave");
	await sheet(page).getByLabel("Nova tag").press("Enter");
	await expect.poll(slow.count).toBe(1);
	await inSheet(page, "Casa da Praia").click();
	const made = page.waitForResponse("**/api/tags");
	slow.release();
	await (await made).finished();
	await page.waitForTimeout(300);
	await expect(fold(page, "Tags")).toContainText("nenhuma");
	await create(page).click();
	await expect(sheet(page)).toHaveCount(0);
	expect((await sent()).at(-1)).toEqual(
		post("/tasks", {
			space_id: HOME,
			title: "Levar o carro",
			day: DAY,
			time: null,
			tag_ids: [],
		}),
	);
});

test("tags that do not load still let the task be created", async ({
	page,
	request,
}) => {
	const { sent } = await open(page, request);
	await page.route("**/api/tags?*", (route) =>
		answer(route, 500, { detail: "Invented" }),
	);
	await openSheet(page, "Levar o carro");
	await expect(fold(page, "Tags")).toContainText("não carregaram");
	await fold(page, "Tags").click();
	await expect(sheet(page)).toContainText(
		"Não consegui carregar as tags. Podes criar a tarefa sem elas.",
	);
	await what(page).press("Enter");
	await expect(list(page)).toContainText("Levar o carro");
	expect(await sent()).toHaveLength(1);
});

test("a sheet that fails keeps everything, then works", async ({
	page,
	request,
}) => {
	const { sent } = await open(page, request, {
		tags: { [HOME]: [tag(7, "praia")] },
	});
	await openSheet(page, "Levar o carro");
	await dayField(page).fill("2027-01-08");
	await timeField(page).fill("14:30");
	await inSheet(page, "Casa da Praia").click();
	await fold(page, "Tags").click();
	await inSheet(page, "praia").click();
	await fold(page, "Repetir").click();
	await inSheet(page, "Sexta").click();
	await until(page).fill("2027-01-15");
	for (const [status, said] of [
		[500, "Não consegui criar a tarefa. Tenta outra vez."],
		[404, "Já não estás nesse espaço. A tarefa não foi criada."],
	] as const) {
		await page.route("**/api/tasks/repeat", (route) =>
			answer(route, status, { detail: "Invented" }),
		);
		await create(page).click();
		// Once, in the sheet: the page does not say it too.
		await expect(alert(page)).toHaveText(said);
		await expect(create(page)).toBeEnabled();
		await expect(what(page)).toHaveValue("Levar o carro");
		await expect(dayField(page)).toHaveValue("2027-01-08");
		await expect(timeField(page)).toHaveValue("14:30");
		await expect(inSheet(page, "Casa da Praia")).toHaveAttribute(
			"aria-pressed",
			"true",
		);
		await expect(inSheet(page, "praia")).toHaveAttribute(
			"aria-pressed",
			"true",
		);
		await expect(inSheet(page, "Sexta")).toHaveAttribute(
			"aria-pressed",
			"true",
		);
		await expect(until(page)).toHaveValue("2027-01-15");
		await page.unroute("**/api/tasks/repeat");
	}
	await create(page).click();
	await expect(
		page.getByText("Criada em 2 dias, o primeiro sex, 8 jan: Levar o carro"),
	).toBeVisible();
	await expect(sheet(page)).toHaveCount(0);
	await expect(field(page)).toHaveValue("");
	expect(await sent()).toHaveLength(1);
});

test("Esc and the button close the sheet, keep the title and forget the rest", async ({
	page,
	request,
}) => {
	const { sent } = await open(page, request, {
		tags: { [HOME]: [tag(7, "praia")] },
	});
	await openSheet(page, "Levar");
	for (const close of [
		() => page.keyboard.press("Escape"),
		() => inSheet(page, "Fechar sem criar").click(),
	]) {
		await what(page).fill("Levar o carro");
		await dayField(page).fill("2027-01-08");
		await timeField(page).fill("14:30");
		await inSheet(page, "Casa da Praia").click();
		await fold(page, "Tags").click();
		await inSheet(page, "praia").click();
		await fold(page, "Repetir").click();
		await inSheet(page, "Sexta").click();
		await until(page).fill("2027-01-15");
		await close();
		await expect(sheet(page)).toHaveCount(0);
		await expect(field(page)).toHaveValue("Levar o carro");
		await expect(options(page)).toBeFocused();

		await options(page).click();
		await expect(what(page)).toHaveValue("Levar o carro");
		await expect(dayField(page)).toHaveValue(DAY);
		await expect(timeField(page)).toHaveValue("");
		await expect(inSheet(page, "Só minha")).toHaveAttribute(
			"aria-pressed",
			"true",
		);
		await expect(fold(page, "Tags")).toContainText("nenhuma");
		await expect(fold(page, "Repetir")).toContainText("Não se repete");
		await expect(until(page)).toHaveValue("");
	}

	// As in Safari, where a tap does not focus the button.
	await page.keyboard.press("Escape");
	// Also out of the page: a closed dialog is hidden before the app drops it.
	await expect(page.getByRole("dialog", { includeHidden: true })).toHaveCount(
		0,
	);
	await field(page).focus();
	await options(page).dispatchEvent("click");
	await expect(sheet(page)).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(options(page)).toBeFocused();
	expect(await sent()).toEqual([]);
});

const long = (start: string) => `${start} ${"abobrinha".repeat(14)}`;

for (const [width, height] of [
	[375, 812],
	[900, 812],
	[1280, 812],
	[375, 560],
]) {
	test(`long texts at ${width}x${height}: the field and the full sheet fit`, async ({
		page,
		request,
	}) => {
		await page.setViewportSize({ width, height });
		const { sent } = await open(page, request, {
			spaces: [
				{ id: HOME, name: long("Casa"), kind: "shared" },
				{ id: MINE, name: long("Minha"), kind: "personal" },
			],
			tasks: Array.from({ length: 14 }, (_, i) => task(i, `Recado ${i}`)),
			tags: { [MINE]: [tag(3, long("etiqueta"))] },
		});
		const noSideways = async () =>
			expect(
				await page.evaluate(() => document.documentElement.scrollWidth),
			).toBeLessThanOrEqual(width);
		await field(page).fill(long("Título"));
		await noSideways();
		if (width < 900) {
			// The last 7 days load late and make the page longer: scroll again.
			await expect(async () => {
				await page.evaluate(() =>
					window.scrollTo(0, document.documentElement.scrollHeight),
				);
				const last = await page
					.getByRole("main")
					.getByRole("region")
					.last()
					.boundingBox();
				const bar = await page
					.locator("form")
					.filter({ has: field(page) })
					.boundingBox();
				if (!last || !bar) throw new Error("not on screen");
				expect(last.y + last.height).toBeLessThanOrEqual(bar.y);
			}).toPass({ timeout: 5000 });
		}

		await options(page).click();
		await fold(page, "Tags").click();
		await inSheet(page, long("etiqueta")).click();
		await inSheet(page, "Nova tag").click();
		await fold(page, "Repetir").click();
		await inSheet(page, "Segunda").click();
		// A refusal on screen makes the sheet as tall as it gets.
		await create(page).click();
		await expect(alert(page)).toBeVisible();
		await noSideways();
		expect(
			await sheet(page).evaluate((one) => one.scrollWidth - one.clientWidth),
		).toBe(0);
		for (const control of await sheet(page).locator("button, input").all()) {
			const box = await control.boundingBox();
			if (!box) continue;
			expect(box.x).toBeGreaterThanOrEqual(0);
			expect(box.x + box.width).toBeLessThanOrEqual(width);
		}
		await until(page).fill("2027-01-11");
		await create(page).scrollIntoViewIfNeeded();
		await expect(create(page)).toBeInViewport({ ratio: 1 });
		await create(page).click();
		await expect(sheet(page)).toHaveCount(0);
		expect(await sent()).toHaveLength(1);
		await noSideways();
	});
}

test("a save on its way survives a visit to Perfil", async ({
	page,
	request,
}) => {
	const { sent } = await open(page, request);
	const slow = await hold(page, "**/api/tasks");
	await field(page).fill("Regar os vasos");
	await field(page).press("Enter");
	await expect.poll(slow.count).toBe(1);
	await page.getByRole("link", { name: "Perfil" }).click();
	await page.getByRole("link", { name: "Hoje" }).click();
	await expect(page.getByText("A carregar…")).toBeVisible();
	slow.release();
	await expect(list(page)).toContainText("Regar os vasos");
	expect(await sent()).toEqual([plain("Regar os vasos")]);
});

test("a tag typed or still being saved goes with the task, once", async ({
	page,
	request,
}) => {
	const { sent } = await open(page, request, {
		tags: { [MINE]: [tag(3, "recados")] },
	});
	const name = async (title: string, tagName: string) => {
		await openSheet(page, title);
		await fold(page, "Tags").click();
		await inSheet(page, "Nova tag").click();
		await sheet(page).getByLabel("Nova tag").fill(tagName);
	};
	const made = (tagName: string) =>
		post("/tags", { space_id: MINE, name: tagName });
	const task = (title: string, id: number) =>
		post("/tasks", {
			space_id: MINE,
			title,
			day: DAY,
			time: null,
			tag_ids: [id],
		});
	const created = async () => {
		await expect(sheet(page)).toHaveCount(0);
		await expect(field(page)).toHaveValue("");
	};

	// Typed, without Enter.
	await name("Um", " cave ");
	await create(page).click();
	await created();

	// Enter, and "Criar tarefa" before the tag is there.
	await name("Dois", "horta");
	const slow = await hold(page, "**/api/tags");
	await sheet(page).getByLabel("Nova tag").press("Enter");
	await page.keyboard.type("xyz");
	await expect(sheet(page).getByLabel("Nova tag")).toHaveValue("horta");
	await create(page).click();
	await expect.poll(slow.count).toBe(1);
	// A second request would be on its way by now.
	await page.waitForTimeout(300);
	expect(slow.count()).toBe(1);
	slow.release();
	await created();
	await page.unroute("**/api/tags");

	// The tag fails: no task, and everything is kept.
	await name("Três", "oficina");
	await page.route("**/api/tags", (route) =>
		answer(route, 500, { detail: "Invented" }),
	);
	await create(page).click();
	await expect(alert(page)).toHaveText(
		"Não consegui criar a tarefa. Tenta outra vez.",
	);
	await expect(what(page)).toHaveValue("Três");
	await expect(sheet(page).getByLabel("Nova tag")).toHaveValue("oficina");
	await page.unroute("**/api/tags");
	await page.route("**/api/tags", (route) =>
		answer(route, 404, { detail: "Invented" }),
	);
	await create(page).click();
	await expect(alert(page)).toHaveText(
		"Já não estás nesse espaço. A tarefa não foi criada.",
	);
	await page.unroute("**/api/tags");
	await create(page).click();
	await created();

	// The name of a tag already chosen.
	await openSheet(page, "Quatro");
	await fold(page, "Tags").click();
	await inSheet(page, "recados").click();
	await inSheet(page, "Nova tag").click();
	await sheet(page).getByLabel("Nova tag").fill("recados");
	await create(page).click();
	await created();

	// A repeated task takes it too.
	await name("Cinco", "cave funda");
	await fold(page, "Repetir").click();
	await inSheet(page, "Segunda").click();
	await until(page).fill(DAY);
	await create(page).click();
	await created();

	expect(await sent()).toEqual([
		made("cave"),
		task("Um", 501),
		made("horta"),
		task("Dois", 502),
		made("oficina"),
		task("Três", 503),
		made("recados"),
		task("Quatro", 3),
		made("cave funda"),
		post("/tasks/repeat", {
			space_id: MINE,
			title: "Cinco",
			day: DAY,
			time: null,
			tag_ids: [504],
			weekdays: [0],
			until: DAY,
		}),
	]);
});

test("keys typed during a save stay, what was sent leaves with it", async ({
	page,
	request,
}) => {
	const { sent } = await open(page, request);
	const during = async (title: string, type: () => Promise<void>) => {
		const slow = await hold(page, "**/api/tasks");
		await field(page).fill(title);
		await field(page).press("Enter");
		await type();
		slow.release();
		await expect(page.getByText(`Criada: ${title}`)).toBeVisible();
		await page.unroute("**/api/tasks");
	};
	await during("Regar os vasos", () => page.keyboard.type("Levar o vidro"));
	await expect(field(page)).toHaveValue("Levar o vidro");
	await during("Pôr o lixo", async () => {
		await page.keyboard.press("Home");
		await page.keyboard.type("Não ");
	});
	await expect(field(page)).toHaveValue("Não Pôr o lixo");

	const broken = await hold(page, "**/api/tasks", (route) =>
		answer(route, 500, { detail: "Invented" }),
	);
	await field(page).fill("Lavar o chão");
	await field(page).press("Enter");
	await page.keyboard.type(" hoje");
	broken.release();
	await expect(alert(page)).toBeVisible();
	await expect(field(page)).toHaveValue("Lavar o chão hoje");
	expect(await sent()).toHaveLength(2);
});

test('"Opções" waits for a save on its way', async ({ page, request }) => {
	await open(page, request);
	const slow = await hold(page, "**/api/tasks");
	await field(page).fill("Regar os vasos");
	await field(page).press("Enter");
	await expect(options(page)).toHaveAttribute("aria-disabled", "true");
	// Forced: Playwright itself will not tap what says it is disabled.
	await options(page).click({ force: true });
	await options(page).press("Enter");
	await options(page).press(" ");
	await expect(options(page)).toBeFocused();
	await expect(sheet(page)).toHaveCount(0);
	slow.release();
	await expect(page.getByText("Criada: Regar os vasos")).toBeVisible();
	await options(page).press("Enter");
	await expect(sheet(page)).toBeVisible();
});

const LOST = "Não consegui criar a tarefa. O título ficou no campo.";
/** Waits for the page itself: a click comes back before the old one is gone. */
async function goTo(page: Page, name: "Hoje" | "Perfil") {
	await page.getByRole("link", { name }).click();
	await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
}
const failing = (page: Page) =>
	hold(page, "**/api/tasks", (route) =>
		answer(route, 500, { detail: "Invented" }),
	);

test("a save that fails out of sight gives the title back until saved or changed", async ({
	page,
	request,
}) => {
	const { sent } = await open(page, request);

	// Enter, and the failure arrives while on Perfil.
	let broken = await failing(page);
	await field(page).fill("Regar os vasos");
	await field(page).press("Enter");
	await expect.poll(broken.count).toBe(1);
	await goTo(page, "Perfil");
	const failed = page.waitForResponse("**/api/tasks");
	broken.release();
	await (await failed).finished();
	await goTo(page, "Hoje");
	await expect(alert(page)).toHaveText(LOST);
	await expect(field(page)).toHaveValue("Regar os vasos");
	await page.unroute("**/api/tasks");
	await field(page).press("Enter");
	await expect(list(page)).toContainText("Regar os vasos");
	await expect(field(page)).toHaveValue("");
	await expect(alert(page)).toHaveCount(0);
	// Saved: it does not come back.
	await goTo(page, "Perfil");
	await goTo(page, "Hoje");
	await expect(field(page)).toHaveValue("");

	// A sheet closed during its save, and the failure arrives back on Hoje.
	broken = await failing(page);
	await openSheet(page, "Levar o carro");
	await create(page).click();
	await page.keyboard.press("Escape");
	await expect(sheet(page)).toHaveCount(0);
	await goTo(page, "Perfil");
	await goTo(page, "Hoje");
	await expect(page.getByText("A carregar…")).toBeVisible();
	broken.release();
	await expect(alert(page)).toHaveText(LOST);
	await expect(field(page)).toHaveValue("Levar o carro");

	// Left as it is, it comes back on every visit.
	await goTo(page, "Perfil");
	await goTo(page, "Hoje");
	await expect(field(page)).toHaveValue("Levar o carro");
	await expect(alert(page)).toHaveText(LOST);

	// Changed by hand: a later visit starts empty.
	await field(page).fill("Levar a bicicleta");
	await goTo(page, "Perfil");
	await goTo(page, "Hoje");
	await expect(field(page)).toHaveValue("");
	await expect(alert(page)).toHaveCount(0);
	expect(await sent()).toEqual([plain("Regar os vasos")]);
});

test("a title cleared during its save comes back, one deleted after does not", async ({
	page,
	request,
}) => {
	await open(page, request);
	const broken = await failing(page);
	await field(page).fill("Regar os vasos");
	await field(page).press("Enter");
	await expect.poll(broken.count).toBe(1);
	await field(page).fill("");
	await goTo(page, "Perfil");
	broken.release();
	await goTo(page, "Hoje");
	await expect(field(page)).toHaveValue("Regar os vasos");
	await expect(alert(page)).toHaveText(LOST);

	await field(page).fill("");
	await goTo(page, "Perfil");
	await goTo(page, "Hoje");
	await expect(field(page)).toHaveValue("");
	await expect(alert(page)).toHaveCount(0);
});

for (const from of ["the field", "the sheet"]) {
	test(`a 401 from ${from} keeps the title for the next sign in`, async ({
		page,
		request,
	}) => {
		const { sent } = await open(page, request);
		await page.route("**/api/tasks", (route) =>
			answer(route, 401, { detail: "Invented" }),
		);
		if (from === "the field") {
			await field(page).fill("Regar os vasos");
			await field(page).press("Enter");
		} else {
			await openSheet(page, "Regar os vasos");
			await create(page).click();
		}
		await expect(alert(page)).toHaveText(ENDED);
		await page.unroute("**/api/tasks");
		await submit(page);
		await expect(field(page)).toHaveValue("Regar os vasos");
		await expect(alert(page)).toHaveText(LOST);
		await field(page).press("Enter");
		await expect(list(page)).toContainText("Regar os vasos");
		expect(await sent()).toEqual([plain("Regar os vasos")]);
	});
}

test("the title waits for a day that loads", async ({ page, request }) => {
	await open(page, request);
	const broken = await failing(page);
	await field(page).fill("Regar os vasos");
	await field(page).press("Enter");
	await expect.poll(broken.count).toBe(1);
	await goTo(page, "Perfil");
	await page.route("**/api/today", (route) =>
		answer(route, 502, { detail: "Invented" }),
	);
	broken.release();
	await goTo(page, "Hoje");
	// Alone: nothing says yet that the title is in a field that is not there.
	await expect(alert(page)).toHaveText("Não consegui carregar o dia.");
	await page.unroute("**/api/today");
	await page.getByRole("button", { name: "Tentar outra vez" }).click();
	await expect(field(page)).toHaveValue("Regar os vasos");
	await expect(alert(page)).toHaveText(LOST);
});

test("nobody else who signs in sees a title that was not saved", async ({
	page,
	request,
}) => {
	await open(page, request);
	const broken = await failing(page);
	await field(page).fill("Regar os vasos");
	await field(page).press("Enter");
	await expect.poll(broken.count).toBe(1);
	await goTo(page, "Perfil");
	const failed = page.waitForResponse("**/api/tasks");
	broken.release();
	await (await failed).finished();
	// Gone with a reload: this proves there was none.
	await page.evaluate(() => Object.assign(window, { sameLoad: true }));
	await page.getByRole("button", { name: "Sair" }).click();
	await submit(page, OTHER);
	// Signing in comes back to Perfil or to Hoje.
	await goTo(page, "Hoje");
	await expect(list(page)).toContainText("Nada para hoje.");
	await expect(field(page)).toHaveValue("");
	await expect(alert(page)).toHaveCount(0);
	expect(await page.evaluate(() => "sameLoad" in window)).toBe(true);
});

test("past midnight an open sheet follows today, unless a day was chosen", async ({
	page,
	request,
}) => {
	const { sent, turn } = await open(page, request, {}, `${DAY}T23:59:50Z`);
	const main = page.locator("main");
	const slowly = { timeout: 10_000 };
	await openSheet(page, "Regar os vasos");
	await turn("2027-01-05T00:00:05Z");
	await expect(dayField(page)).toHaveValue("2027-01-05", slowly);
	await create(page).click();
	await expect(sheet(page)).toHaveCount(0);
	await expect
		.poll(async () => (await sent()).map((one) => one.body))
		.toMatchObject([{ day: "2027-01-05" }]);

	await openSheet(page, "Levar o carro");
	await dayField(page).fill("2027-01-08");
	await turn("2027-01-05T23:59:50Z");
	await turn("2027-01-06T00:00:05Z");
	await expect(main).toContainText("quarta, 6 de janeiro", slowly);
	await expect(dayField(page)).toHaveValue("2027-01-08");
	await create(page).click();
	await expect(sheet(page)).toHaveCount(0);
	await expect
		.poll(async () => (await sent()).map((one) => one.body))
		.toMatchObject([{ day: "2027-01-08" }]);
});
