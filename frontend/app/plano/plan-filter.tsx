import { Icon } from "../icons";
import { useAccount } from "../session";
import ui from "../ui.module.css";
import styles from "./plan.module.css";
import type { Only, Task } from "./plan-data";

/** "Tags": all, one tag of what is loaded, or one shared space. */
export function Filter({
	tasks,
	only,
	onPick,
}: {
	tasks: Task[];
	only?: Only;
	onPick: (only?: Only) => void;
}) {
	const shared = useAccount().spaces.filter((space) => space.kind === "shared");
	const tags = new Map<string, Only>();
	for (const { name } of tasks.flatMap((task) => task.tags)) {
		const key = `tag:${name.toLowerCase()}`;
		if (!tags.has(key)) tags.set(key, { key, label: name });
	}
	// Chosen and no longer among what is loaded, it is still there to be seen.
	if (only?.key.startsWith("tag:") && !tags.has(only.key)) {
		tags.set(only.key, only);
	}
	const options: (Only | undefined)[] = [
		undefined,
		...tags.values(),
		...shared.map(({ id, name }) => ({ key: `space:${id}`, label: name })),
	];

	return (
		<>
			<button
				type="button"
				className={`${ui.btn} ${ui.quiet} ${styles.filter}`}
				data-on={only ? true : undefined}
				popoverTarget="plan-filter"
			>
				<Icon name="tag" />
				<span>
					{only ? <span className={ui.sr}>Filtro: </span> : null}
					{only?.label ?? "Tags"}
				</span>
			</button>
			{/* Native: Escape and a tap outside close it. */}
			<fieldset
				id="plan-filter"
				popover="auto"
				className={styles.options}
				aria-label="Mostrar só"
			>
				{options.map((option) => (
					<button
						key={option?.key ?? ""}
						type="button"
						aria-pressed={option?.key === only?.key}
						popoverTarget="plan-filter"
						popoverTargetAction="hide"
						onClick={() => onPick(option)}
					>
						{option?.key === only?.key ? <Icon name="check" /> : null}
						{option?.key.startsWith("space:") ? <Icon name="people" /> : null}
						{option?.label ?? "Todas"}
					</button>
				))}
			</fieldset>
		</>
	);
}
