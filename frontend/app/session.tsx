"use client";

import {
	isAuthRetryableFetchError,
	type SupabaseClient,
} from "@supabase/supabase-js";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
	createContext,
	type Dispatch,
	type FormEvent,
	type SetStateAction,
	use,
	useEffect,
	useState,
} from "react";
import { ApiError, api, ok, type Schemas } from "../lib/api";
import { getSupabase } from "../lib/auth";
import { Icon, Plumb } from "./icons";
import styles from "./session.module.css";
import ui from "./ui.module.css";

type Account = {
	email: string;
	spaces: Schemas["SpaceOut"][];
	signOut: () => void;
};

const AccountContext = createContext<Account>({
	email: "",
	spaces: [],
	signOut: () => {},
});

export const useAccount = () => use(AccountContext);

type View =
	| { name: "loading" }
	| { name: "form"; error?: string; wrong?: boolean; sending?: boolean }
	| {
			name: "in";
			userId: string;
			email: string;
			spaces: Schemas["SpaceOut"][];
	  }
	| { name: "unreachable" }
	| { name: "unconfigured" };

const ENDED: View = {
	name: "form",
	error: "A sessão acabou. Entra outra vez.",
};

async function load(
	supabase: SupabaseClient,
	setView: Dispatch<SetStateAction<View>>,
) {
	// This load's own view: once anything replaces it, the answer is too late.
	const mine: View = { name: "loading" };
	setView(mine);
	const show = (next: View) => setView((view) => (view === mine ? next : view));
	try {
		const { data, error } = await supabase.auth.getSession();
		if (error) {
			show(isAuthRetryableFetchError(error) ? { name: "unreachable" } : ENDED);
		} else if (!data.session) {
			show({ name: "form" });
		} else {
			const { id: userId, email = "" } = data.session.user;
			const spaces = await ok(api.GET("/spaces"));
			// Another tab may have signed in someone else while this one waited.
			const now = await supabase.auth.getSession();
			if (isAuthRetryableFetchError(now.error)) throw now.error;
			const same = now.data.session?.user.id === userId;
			show(same ? { name: "in", userId, email, spaces } : ENDED);
		}
	} catch (error) {
		// A refused session is ended where every call is made, in lib/api.ts.
		const refused = error instanceof ApiError && error.status === 401;
		show(refused ? ENDED : { name: "unreachable" });
	}
}

/** The gate of every page: the login without a session, the frame and page with one. */
export function Session({ children }: { children: React.ReactNode }) {
	const [view, setView] = useState<View>({ name: "loading" });

	useEffect(() => {
		let mounted = true;
		let unsubscribe: (() => void) | undefined;
		getSupabase().then(
			(supabase) => {
				if (!mounted) return;
				if (!supabase) {
					setView({ name: "unconfigured" });
					return;
				}
				// Subscribed before the stored session is read, so a refused refresh
				// is heard. A form already on screen stays as it is.
				const { data } = supabase.auth.onAuthStateChange((event, session) => {
					if (event === "SIGNED_OUT") {
						setView((view) => (view.name === "form" ? view : ENDED));
					}
					// Tabs share one stored session: someone else may sign in on another.
					// The same person, or a tab coming back, also says SIGNED_IN.
					if (event === "SIGNED_IN") {
						setView((view) =>
							view.name === "in" && view.userId !== session?.user.id
								? ENDED
								: view,
						);
					}
				});
				unsubscribe = () => data.subscription.unsubscribe();
				load(supabase, setView);
			},
			() => {
				if (mounted) setView({ name: "unreachable" });
			},
		);
		return () => {
			mounted = false;
			unsubscribe?.();
		};
	}, []);

	async function signIn(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const fields = new FormData(event.currentTarget);
		setView({ name: "form", sending: true });
		const supabase = await getSupabase();
		if (!supabase) return;
		const { error } = await supabase.auth
			.signInWithPassword({
				email: String(fields.get("email")),
				password: String(fields.get("password")),
			})
			.catch((thrown) => ({ error: thrown }));
		if (error) {
			const wrong = error.code === "invalid_credentials";
			setView({
				name: "form",
				wrong,
				error: wrong
					? "Email ou password errados."
					: "Não consegui entrar. Tenta outra vez.",
			});
			return;
		}
		await load(supabase, setView);
	}

	async function signOut() {
		// The form goes up first, so SIGNED_OUT does not call this an ended session.
		// Disabled meanwhile: removing the session can take a while.
		setView({ name: "form", sending: true });
		try {
			const supabase = await getSupabase();
			await supabase?.auth.signOut({ scope: "local" });
		} finally {
			setView({ name: "form" });
		}
	}

	switch (view.name) {
		case "in":
			return (
				<AccountContext value={{ ...view, signOut }}>
					<Frame>{children}</Frame>
				</AccountContext>
			);
		case "form":
			return <Login view={view} onSubmit={signIn} />;
		default:
			return (
				<main className={styles.wait}>
					<h1>Prumo</h1>
					{view.name === "loading" ? (
						<p role="status">A carregar…</p>
					) : (
						<p role="alert" className={styles.alert}>
							{view.name === "unconfigured"
								? "O login não está configurado na API."
								: "Não consegui ligar ao Prumo."}
						</p>
					)}
					{view.name === "unreachable" ? (
						// A reload, because supabase-js keeps a failed refresh for 60 s.
						<button
							type="button"
							className={ui.btn}
							onClick={() => window.location.reload()}
						>
							Tentar outra vez
						</button>
					) : null}
				</main>
			);
	}
}

