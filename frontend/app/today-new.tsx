import { type FormEvent, useRef, useState } from "react";
import { Icon } from "./icons";
import styles from "./page.module.css";
import { useAccount } from "./session";
import { type Create, TaskSheet } from "./task-sheet";
import { type Act, createTask, ownSpace } from "./today-data";

/** The title and Enter, for today; "Opções" for the rest. */
export function NewTask({
	today,
	wide,
	act,
}: {
	today: string;
	wide: boolean;
	act: Act;
}) {
	const home = ownSpace(useAccount().spaces);
	const [title, setTitle] = useState("");
	const [open, setOpen] = useState(false);
	const [sending, setSending] = useState(false);
	// A ref: a second Enter can arrive before the state is drawn.
	const locked = useRef(false);
	const options = useRef<HTMLButtonElement>(null);

	const create: Create = (draft, sheet) => {
		if (locked.current) return;
		locked.current = true;
		setSending(true);
		let said = "";
		// No change to the day: a new task has no id until the API answers.
		act(
			(day) => day,
			async () => {
				try {
					said = await createTask(draft, today);
					// What was typed while it was being saved stays.
					setTitle((now) => (now.trim() === draft.title ? "" : now));
					sheet?.done();
				} catch (error) {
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

	function enter(event: FormEvent) {
		event.preventDefault();
		if (!title.trim()) return;
		create({
			space_id: home.id,
			title: title.trim(),
			day: today,
			tag_ids: [],
		});
	}

	return (
		<>
			<form className={styles.bar} onSubmit={enter}>
				<div className={styles.entry}>
					<Icon name="plus" />
					<input
						aria-label="Nova tarefa para hoje"
						placeholder={`Nova tarefa para hoje${wide ? ", Enter para criar" : ""}`}
						value={title}
						onChange={(event) => setTitle(event.target.value)}
						autoComplete="off"
						enterKeyHint="done"
					/>
					<button
						ref={options}
						type="button"
						className={styles.more}
						onClick={() => setOpen(true)}
					>
						Opções
					</button>
				</div>
			</form>
			{open ? (
				<TaskSheet
					title={title}
					onTitle={setTitle}
					today={today}
					sending={sending}
					onCreate={create}
					onClose={() => {
						setOpen(false);
						// Safari does not focus a tapped button, so nothing would return here.
						options.current?.focus();
					}}
				/>
			) : null}
		</>
	);
}
