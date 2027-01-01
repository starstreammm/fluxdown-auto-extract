import { useEffect, useState } from "react";
import Alert from "@mui/material/Alert";
import Paper from "@mui/material/Paper";
import ButtonBase from "@mui/material/ButtonBase";
import Drawer from "@mui/material/Drawer";
import IconButton from "@mui/material/IconButton";
import Close from "@mui/icons-material/CloseRounded";
import History from "@mui/icons-material/HistoryRounded";
import Success from "@mui/icons-material/CheckCircleRounded";
import Skipped from "@mui/icons-material/SkipNextRounded";
import Failed from "@mui/icons-material/ErrorRounded";
import Running from "@mui/icons-material/PendingRounded";
import { request, type TaskEvent } from "./model";

const filters = ["All", "Running", "Completed", "Skipped", "Failed"];
const icons = { completed: Success, failed: Failed, running: Running, skipped: Skipped };

export default function Events({
    inline,
    open,
    onClose,
}: {
    inline: boolean;
    open: boolean;
    onClose: () => void;
}) {
    const visible = inline || open;
    const [filter, setFilter] = useState("All");
    const [events, setEvents] = useState<TaskEvent[]>();
    const [error, setError] = useState("");
    useEffect(() => {
        if (!visible) return;
        const controller = new AbortController();
        let timer: number;
        async function refresh() {
            try {
                const path = "events" + (filter === "All" ? "" : "?status=" + filter.toLowerCase());
                const response = await request(path, { signal: controller.signal });
                const rows = await response.json();
                if (controller.signal.aborted) return;
                setEvents(rows);
                setError("");
            } catch (e) {
                if (!controller.signal.aborted) setError(String(e));
            }
            if (!controller.signal.aborted) timer = window.setTimeout(refresh, 3000);
        }
        setEvents(undefined);
        void refresh();
        return () => {
            controller.abort();
            clearTimeout(timer);
        };
    }, [filter, visible]);
    const content = (
        <>
            <h2 className="row">
                <History />
                <span className="grow">Events</span>
                {!inline && (
                    <IconButton aria-label="Close events" edge="end" onClick={onClose}>
                        <Close />
                    </IconButton>
                )}
            </h2>
            <div className="filters" role="group" aria-label="Filter events">
                {filters.map((label) => (
                    <ButtonBase
                        key={label}
                        aria-pressed={filter === label}
                        onClick={() => setFilter(label)}
                    >
                        {label}
                    </ButtonBase>
                ))}
            </div>
            {error && <Alert severity="error">{error}</Alert>}
            <div className="log">
                {events?.map((event) => {
                    const Icon = icons[event.status];
                    const date = new Date(event.created * 1000);
                    return (
                        <article className="event" key={event.id}>
                            <Icon className={event.status} fontSize="small" />
                            <div className="grow">
                                <div className="row">
                                    <b className={event.status}>{event.status}</b>
                                    <time title={date.toLocaleString()}>
                                        {date.toLocaleTimeString()}
                                    </time>
                                </div>
                                <strong>{event.filename}</strong>
                                <small>
                                    {event.rule} · {event.detail}
                                </small>
                            </div>
                        </article>
                    );
                })}
                {events?.length === 0 && (
                    <div className="quiet">
                        <svg
                            width="90"
                            height="32"
                            viewBox="0 0 90 32"
                            fill="none"
                            aria-hidden="true"
                        >
                            <path
                                d="M1 18h24l5-7 8 15L47 4l9 20 5-6h28"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                            />
                        </svg>
                        <strong>
                            {filter === "All"
                                ? "No events yet"
                                : "No " + filter.toLowerCase() + " tasks"}
                        </strong>
                        {filter === "All" && <small>Matching downloads will appear here.</small>}
                    </div>
                )}
            </div>
        </>
    );
    return inline ? (
        <Paper component="aside" className="island feed">
            {content}
        </Paper>
    ) : (
        <Drawer
            anchor="right"
            open={open}
            onClose={onClose}
            slotProps={{ paper: { className: "feed", "aria-label": "Events" } }}
        >
            {content}
        </Drawer>
    );
}
