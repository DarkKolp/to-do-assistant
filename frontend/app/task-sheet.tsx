import {
	type Dispatch,
	type FormEvent,
	type InputHTMLAttributes,
	type SetStateAction,
	useEffect,
	useRef,
	useState,
} from "react";
import { ApiError, api, ok, type Schemas } from "../lib/api";
import { Icon } from "./icons";
import { useAccount } from "./session";
import styles from "./task-sheet.module.css";
import { createTag, type Draft, dayName, hour, ownSpace } from "./today-data";
import ui from "./ui.module.css";

type Tag = Schemas["TagOut"];

/** Sends the draft. A sheet passes what it wants to hear back. */
export type Create = (
	draft: Draft,
	sheet?: {
		/** Answers whether the sheet was still there. */
		done: () => boolean;
		/** False when the sheet is gone and someone else has to say it. */
		failed: (error: unknown) => boolean;
	},
) => void;

export const WEEKDAYS = [
	"Segunda",
	"Terça",
	"Quarta",
	"Quinta",
	"Sexta",
	"Sábado",
	"Domingo",
];
export const short = (weekday: number) =>
	WEEKDAYS[weekday].slice(0, 3).toLowerCase();

const left = (error: unknown) =>
	error instanceof ApiError && error.status === 404;

// Stable, so each runs once: when its element appears.
export const focus = (element: HTMLElement | null) => element?.focus();
export const reveal = (element: HTMLElement | null) =>
	element?.scrollIntoView({ block: "nearest" });

/** 0 is Monday. */
export const weekdayOf = (day: string) => (new Date(day).getUTCDay() + 6) % 7;

/** What is wrong with the repetition asked for, or nothing. */
export function wrongRepeat(day: string, until: string, weekdays: number[]) {
	if (!weekdays.length)
		return until ? "Escolhe em que dias se repete, ou apaga o último dia." : "";
	if (!until) return "Escolhe até que dia se repete.";
	if (until < day) return "O último dia é antes do primeiro.";
	const span = (Date.parse(until) - Date.parse(day)) / 86_400_000 + 1;
	if (span > 366) return "A repetição não pode passar de 366 dias.";
	const first = weekdayOf(day);
	if (!weekdays.some((weekday) => (weekday - first + 7) % 7 < span)) {
		return "Nenhum dos dias escolhidos calha entre essas datas.";
	}
	return "";
}

/** A drawn button with the native picker over all of it. */
export function Picker({
	icon,
	text,
	className = "",
	...input
}: InputHTMLAttributes<HTMLInputElement> & {
	icon: "calendar" | "clock";
	text: string;
}) {
	return (
		<label
			className={`${styles.jump} ${input.value ? "" : styles.none} ${className}`}
		>
			<Icon name={icon} />
			{text}
			<input
				{...input}
				onClick={(event) => {
					try {
						event.currentTarget.showPicker();
					} catch {
						// An older browser opens it by itself.
					}
				}}
			/>
		</label>
	);
}

// A year of five digits, typed by hand, is no date: the last one stays.
export const isDay = (value: string) => value.length === 10;

export function Weekdays({
	chosen,
	onChange,
}: {
	chosen: number[];
	onChange: (weekdays: number[]) => void;
}) {
	return (
		<fieldset className={styles.weekdays} aria-label="Dias em que se repete">
			{WEEKDAYS.map((name, index) => (
				<button
					key={name}
					type="button"
					aria-label={name}
					aria-pressed={chosen.includes(index)}
					onClick={() =>
						onChange(
							chosen.includes(index)
								? chosen.filter((one) => one !== index)
								: [...chosen, index].sort(),
						)
					}
				>
					{short(index)}
				</button>
			))}
		</fieldset>
	);
}