function Frame({ children }: { children: React.ReactNode }) {
	const path = usePathname();
	return (
		<div className={styles.frame}>
			<nav className={styles.nav} aria-label="Principal">
				<div className={styles.brand}>
					<Plumb />
					Prumo
				</div>
				<Link href="/" aria-current={path === "/" ? "page" : undefined}>
					<Icon name="today" />
					Hoje
				</Link>
				<Link
					href="/plano"
					aria-current={path === "/plano" ? "page" : undefined}
				>
					<Icon name="calendar" />
					Plano
				</Link>
				<Link
					href="/perfil"
					aria-current={path === "/perfil" ? "page" : undefined}
				>
					<Icon name="user" />
					Perfil
				</Link>
			</nav>
			{children}
		</div>
	);
}

const PARTS = [
	["Tarefas", "o dia por horas, rotinas e hábitos", "var(--hoje)"],
	["Cozinha", "compras, despensa, receitas e ementa", "var(--cozinha)"],
	["Treino", "modelos, séries e pesos", "var(--treino)"],
	["Comida", "calorias e macros de cada dia", "var(--comida)"],
];

function Login({
	view,
	onSubmit,
}: {
	view: Extract<View, { name: "form" }>;
	onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
	const invalid = view.wrong
		? { "aria-invalid": true, "aria-describedby": "login-error" }
		: {};
	return (
		<div className={styles.door}>
			<header className={styles.thread}>
				<ul aria-label="O que há no Prumo">
					{PARTS.map(([name, about, colour]) => (
						<li key={name} style={{ color: colour }}>
							<b>{name}</b>
							<span>{about}</span>
						</li>
					))}
				</ul>
				<Plumb className={styles.bob} />
				<div className={styles.word}>
					<h1>Prumo</h1>
					<p>O dia, a casa e o corpo no mesmo fio.</p>
				</div>
			</header>
			<main className={styles.gate}>
				<h2>Entrar</h2>
				<form className={styles.form} onSubmit={onSubmit}>
					{view.error ? (
						<p
							role="alert"
							id="login-error"
							className={`${ui.notice} ${ui.error}`}
						>
							<Icon name="warning" />
							<span>{view.error}</span>
						</p>
					) : null}
					<label>
						Email
						<input
							name="email"
							type="email"
							autoComplete="email"
							required
							{...invalid}
						/>
					</label>
					<label>
						Password
						<input
							name="password"
							type="password"
							autoComplete="current-password"
							required
							{...invalid}
						/>
					</label>
					<button type="submit" className={ui.btn} disabled={view.sending}>
						Entrar
					</button>
				</form>
			</main>
		</div>
	);
}
