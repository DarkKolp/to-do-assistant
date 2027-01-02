import { type FormEvent, useEffect, useRef, useState } from "react";
import { ApiError, api, ok, type Schemas } from "../lib/api";
import { Icon } from "./icons";
import { useAccount } from "./session";
import {
	focus,
	isDay,
	Picker,
	reveal,
	Tags,
	WEEKDAYS,
	Weekdays,
	weekdayOf,
	wrongRepeat,
} from "./task-sheet";
import styles from "./task-sheet.module.css";
import {
	type Act,
	addDays,
	createTag,
	dayName,
	hour,
	longDate,
	settled,
	weekday,
} from "./today-data";
import ui from "./ui.module.css";

type Task = Schemas["TaskOut"];
type Repetition = Schemas["Repetition"];
type Scope = "one" | "following";

const GONE =
	"Já foi apagada ou trocada noutro sítio, ou deixaste de ter acesso. Fecha e vê a lista.";

const joined = new Intl.ListFormat("pt-PT");
const ids = (list: number[]) => [...list].sort((a, b) => a - b).join();

/** The days a repetition falls on, from the week of the open task. */
function Days({
	from,
	until,
	weekdays,
	stays,
}: {
	from: string;
	until: string;
	weekdays: number[];
	/** A done one, or one moved by hand, is not deleted by other days. */
	stays: boolean;
}) {
	const start = addDays(from, -weekdayOf(from));
	const weeks = Math.ceil(
		((Date.parse(until) - Date.parse(start)) / 86_400_000 + 1) / 7,
	);
	const days = Array.from({ length: weeks * 7 }, (_, at) => addDays(start, at));
	const chosen = new Set(weekdays);
	const falls = (day: string) => chosen.has(weekdayOf(day));
	const more = days.filter((d) => d > from && d <= until && falls(d)).length;
	const times = `${more} ${more === 1 ? "vez" : "vezes"}`;
	return (
		<>
			<div className={styles.days} aria-hidden="true">
				{days.slice(0, 35).map((day) => {
					const on = falls(day) && day <= until;
					const kind =
						day === from ? styles.here : day < from ? styles.was : styles.set;
					return (
						<span
							key={day}
							className={on ? `${styles.line} ${kind}` : undefined}
						>
							<b>{Number(day.slice(8))}</b>
						</span>
					);
				})}
			</div>
			<p className={ui.mut}>
				{falls(from)
					? `esta e mais ${times}`
					: `${times} depois desta${stays ? "" : ", que sai"}`}
				{weeks > 5 ? ", aqui só as primeiras 5 semanas" : ""}
			</p>
		</>
	);
}

/**
 * An existing task. Keep the task that was tapped while it is open: saving a
 * repetition gives the copies new ids.
 */