/** The tags of one space: give it the space as `key`. */
export function Tags({
	space,
	chosen,
	onChange,
	name,
	onName,
	label,
	has = [],
}: {
	space: number;
	chosen: Tag[];
	onChange: Dispatch<SetStateAction<Tag[]>>;
	/** Of the new tag: the sheet's, so that it is not lost without Enter. */
	name: string;
	onName: Dispatch<SetStateAction<string>>;
	/** Given when editing: the chips stay open under it. */
	label?: string;
	/** What the task has already: shown even if the list does not load. */
	has?: Tag[];
}) {
	const [fetched, setFetched] = useState<Tag[] | "failed">();
	const [created, setCreated] = useState<Tag[]>(has);
	const [adding, setAdding] = useState(false);
	const [error, setError] = useState("");
	const [saving, setSaving] = useState(false);
	const here = useRef(false);

	useEffect(() => {
		here.current = true;
		ok(api.GET("/tags", { params: { query: { space_id: space } } })).then(
			setFetched,
			() => setFetched("failed"),
		);
		return () => {
			here.current = false;
		};
	}, [space]);

	// By id: for a name it has, the API answers that tag, and it gets no second chip.
	const all = Array.isArray(fetched) ? [...fetched, ...created] : created;
	const chips = [...new Map(all.map((tag) => [tag.id, tag])).values()];
	const picked = new Set(chosen.map((tag) => tag.id));

	async function add() {
		if (!name.trim() || saving) return;
		setSaving(true);
		setError("");
		try {
			const tag = await createTag(space, name.trim());
			// The space may have changed meanwhile: this tag is not one of the new one.
			if (!here.current) return;
			setCreated((list) => [...list, tag]);
			onChange((list) =>
				list.some((one) => one.id === tag.id) ? list : [...list, tag],
			);
			onName("");
		} catch (caught) {
			setError(
				left(caught)
					? "Já não estás nesse espaço."
					: "Não consegui criar a tag.",
			);
		} finally {
			setSaving(false);
		}
	}

	const list = (
		<fieldset className={styles.chips} aria-label={label ?? "Tags"}>
			{fetched === "failed" ? (
				<p className={ui.mut}>
					Não consegui carregar as tags.{" "}
					{label ? "Podes guardar o resto." : "Podes criar a tarefa sem elas."}
				</p>
			) : fetched ? null : (
				<p role="status" className={ui.mut}>
					A carregar…
				</p>
			)}
			{chips.map((tag) => (
				<button
					key={tag.id}
					type="button"
					className={styles.chip}
					aria-pressed={picked.has(tag.id)}
					onClick={() =>
						onChange((list) =>
							picked.has(tag.id)
								? list.filter((one) => one.id !== tag.id)
								: [...list, tag],
						)
					}
				>
					{tag.name}
				</button>
			))}
			{adding ? (
				<input
					ref={focus}
					className={`${styles.chip} ${styles.naming}`}
					aria-label="Nova tag"
					placeholder="Nome e Enter"
					maxLength={40}
					autoComplete="off"
					enterKeyHint="done"
					value={name}
					// Changed now, the name on its way would not go with the task.
					readOnly={saving}
					onChange={(event) => onName(event.target.value)}
					onKeyDown={(event) => {
						if (event.key !== "Enter") return;
						// Enter here is for the tag, not for the task.
						event.preventDefault();
						add();
					}}
				/>
			) : (
				<button
					type="button"
					className={`${styles.chip} ${styles.add}`}
					onClick={() => setAdding(true)}
				>
					<Icon name="plus" />
					Nova tag
				</button>
			)}
			{error ? (
				<p role="alert" className={`${ui.notice} ${ui.error}`}>
					<Icon name="warning" />
					<span>{error}</span>
				</p>
			) : null}
		</fieldset>
	);

	if (label) {
		return (
			<div className={styles.field}>
				<span className={styles.label} aria-hidden="true">
					{label}
				</span>
				{list}
			</div>
		);
	}

	return (
		<details>
			<summary className={styles.row}>
				<span className={styles.name}>Tags</span>
				<span className={styles.value}>
					{chosen.map((tag) => tag.name).join(", ") ||
						(fetched === "failed" ? "não carregaram" : "nenhuma")}
				</span>
				<Icon name="down" />
			</summary>
			{list}
		</details>
	);
}

/**
 * A new task with everything it can have. The title is the caller's, so it stays
 * when the sheet closes; the rest starts fresh each time.
 */
