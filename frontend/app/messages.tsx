import { useEffect } from "react";
import { Icon } from "./icons";
import styles from "./page.module.css";
import { forgetMessage } from "./today-data";
import ui from "./ui.module.css";

/** What is being saved and what went wrong, over the foot of the page. */
export function Messages({
	message,
	saving,
	stale,
	load,
}: {
	message?: { error: boolean; text: string };
	saving: boolean;
	/** What is on screen could not be asked again. */
	stale: boolean;
	load: () => void;
}) {
	useEffect(() => forgetMessage, []);
	return (
		// At the foot of the window: a tap far down still shows what happened.
		<div className={styles.messages}>
			<div role="status">
				{message && !message.error ? (
					<p className={ui.notice}>
						<span>{message.text}</span>
					</p>
				) : null}
			</div>
			{/* No live role: a screen reader must not hear it at every tap. */}
			{saving && !message?.error ? (
				<p className={`${ui.notice} ${styles.saving}`}>
					<span>A guardar…</span>
				</p>
			) : null}
			{message?.error ? (
				<p role="alert" className={`${ui.notice} ${ui.error}`}>
					<Icon name="warning" />
					<span>{message.text}</span>
				</p>
			) : null}
			{stale ? (
				<div role="alert" className={`${ui.notice} ${ui.error}`}>
					<Icon name="warning" />
					<span>Não consegui atualizar: o que vês pode estar antigo.</span>
					<button
						type="button"
						className={`${ui.btn} ${ui.quiet}`}
						onClick={load}
					>
						Tentar outra vez
					</button>
				</div>
			) : null}
		</div>
	);
}