export function TaskEdit({
	task,
	today,
	act,
	onClose,
}: {
	task: Task;
	today: string;
	act: Act;
	onClose: () => void;
}) {
	const { spaces } = useAccount();
	const dialog = useRef<HTMLDialogElement>(null);
	const what = useRef<HTMLInputElement>(null);
	// What the API has: a save that stops half way moves it on, id included.
	const [saved, setSaved] = useState(task);
	const [title, setTitle] = useState(task.title);
	const [day, setDay] = useState(task.day);
	const [time, setTime] = useState(task.time?.slice(0, 5) ?? "");
	const [tags, setTags] = useState(task.tags);
	const [newTag, setNewTag] = useState("");
	const [repetition, setRepetition] = useState<Repetition | "failed">();
	const [weekdays, setWeekdays] = useState<number[]>([]);
	const [until, setUntil] = useState("");
	const [scope, setScope] = useState<Scope>("following");
	/** Undefined until "Apagar" is first tapped. */
	const [asking, setAsking] = useState<boolean>();
	const [sending, setSending] = useState(false);
	const [failed, setFailed] = useState(false);
	const [error, setError] = useState("");

	const series = task.series_id !== null;
	const reach: Scope = series ? scope : "one";
	const space = spaces.find((one) => one.id === task.space_id);
	const loaded = typeof repetition === "object" ? repetition : undefined;

	useEffect(() => {
		dialog.current?.showModal();
		if (!series) return;
		// Asked before a save ends, the answer would not have it.
		settled()
			.then(() =>
				ok(
					api.GET("/tasks/{task_id}/repetition", {
						params: { path: { task_id: task.id } },
					}),
				),
			)
			.then(
				(answer) => {
					setRepetition(answer);
					setWeekdays(answer.weekdays);
					setUntil(answer.until);
				},
				(caught) => {
					setRepetition("failed");
					if (caught instanceof ApiError && caught.status === 404)
						setError(GONE);
				},
			);
	}, [task.id, series]);

	/** One turn in the save queue. The sheet closes when all of it is saved. */
	function run(
		work: () => Promise<void>,
		success: string,
		wrong: string,
		/** What was saved before it failed. */
		half: () => string = () => "",
	) {
		setSending(true);
		setError("");
		let said = success;
		act(
			(all) => all,
			async () => {
				try {
					await work();
					dialog.current?.close();
				} catch (caught) {
					const part = half();
					const why =
						caught instanceof ApiError && caught.status === 404
							? GONE
							: part
								? "Tenta outra vez."
								: wrong;
					const text = part ? `${part} ${why}` : why;
					if (dialog.current?.open) {
						said = "";
						setFailed(true);
						setError(text);
					} else if (part) said = text;
					// The sheet is gone and nothing was saved: the page says it.
					else throw caught;
				} finally {
					setSending(false);
				}
			},
			() => said,
		);
	}

	const patch = async (
		task_id: number,
		body: Schemas["TaskUpdate"],
		reach: Scope,
	) =>
		setSaved(
			await ok(
				api.PATCH("/tasks/{task_id}", {
					params: { path: { task_id }, query: { scope: reach } },
					body,
				}),
			),
		);

	function submit(event: FormEvent) {
		event.preventDefault();
		if (sending || asking) return;
		const name = title.trim();
		const tag = newTag.trim();
		const repeats =
			!!loaded &&
			(ids(weekdays) !== ids(loaded.weekdays) || until !== loaded.until);
		const fields: Schemas["TaskUpdate"] = {};
		if (name !== saved.title) fields.title = name;
		if (time !== (saved.time?.slice(0, 5) ?? "")) fields.time = time || null;
		const tagged =
			!!tag || ids(tags.map((t) => t.id)) !== ids(saved.tags.map((t) => t.id));
		const shared = tagged || Object.keys(fields).length > 0;
		const moved = day !== saved.day;
		// With a new repetition, what is of this one alone goes to its new copy.
		const alone = moved || (reach === "one" && shared);

		let problem = name ? "" : "Escreve o que tens de fazer.";
		if (!problem && repeats) {
			problem = !weekdays.length
				? "Sem nenhum dia não há repetição. Para acabar com ela, apaga «esta e as seguintes»."
				: wrongRepeat(saved.day, until, weekdays);
			if (!problem && !saved.done && !weekdays.includes(weekdayOf(saved.day))) {
				const name = weekday(saved.day);
				// Moved by hand to a day that is not of the repetition: the API would delete it.
				if (!loaded.weekdays.includes(weekdayOf(saved.day)))
					problem = `Esta passou para ${name}, fora dos dias da repetição, e seria apagada. Junta ${name} aos dias, ou muda a repetição noutra das cópias.`;
				else if (alone)
					problem = `Deixa ${name} nos dias escolhidos: sem esse dia, perdia-se o que mudaste só nesta.`;
			}
		}
		setFailed(false);
		setError(problem);
		if (!name) what.current?.focus();
		if (problem) return;
		if (!shared && !moved && !repeats) return dialog.current?.close();

		let half = "";
		run(
			async () => {
				if (tag) {
					const made = await createTag(saved.space_id, tag);
					fields.tag_ids = [...new Set([...tags.map((t) => t.id), made.id])];
				} else if (tagged) fields.tag_ids = tags.map((t) => t.id);
				const move = moved ? { day } : {};
				if (!repeats) return patch(saved.id, { ...fields, ...move }, reach);

				// For the following ones too: first, so that the new copies are born with it.
				if (reach === "following" && shared) {
					await patch(saved.id, fields, reach);
					half =
						"Guardei o que mudaste nesta e nas seguintes, mas não a repetição.";
				}
				const made = await ok(
					api.PUT("/tasks/{task_id}/repetition", {
						params: { path: { task_id: saved.id } },
						body: { weekdays, until },
					}),
				);
				// A done one is not replaced: it keeps its id.
				const id = made.find((one) => one.day === saved.day)?.id ?? saved.id;
				setRepetition({ weekdays, until });
				setSaved((old) => ({ ...old, id }));
				half = "Guardei a repetição, mas não o que mudaste só nesta.";
				const late = reach === "one" ? { ...fields, ...move } : move;
				if (Object.keys(late).length) await patch(id, late, "one");
			},
			`Guardada: ${name}`,
			"Não deu para guardar. O que escreveste continua aqui.",
			() => half,
		);
	}

	function remove() {
		run(
			async () => {
				await ok(
					api.DELETE("/tasks/{task_id}", {
						params: { path: { task_id: saved.id }, query: { scope: reach } },
					}),
				);
			},
			`Apagada: ${saved.title}`,
			"Não deu para apagar. Tenta outra vez.",
		);
	}

	const which = !series
		? ""
		: reach === "one"
			? " só esta"
			: " esta e as seguintes";

	return (
		<dialog
			ref={dialog}
			className={styles.sheet}
			aria-labelledby="edit-title"
			onClose={onClose}
		>
			<form
				className={styles.form}
				onSubmit={submit}
				onChange={() => setError("")}
				noValidate
			>
				<div className={styles.head}>
					<div>
						<h2 id="edit-title">{series ? "Tarefa repetida" : "Tarefa"}</h2>
						<p className={ui.mut}>
							{series ? "a de " : ""}
							{longDate(task.day)}
							{task.done ? ", já feita" : ""}
						</p>
					</div>
					<button
						type="button"
						className={`${ui.btn} ${ui.quiet} ${styles.close}`}
						aria-label="Fechar sem guardar"
						onClick={() => dialog.current?.close()}
					>
						<Icon name="close" />
					</button>
				</div>
				{/* Typed while it saves, it would go with the sheet unsaved. */}
				<div className={styles.form} inert={sending}>
					<label className={styles.field}>
						<span className={styles.label}>Título</span>
						<input
							ref={what}
							className={styles.what}
							autoComplete="off"
							enterKeyHint="done"
							value={title}
							onChange={(event) => setTitle(event.target.value)}
						/>
					</label>
					<div className={styles.two}>
						<div className={styles.field}>
							<span className={styles.label} aria-hidden="true">
								{series ? "Dia, só desta" : "Dia"}
							</span>
							<Picker
								icon="calendar"
								type="date"
								aria-label={series ? "Dia, só desta" : "Dia"}
								text={dayName(day, today)}
								value={day}
								onChange={(event) => {
									if (isDay(event.target.value)) setDay(event.target.value);
								}}
							/>
						</div>
						<div className={styles.field}>
							<span className={styles.label} aria-hidden="true">
								Hora, se tiver
							</span>
							<Picker
								icon="clock"
								type="time"
								aria-label="Hora, se tiver"
								text={time ? hour(time) : "sem hora"}
								value={time}
								onChange={(event) => setTime(event.target.value)}
							/>
						</div>
					</div>
					{space && spaces.length > 1 ? (
						<div className={styles.field}>
							<p className={styles.label}>
								<span>Espaço</span>
								<span>escolhe-se ao criar</span>
							</p>
							<p
								className={`${styles.locked} ${space.kind === "shared" ? styles.shared : ""}`}
							>
								<Icon name={space.kind === "shared" ? "people" : "user"} />
								{space.name}
								<Icon name="lock" />
							</p>
						</div>
					) : null}
					<Tags
						space={task.space_id}
						label={space ? `Tags de ${space.name}` : "Tags"}
						has={task.tags}
						chosen={tags}
						onChange={(next) => {
							setError("");
							setTags(next);
						}}
						name={newTag}
						onName={setNewTag}
					/>
					{!series ? null : loaded ? (
						<>
							<div className={styles.field}>
								<p className={styles.label}>
									<span>Mudar os dias</span>
									<b>
										{joined.format(
											weekdays.map((at) => `${WEEKDAYS[at].toLowerCase()}s`),
										) || "nenhum dia"}
									</b>
								</p>
								<Weekdays
									chosen={weekdays}
									onChange={(next) => {
										setError("");
										setWeekdays(next);
									}}
								/>
								{wrongRepeat(saved.day, until, weekdays) ||
								!weekdays.length ? null : (
									<Days
										from={saved.day}
										until={until}
										weekdays={weekdays}
										stays={
											saved.done ||
											!loaded.weekdays.includes(weekdayOf(saved.day))
										}
									/>
								)}
							</div>
							<div className={styles.field}>
								<span className={styles.label} aria-hidden="true">
									Até
								</span>
								<div className={styles.end}>
									<Picker
										icon="calendar"
										type="date"
										aria-label="Até"
										text={until ? dayName(until, today) : "até que dia?"}
										min={saved.day}
										value={until}
										onChange={(event) => {
											const { value } = event.target;
											if (!value || isDay(value)) setUntil(value);
										}}
									/>
									<button
										type="button"
										className={styles.longer}
										onClick={() => {
											setError("");
											setUntil(addDays(until || loaded.until, 28));
										}}
									>
										Prolongar 4 semanas
									</button>
								</div>
								<p className={ui.mut}>
									Os dias e o último dia mudam desta em diante: as seguintes por
									fazer são trocadas por cópias desta e as feitas ficam.
								</p>
							</div>
						</>
					) : (
						<p role="status" className={ui.mut}>
							{repetition
								? "A repetição não carregou. Podes mudar e guardar o resto."
								: "A carregar a repetição…"}
						</p>
					)}
				</div>
				<div className={`${styles.form} ${styles.bottom}`}>
					{series ? (
						<div className={styles.field}>
							<span className={styles.label} aria-hidden="true">
								Guardar ou apagar
							</span>
							<fieldset className={styles.scope} aria-label="Guardar ou apagar">
								{(["one", "following"] as const).map((one) => (
									<button
										key={one}
										type="button"
										aria-pressed={scope === one}
										onClick={() => {
											setError("");
											setScope(one);
										}}
									>
										{one === "one" ? "Só esta" : "Esta e as seguintes"}
									</button>
								))}
							</fieldset>
						</div>
					) : null}
					{error ? (
						<p ref={reveal} role="alert" className={`${ui.notice} ${ui.error}`}>
							<Icon name="warning" />
							<span>{error}</span>
						</p>
					) : null}
					{asking ? (
						<div key="ask" className={`${styles.foot} ${styles.ask}`}>
							<p id="edit-ask" ref={reveal}>
								{series
									? `Apagar${which}, ${reach === "one" ? "a" : "a partir"} de ${dayName(saved.day, today)}?`
									: `Apagar «${saved.title}»?`}
								{reach === "following"
									? " As seguintes já feitas também são apagadas."
									: ""}
							</p>
							<button
								ref={focus}
								type="button"
								className={`${ui.btn} ${ui.quiet}`}
								aria-describedby="edit-ask"
								onClick={() => setAsking(false)}
							>
								Não apagar
							</button>
							<button
								type="button"
								className={`${ui.btn} ${styles.danger} ${styles.grow}`}
								disabled={sending}
								onClick={remove}
							>
								{sending ? "A apagar…" : `Apagar${which}`}
							</button>
						</div>
					) : (
						<div key="foot" className={styles.foot}>
							<button
								ref={asking === false ? focus : undefined}
								type="button"
								className={`${ui.btn} ${styles.danger}`}
								disabled={sending}
								onClick={() => {
									setError("");
									setAsking(true);
								}}
							>
								Apagar
							</button>
							<button
								type="submit"
								className={`${ui.btn} ${styles.grow}`}
								disabled={sending}
							>
								{sending
									? "A guardar…"
									: failed && error
										? "Guardar outra vez"
										: "Guardar"}
							</button>
						</div>
					)}
				</div>
			</form>
		</dialog>
	);
}