export function TaskSheet({
	title,
	onTitle,
	today,
	on = today,
	warning = "",
	sending,
	onCreate,
	onClose,
}: {
	title: string;
	onTitle: (title: string) => void;
	today: string;
	/** The day it starts on. */
	on?: string;
	/** Said as it opens. */
	warning?: string;
	sending: boolean;
	onCreate: Create;
	onClose: () => void;
}) {
	const { spaces } = useAccount();
	const dialog = useRef<HTMLDialogElement>(null);
	const what = useRef<HTMLInputElement>(null);
	// Only a chosen day is kept: left open past midnight, it moves with today.
	const [picked, setDay] = useState<string>();
	const day = picked ?? on;
	const [time, setTime] = useState("");
	const [space, setSpace] = useState(() => ownSpace(spaces).id);
	const [tags, setTags] = useState<Tag[]>([]);
	const [newTag, setNewTag] = useState("");
	const [weekdays, setWeekdays] = useState<number[]>([]);
	const [until, setUntil] = useState("");
	const [error, setError] = useState(warning);

	useEffect(() => {
		dialog.current?.showModal();
		// To the end of what is already typed.
		what.current?.focus();
		const end = what.current?.value.length ?? 0;
		what.current?.setSelectionRange(end, end);
	}, []);

	function submit(event: FormEvent) {
		event.preventDefault();
		const problem = !title.trim()
			? "Escreve o que tens de fazer."
			: wrongRepeat(day, until, weekdays);
		setError(problem);
		if (!title.trim()) what.current?.focus();
		if (problem) return;
		onCreate(
			{
				space_id: space,
				title: title.trim(),
				day,
				time: time || null,
				tag_ids: tags.map((tag) => tag.id),
				newTag: newTag.trim(),
				repeat: weekdays.length ? { weekdays, until } : undefined,
			},
			{
				done: () => {
					const open = !!dialog.current?.open;
					dialog.current?.close();
					return open;
				},
				failed: (caught) => {
					if (!dialog.current?.open) return false;
					setError(
						left(caught)
							? "Já não estás nesse espaço. A tarefa não foi criada."
							: "Não consegui criar a tarefa. Tenta outra vez.",
					);
					return true;
				},
			},
		);
	}

	return (
		<dialog
			ref={dialog}
			className={styles.sheet}
			aria-labelledby="sheet-title"
			onClose={onClose}
		>
			{/* What was refused is not said once something changes. */}
			<form
				className={styles.form}
				onSubmit={submit}
				onChange={() => setError("")}
				noValidate
			>
				<div className={styles.head}>
					<h2 id="sheet-title">Nova tarefa</h2>
					<button
						type="button"
						className={`${ui.btn} ${ui.quiet} ${styles.close}`}
						aria-label="Fechar sem criar"
						onClick={() => dialog.current?.close()}
					>
						<Icon name="close" />
					</button>
				</div>
				<input
					ref={what}
					className={styles.what}
					aria-label="Título"
					placeholder="O que tens de fazer?"
					autoComplete="off"
					enterKeyHint="done"
					value={title}
					onChange={(event) => onTitle(event.target.value)}
				/>
				<div className={styles.two}>
					<Picker
						icon="calendar"
						type="date"
						aria-label="Dia"
						text={dayName(day, today)}
						value={day}
						onChange={(event) => {
							if (isDay(event.target.value)) setDay(event.target.value);
						}}
					/>
					<Picker
						icon="clock"
						type="time"
						aria-label="Hora, se tiver"
						text={time ? hour(time) : "sem hora"}
						value={time}
						onChange={(event) => setTime(event.target.value)}
					/>
				</div>
				<div className={styles.options}>
					{spaces.length > 1 ? (
						<div className={styles.row}>
							<span id="sheet-space" className={styles.name}>
								Espaço
							</span>
							<fieldset className={styles.spaces} aria-labelledby="sheet-space">
								{spaces.map((one) => (
									<button
										key={one.id}
										type="button"
										aria-pressed={one.id === space}
										onClick={() => {
											if (one.id === space) return;
											setSpace(one.id);
											setTags([]);
											setNewTag("");
											setError("");
										}}
									>
										<Icon name={one.kind === "shared" ? "people" : "user"} />
										{one.name}
									</button>
								))}
							</fieldset>
						</div>
					) : null}
					<Tags
						key={space}
						space={space}
						chosen={tags}
						onChange={setTags}
						name={newTag}
						onName={setNewTag}
					/>
					<details>
						<summary className={styles.row}>
							<span className={styles.name}>Repetir</span>
							<span className={styles.value}>
								{weekdays.map(short).join(", ") || "Não se repete"}
							</span>
							<Icon name="down" />
						</summary>
						<Weekdays
							chosen={weekdays}
							onChange={(next) => {
								setError("");
								setWeekdays(next);
							}}
						/>
						<Picker
							icon="calendar"
							type="date"
							className={styles.until}
							aria-label="Até"
							text={until ? `até ${dayName(until, today)}` : "até que dia?"}
							min={day}
							value={until}
							onChange={(event) => {
								const { value } = event.target;
								if (!value || isDay(value)) setUntil(value);
							}}
						/>
					</details>
				</div>
				{error ? (
					<p ref={reveal} role="alert" className={`${ui.notice} ${ui.error}`}>
						<Icon name="warning" />
						<span>{error}</span>
					</p>
				) : null}
				<div className={styles.foot}>
					<span className={`${ui.mut} ${styles.keys}`}>
						Enter para criar, Esc para fechar
					</span>
					<button type="submit" className={ui.btn} disabled={sending}>
						{sending ? "A criar…" : "Criar tarefa"}
					</button>
				</div>
			</form>
		</dialog>
	);
}
