import { type FormEvent, useEffect, useRef, useState } from "react";
import { Icon } from "./icons";
import styles from "./page.module.css";
import { useAccount } from "./session";
import { type Create, TaskSheet } from "./task-sheet";
import {
	type Act,
	createTask,
	longDate,
	ownSpace,
	unsaved,
} from "./today-data";

/** The title and Enter, for today or the chosen day; "Opções" for the rest. */
export function NewTask({
	today,
	day = today,
	name = "hoje",
	hidden,
	wide,
	act,
	onCreated,
}: {
	today: string;
	/** The day of a task typed in the field, and its name: "quinta", "dia 14". */
	day?: string;
	name?: string;
	/** Out of sight, it keeps the title and the save on its way. */
	hidden?: boolean;
	wide: boolean;
	act: Act;
	onCreated?: (
		task: Awaited<ReturnType<typeof createTask>>[1],
		fromSheet: boolean,
	) => void;
}) {
	const home = ownSpace(useAccount().spaces);
	const [title, setTitle] = useState(() => unsaved.get(home.id)?.title ?? "");
	// The sheet when open, with the day it must show if not the field's.
	const [sheet, setSheet] = useState<{ on?: string }>();
	const [sending, setSending] = useState(false);
	// A ref: a second Enter can arrive before the state is drawn.
	const locked = useRef(false);
	const options = useRef<HTMLButtonElement>(null);
	// The title sent and not saved: if the field goes away with it, the next one
	// starts from it, whether the save failed before that or after.
	const unsent = useRef(unsaved.get(home.id));

	useEffect(() => {
		// It is in the field now.
		unsaved.delete(home.id);
		return () => {
			if (unsent.current) unsaved.set(home.id, unsent.current);
		};
	}, [home.id]);

	function change(value: string) {
		// Deleted or changed by hand, it is not to come back. While it is being saved
		// the field is free for the next one, and the save may still fail.
		const kept = unsent.current?.title;
		if (!locked.current && kept && !value.includes(kept)) {
			unsent.current = undefined;
		}
		setTitle(value);
	}

	const create: Create = (draft, sheet) => {
		if (locked.current) return;
		locked.current = true;
		setSending(true);
		unsent.current = { title: draft.title, day: draft.day };
		const typed = title;
		let said = "";
		// No change to the day: a new task has no id until the API answers.
		act(
			(day) => day,
			async () => {
				try {
					const [text, made] = await createTask(draft, today);
					said = text;
					unsent.current = undefined;
					unsaved.delete(home.id);
					// What was typed after it while it was being saved stays.
					setTitle((now) =>
						now.startsWith(typed) ? now.slice(typed.length) : now,
					);
					// Closed first: an optional call would not even run it.
					const fromSheet = sheet?.done() ?? false;
					onCreated?.(made, fromSheet);
				} catch (error) {
					// Its field went away: the next one has the title, and `load` says it.
					if (unsaved.has(home.id)) return;
					// An open sheet says it itself; without one, the messages do.
					if (!sheet?.failed(error)) throw error;
				} finally {
					locked.current = false;
					setSending(false);
				}
			},
			() => said,
		);
	};

	// A title that failed for another day is never created for this one unseen:
	// the sheet opens on the day it was meant for.
	const meant = () =>
		unsent.current?.day === day ? undefined : unsent.current?.day;

	function openSheet() {
		// Not while saving: the answer would come back behind the sheet.
		if (!locked.current) setSheet({ on: meant() });
	}

	function enter(event: FormEvent) {
		event.preventDefault();
		if (!title.trim() || locked.current) return;
		if (meant()) return openSheet();
		create({ space_id: home.id, title: title.trim(), day, tag_ids: [] });
	}

	return (
		<>
			<form className={styles.bar} hidden={hidden} onSubmit={enter}>
				<div className={styles.entry}>
					<Icon name="plus" />
					<input
						id="new-task"
						aria-label={`Nova tarefa para ${name}`}
						placeholder={`Nova tarefa para ${name}${wide ? ", Enter para criar" : ""}`}
						value={title}
						onChange={(event) => change(event.target.value)}
						autoComplete="off"
						enterKeyHint="done"
					/>
					<button
						ref={options}
						type="button"
						className={styles.more}
						// Not `disabled` while saving: the focus comes back here.
						aria-disabled={sending}
						onClick={openSheet}
					>
						Opções
					</button>
				</div>
			</form>
			{sheet ? (
				<TaskSheet
					title={title}
					onTitle={change}
					today={today}
					on={sheet.on ?? day}
					warning={
						sheet.on
							? `Ainda não foi criada. Era para ${longDate(sheet.on)}: confirma o dia.`
							: ""
					}
					sending={sending}
					onCreate={create}
					onClose={() => {
						setSheet(undefined);
						// Safari does not focus a tapped button, so nothing would return here.
						options.current?.focus();
					}}
				/>
			) : null}
		</>
	);
}
