import { useId } from "react";

const arrow = <path d="M10 2v19M3 11l7 10 7-10" />;

export default function StepArrow({ state }: { state: "completed" | "active" | "disabled" }) {
    const id = useId();
    return (
        <svg
            className="stepArrow"
            data-state={state}
            width="20"
            height="24"
            viewBox="0 0 20 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
        >
            <g className="arrowBase">{arrow}</g>
            {state === "active" && (
                <g className="arrowGlow">
                    <defs>
                        <mask
                            id={id + "-mask"}
                            maskUnits="userSpaceOnUse"
                            x="0"
                            y="0"
                            width="20"
                            height="24"
                            stroke="white"
                        >
                            {arrow}
                        </mask>
                        <linearGradient id={id} x2="0" y2="1">
                            <stop stopColor="currentColor" stopOpacity="0" />
                            <stop offset="50%" stopColor="currentColor" stopOpacity="0.45" />
                            <stop offset="75%" stopColor="currentColor" />
                            <stop offset="86%" stopColor="var(--mui-palette-secondary-light)" />
                            <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
                        </linearGradient>
                    </defs>
                    <g mask={`url(#${id}-mask)`}>
                        <rect
                            className="arrowTrail"
                            width="20"
                            height="24"
                            stroke="none"
                            fill={`url(#${id})`}
                        />
                    </g>
                </g>
            )}
        </svg>
    );
}
