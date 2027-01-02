import ui from "./ui.module.css";

const ICONS = {
	today: (
		<>
			<circle cx="12" cy="12" r="9" />
			<path d="M8 12.5l2.7 2.7L16 9.5" />
		</>
	),
	check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
	down: <path d="M5 9l7 7 7-7" />,
	plus: <path d="M12 5v14M5 12h14" />,
	minus: <path d="M5 12h14" />,
	close: <path d="M6 6l12 12M18 6L6 18" />,
	calendar: (
		<>
			<rect x="3" y="5" width="18" height="16" rx="3" />
			<path d="M3 10h18M8 3v4M16 3v4M15 15.5h1.5" />
		</>
	),
	clock: (
		<>
			<circle cx="12" cy="12" r="9" />
			<path d="M12 7v5l3.5 2" />
		</>
	),
	user: (
		<>
			<circle cx="12" cy="8" r="4" />
			<path d="M4 21c1-4 4-6 8-6s7 2 8 6" />
		</>
	),
	people: (
		<>
			<circle cx="9" cy="8" r="3.5" />
			<path d="M2.5 20c.8-3.5 3.3-5.5 6.5-5.5s5.7 2 6.5 5.5" />
			<circle cx="17" cy="9" r="2.8" />
			<path d="M17.5 14.5c2.3.3 3.7 2 4.2 4.5" />
		</>
	),
	lock: (
		<>
			<rect x="5" y="11" width="14" height="10" rx="2.5" />
			<path d="M8 11V8a4 4 0 0 1 8 0v3" />
		</>
	),
	left: <path d="M15 5l-7 7 7 7" />,
	right: <path d="M9 5l7 7-7 7" />,
	repeat: (
		<path d="M17 3l3 3-3 3M4 11V9a3 3 0 0 1 3-3h13M7 21l-3-3 3-3M20 13v2a3 3 0 0 1-3 3H4" />
	),
	tag: <path d="M4 4h7.5l8.5 8.5-7.5 7.5L4 11.5zM8.5 8.5v.1" />,
	warning: <path d="M12 4l9 16H3zM12 10v4.5M12 17.2v.1" />,
};

export function Icon({ name }: { name: keyof typeof ICONS }) {
	return (
		<svg viewBox="0 0 24 24" aria-hidden="true" className={ui.icon}>
			{ICONS[name]}
		</svg>
	);
}

/** The plumb bob: the mark of the app. */
export function Plumb({ className }: { className?: string }) {
	return (
		// The stroke is the string: each place sets its thickness in CSS.
		<svg
			viewBox="0 0 24 44"
			aria-hidden="true"
			className={className}
			stroke="currentColor"
			strokeWidth="1.9"
		>
			<path d="M12 0v9" />
			<path d="M9.5 9h5v4h-5z" />
			<path d="M6 14h12c0 9-2.8 17-6 27-3.2-10-6-18-6-27z" />
		</svg>
	);
}
