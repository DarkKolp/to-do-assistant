// What the browser tests share: the fake Supabase answers and the login.
import { randomUUID } from "node:crypto";
import {
	type APIRequestContext,
	type BrowserContext,
	expect,
	type Page,
	type Route,
} from "@playwright/test";
import type { Asked, World } from "./fake-api";

// The real supabase-js runs; only the answers from this invented address are faked.
export const SUPABASE = "https://supabase.example";
// The one token the fake API accepts for /spaces without a world of its own.
export const TOKEN = "invented-access-token";
export const STORED = "sb-supabase-auth-token";
export const ENDED = "A sessão acabou. Entra outra vez.";

export function answer(route: Route, status: number, body?: unknown) {
	return route.fulfill({
		status,
		headers: { "access-control-allow-origin": "*" },
		contentType: "application/json",
		body: body === undefined ? "" : JSON.stringify(body),
	});
}

export const user = {
	id: "00000000-0000-4000-8000-000000000001",
	aud: "authenticated",
	email: "rita@example.com",
};

// Answers sign-in, refresh, sign-out and "who am I", and keeps what was asked.
// `now` is the browser's time, when a test has fixed it.
export async function fakeSupabase(
	target: Page | BrowserContext,
	tokenFor: (email?: string) => string = () => TOKEN,
	personFor: (email?: string) => typeof user = () => user,
	now: () => number = Date.now,
) {
	const asked: URL[] = [];
	await target.route(`${SUPABASE}/**`, (route) => {
		const url = new URL(route.request().url());
		asked.push(url);
		if (url.pathname.endsWith("/logout")) return answer(route, 204);
		if (url.pathname.endsWith("/user")) return answer(route, 200, personFor());
		const email = route.request().postDataJSON()?.email;
		return answer(route, 200, {
			access_token: tokenFor(email),
			refresh_token: "invented-refresh-token",
			token_type: "bearer",
			expires_in: 3600,
			expires_at: Math.floor(now() / 1000) + 3600,
			user: personFor(email),
		});
	});
	return asked;
}

export async function submit(page: Page, email = "rita@example.com") {
	await page.getByLabel("Email").fill(email);
	await page.getByLabel("Password").fill("invented-password");
	await page.getByRole("button", { name: "Entrar" }).click();
}

// Next.js keeps an empty alert of its own on every page.
export const alert = (page: Page) =>
	page.getByRole("alert").filter({ hasText: /./ });
export const stored = (page: Page) =>
	page.evaluate((key) => localStorage.getItem(key), STORED);
export const change = (page: Page, values: Record<string, unknown>) =>
	page.evaluate(
		([key, next]) => {
			const session = JSON.parse(localStorage.getItem(key) ?? "{}");
			localStorage.setItem(
				key,
				JSON.stringify({ ...session, ...JSON.parse(next) }),
			);
		},
		[STORED, JSON.stringify(values)],
	);
export const expire = (page: Page, now: () => number = Date.now) =>
	change(page, { expires_at: Math.floor(now() / 1000) - 60 });

/* An invented account for "Plano". */

export const HOME = 1;
export const MINE = 2;
/** A Monday. */
export const DAY = "2027-01-04";

export const task = (
	id: number,
	title: string,
	more: Partial<World["tasks"][number]> = {},
): World["tasks"][number] => ({
	id,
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

/** Seeds a world, signs in to it at `path` and waits for the page's heading. */
export async function openWorld(
	page: Page,
	request: APIRequestContext,
	seed: Partial<World> = {},
	path = "/plano",
	now = `${DAY}T10:00:00Z`,
) {
	const url = `http://127.0.0.1:3101/world/${randomUUID()}`;
	const world: World = {
		day: DAY,
		spaces: [
			{ id: HOME, name: "Casa da Praia", kind: "shared" },
			{ id: MINE, name: "Só minha", kind: "personal" },
		],
		tasks: [],
		ending: [],
		repetitions: {},
		routines: [],
		counts: {},
		...seed,
	};
	await request.post(url, { data: world });
	await page.clock.setFixedTime(now);
	await fakeSupabase(
		page,
		() => `invented-day.${url.split("/").at(-1)}.1`,
		() => user,
		() => Date.parse(now),
	);
	await page.goto(path);
	await submit(page);
	await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
	/** What was sent, without the token. */
	return async () =>
		((await (await request.get(url)).json()) as Asked[]).map(
			({ method, path, body }) => ({ method, path, body }),
		);
}
