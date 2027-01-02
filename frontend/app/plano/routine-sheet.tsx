import { type FormEvent, useEffect, useRef, useState } from "react";
import { ApiError, api, ok } from "../../lib/api";
import { Icon } from "../icons";
import { useAccount } from "../session";
import { Picker } from "../task-sheet";
import sheet from "../task-sheet.module.css";
import { addDays, dayName, type Routine, weekday } from "../today-data";
import ui from "../ui.module.css";
import styles from "./routines.module.css";
import type { Draft } from "./routines-data";

const WEEKDAYS = [
	"Segunda",
	"Terça",
	"Quarta",
	"Quinta",
	"Sexta",
	"Sábado",
	"Domingo",
];
const list = new Intl.ListFormat("pt-PT");

// Stable, so each runs once: when its element appears.
const focus = (element: HTMLElement | null) => element?.focus();
const reveal = (element: HTMLElement | null) =>
	element?.scrollIntoView({ block: "nearest" });

const whole = (value: string) => {
	const n = Number(value);
	return Number.isInteger(n) && n >= 1 && n <= 10_000 ? n : undefined;
};

/** What is wrong with the repetition of the steps, or nothing. 0 is Monday. */
function wrongDays(today: string, until: string, weekdays: number[]) {
	if (!weekdays.length) return "Escolhe pelo menos um dia.";
	if (until < today) return "O último dia já passou.";
	const span = (Date.parse(until) - Date.parse(today)) / 86_400_000 + 1;
	if (span > 366) return "A repetição não pode passar de 366 dias.";
	const first = (new Date(today).getUTCDay() + 6) % 7;
	return weekdays.some((day) => (day - first + 7) % 7 < span)
		? ""
		: "Nenhum dos dias escolhidos calha até essa data.";
}

/** A new routine or habit, or the change of one. */
export function RoutineSheet({
	routine,
	habit,
	atStep,
	today,
	initial,
	keep,
	kept,
	sending,
	run,
	forget,
	onClose,
}: {
	/** The one being changed; none for a new one. */
	routine?: Routine;
	habit: boolean;
	/** Opened to add a step. */
	atStep: boolean;
	today: string;
	initial: Draft;
	keep: (draft: Draft) => void;
	/** What is kept now: another sheet may have saved it meanwhile. */
	kept: () => Draft | undefined;
	sending: boolean;
	/** Saves in the app's queue; `said` is read once it is done. */
	run: (send: () => Promise<void>, said: () => string) => void;
	/** Saved: the next sheet starts fresh. */
	forget: () => void;
	onClose: () => void;
}) {
	const { spaces } = useAccount();
	const dialog = useRef<HTMLDialogElement>(null);
	const first = useRef<HTMLInputElement>(null);
	const [draft, setDraft] = useState(initial);
	// A save goes on after the sheet: it reads and writes here, not the state.
	const current = useRef(initial);
	const [added, setAdded] = useState("");
	const [asking, setAsking] = useState(false);
	const until = draft.until ?? addDays(today, 28);
	const exists = !!(routine || draft.made);
	const noun = habit ? "hábito" : "rotina";

	function update(patch: Partial<Draft>) {
		current.current = { ...current.current, ...patch };
		keep(current.current);
		setDraft(current.current);
	}
	const change = (patch: Partial<Draft>) => {
		setAdded("");
		update({ ...patch, error: "" });
	};

	useEffect(() => {
		dialog.current?.showModal();
		first.current?.focus();
	}, []);

	function fail(caught: unknown, text: string) {
		const left = caught instanceof ApiError && caught.status === 404;
		update({
			error: left ? "Já não existe, ou deixaste de ter acesso." : text,
		});
		// With the sheet gone, the messages of the page say it.
		if (!dialog.current?.open) throw caught;
	}

	function finish() {
		forget();
		dialog.current?.close();
	}

	/** `onlyStep`: "Juntar passo", which leaves the rest as it is and stays. */
	function save(onlyStep: boolean) {
		if (sending) return;
		const name = draft.name.trim();
		const title = draft.title.trim();
		const steps = title ? [...draft.steps, title] : draft.steps;
		const target = whole(draft.target);
		const step = whole(draft.step || "1");
		const problem =
			onlyStep && !steps.length
				? "Escreve o passo."
				: !onlyStep && !name
					? `Dá um nome ${habit ? "ao hábito" : "à rotina"}.`
					: habit && !(target && step)
						? "A meta e o que se soma de cada vez são números de 1 a 10 000."
						: steps.length
							? wrongDays(
									today,
									until,
									draft.period === "day"
										? draft.weekdays
										: [0, 1, 2, 3, 4, 5, 6],
								)
							: "";
		if (problem) return update({ error: problem });
		setAdded("");
		update({ steps, title: "", error: "" });
		const fields = habit
			? { name, target, unit: draft.unit.trim() || null, step: step ?? 1 }
			: { name };
		let said = "";
		run(
			async () => {
				// Sent twice, from a sheet opened again during the save: it is made already.
				if (!routine && !kept()) return finish();
				let id = routine?.id ?? kept()?.made;
				try {
					if (!id) {
						const { space, period } = current.current;
						const body = { space_id: space, period, step: 1, ...fields };
						id = (await ok(api.POST("/routines", { body }))).id;
						update({ made: id });
					} else if (!onlyStep) {
						await ok(
							api.PATCH("/routines/{routine_id}", {
								params: { path: { routine_id: id } },
								body: fields,
							}),
						);
					}
				} catch (caught) {
					return fail(caught, "Não consegui guardar. Tenta outra vez.");
				}
				try {
					// In order, each leaving the list once saved: a retry adds the rest.
					for (const one of steps) {
						await ok(
							api.POST("/routines/{routine_id}/steps", {
								params: { path: { routine_id: id } },
								body: {
									title: one,
									day: today,
									until,
									weekdays:
										draft.period === "day" && draft.weekdays.length < 7
											? draft.weekdays
											: null,
								},
							}),
						);
						const rest = [...current.current.steps];
						rest.splice(rest.indexOf(one), 1);
						update({ steps: rest });
					}
				} catch (caught) {
					const text = `A rotina está guardada, mas não consegui juntar: ${list.format(current.current.steps)}. Tenta outra vez.`;
					// With the sheet gone, the page says this, and not that nothing was saved.
					if (dialog.current?.open) return fail(caught, text);
					update({ error: text });
					said = text;
					return;
				}
				if (onlyStep) {
					said = `Passo juntado até ${dayName(until, today)}: ${list.format(steps)}`;
					setAdded(said);
				} else {
					said = `${routine ? "Guardado" : "Criado"}: ${name}`;
					finish();
				}
			},
			() => said,
		);
	}

	function remove() {
		if (sending || !routine) return;
		let said = "";
		run(
			async () => {
				try {
					await ok(
						api.DELETE("/routines/{routine_id}", {
							params: { path: { routine_id: routine.id } },
						}),
					);
				} catch (caught) {
					return fail(caught, "Não consegui apagar. Tenta outra vez.");
				}
				said = `Apagado: ${routine.name}`;
				finish();
			},
			() => said,
		);
	}

	function addToList() {
		const title = draft.title.trim();
		if (title) change({ steps: [...draft.steps, title], title: "" });
	}

	function submit(event: FormEvent) {
		event.preventDefault();
		save(false);
	}

	const choice = (
		label: string,
		options: { value: string | number; text: string }[],
		value: string | number,
		pick: (value: string | number) => void,
	) => (
		<div className={sheet.row}>
			<span className={sheet.name} aria-hidden="true">
				{label}
			</span>
			<fieldset className={sheet.spaces} aria-label={label}>
				{options.map((one) => (
					<button
						key={one.value}
						type="button"
						aria-pressed={one.value === value}
						onClick={() => pick(one.value)}
					>
						{one.text}
					</button>
				))}
			</fieldset>
		</div>
	);

	const field = (
		label: string,
		key: "name" | "target" | "unit" | "step",
		placeholder: string,
		max: number,
	) => (
		<label className={styles.field}>
			{label}
			<input
				ref={key === "name" && !atStep ? first : undefined}
				value={draft[key]}
				placeholder={placeholder}
				maxLength={max}
				inputMode={key === "target" || key === "step" ? "numeric" : undefined}
				autoComplete="off"
				onChange={(event) => change({ [key]: event.target.value })}
			/>
		</label>
	);

	return (
		<dialog
			ref={dialog}
			className={sheet.sheet}
			aria-labelledby="routine-sheet-title"
			onClose={onClose}
		>
			<form className={sheet.form} onSubmit={submit} noValidate>
				<div className={sheet.head}>
					<h2 id="routine-sheet-title">
						{routine ? `Mudar ${noun}` : `${habit ? "Novo" : "Nova"} ${noun}`}
					</h2>
					<button
						type="button"
						className={`${ui.btn} ${ui.quiet} ${sheet.close}`}
						aria-label="Fechar"
						onClick={() => dialog.current?.close()}
					>
						<Icon name="close" />
					</button>
				</div>
				{field("Nome", "name", habit ? "Flexões" : "Rotina da noite", 80)}
				{habit ? (
					<div className={styles.three}>
						{field("Meta por dia", "target", "30", 5)}
						{field("Unidade", "unit", "vezes", 20)}
						{field("De cada vez", "step", "1", 5)}
					</div>
				) : null}
				{exists ? (
					<p className={ui.mut}>
						{habit ? "" : draft.period === "week" ? "Semanal, " : "Diária, "}
						{spaces.find((one) => one.id === draft.space)?.name}. Escolhe-se ao
						criar.
					</p>
				) : null}
				<div className={sheet.options} hidden={exists}>
					{habit
						? null
						: choice(
								"Período",
								[
									{ value: "day", text: "Dia" },
									{ value: "week", text: "Semana" },
								],
								draft.period,
								(period) => change({ period: period as Draft["period"] }),
							)}
					{spaces.length > 1
						? choice(
								"Espaço",
								spaces.map((one) => ({ value: one.id, text: one.name })),
								draft.space,
								(space) => change({ space: space as number }),
							)
						: null}
				</div>
				{habit ? null : (
					<>
						{draft.steps.length > 0 ? (
							<ul aria-label="Passos por juntar">
								{draft.steps.map((title, index) => (
									// The same title may be there twice.
									// biome-ignore lint/suspicious/noArrayIndexKey: no other id
									<li key={`${index} ${title}`} className={ui.row}>
										<div className={ui.tx}>
											<b>{title}</b>
										</div>
										<button
											type="button"
											className={`${ui.btn} ${ui.quiet}`}
											aria-label={`Tirar: ${title}`}
											disabled={sending}
											onClick={() =>
												change({ steps: draft.steps.toSpliced(index, 1) })
											}
										>
											<Icon name="close" />
										</button>
									</li>
								))}
							</ul>
						) : null}
						<label className={styles.field}>
							Novo passo
							<input
								ref={atStep ? first : undefined}
								value={draft.title}
								maxLength={200}
								autoComplete="off"
								enterKeyHint="done"
								onChange={(event) => change({ title: event.target.value })}
								onKeyDown={(event) => {
									if (event.key !== "Enter") return;
									// Enter here is for the step, not for the sheet.
									event.preventDefault();
									if (routine) save(true);
									else addToList();
								}}
							/>
						</label>
						{draft.period === "day" ? (
							<fieldset
								className={sheet.weekdays}
								aria-label="Dias em que se repete"
							>
								{WEEKDAYS.map((name, index) => (
									<button
										key={name}
										type="button"
										aria-label={name}
										aria-pressed={draft.weekdays.includes(index)}
										onClick={() =>
											change({
												weekdays: draft.weekdays.includes(index)
													? draft.weekdays.filter((one) => one !== index)
													: [...draft.weekdays, index].sort(),
											})
										}
									>
										{name[0].toLowerCase()}
									</button>
								))}
							</fieldset>
						) : (
							<p className={ui.mut}>
								Uma vez por semana, no dia de hoje ({weekday(today)}).
							</p>
						)}
						<div className={sheet.two}>
							<Picker
								icon="calendar"
								type="date"
								aria-label="Repetir até"
								text={`até ${dayName(until, today)}`}
								min={today}
								max={addDays(today, 365)}
								value={until}
								onChange={(event) => {
									const { value } = event.target;
									if (value.length === 10) change({ until: value });
								}}
							/>
							<button
								type="button"
								className={`${ui.btn} ${ui.quiet}`}
								disabled={sending}
								onClick={() => (routine ? save(true) : addToList())}
							>
								{routine ? "Juntar passo" : "Outro passo"}
							</button>
						</div>
					</>
				)}
				<p role="status" className={ui.mut}>
					{added}
				</p>
				{draft.error ? (
					<p ref={reveal} role="alert" className={`${ui.notice} ${ui.error}`}>
						<Icon name="warning" />
						<span>{draft.error}</span>
					</p>
				) : null}
				{asking ? (
					<div className={styles.confirm}>
						<p>
							{habit
								? "Apagar o hábito apaga também as suas contagens."
								: "Apagar a rotina apaga também os seus passos e as suas contagens."}{" "}
							Não dá para anular.
						</p>
						<div className={sheet.two}>
							<button
								type="button"
								// The safe answer has the focus.
								ref={focus}
								className={`${ui.btn} ${ui.quiet}`}
								onClick={() => setAsking(false)}
							>
								Não apagar
							</button>
							<button
								type="button"
								className={`${ui.btn} ${styles.danger}`}
								disabled={sending}
								onClick={remove}
							>
								Sim, apagar
							</button>
						</div>
					</div>
				) : (
					<div className={sheet.foot}>
						{routine ? (
							<button
								type="button"
								className={`${ui.btn} ${styles.danger}`}
								onClick={() => setAsking(true)}
							>
								Apagar {noun}
							</button>
						) : (
							<span />
						)}
						<button type="submit" className={ui.btn} disabled={sending}>
							{sending
								? "A guardar…"
								: routine
									? "Guardar"
									: draft.made
										? "Juntar os passos"
										: `Criar ${noun}`}
						</button>
					</div>
				)}
			</form>
		</dialog>
	);
}
