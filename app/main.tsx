import { useEffect, useRef, useState, type ReactNode } from "react";
import { DragDropProvider, type DragEndEvent } from "@dnd-kit/react";
import { isSortable, useSortable } from "@dnd-kit/react/sortable";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogContentText from "@mui/material/DialogContentText";
import DialogTitle from "@mui/material/DialogTitle";
import IconButton from "@mui/material/IconButton";
import Paper from "@mui/material/Paper";
import Snackbar from "@mui/material/Snackbar";
import Switch from "@mui/material/Switch";
import useMediaQuery from "@mui/material/useMediaQuery";
import SettingsIcon from "@mui/icons-material/SettingsOutlined";
import History from "@mui/icons-material/HistoryRounded";
import Success from "@mui/icons-material/CheckCircleRounded";
import Match from "@mui/icons-material/ManageSearchRounded";
import Add from "@mui/icons-material/AddRounded";
import Upload from "@mui/icons-material/FileUploadOutlined";
import Run from "@mui/icons-material/PlayArrowRounded";
import Download from "@mui/icons-material/FileDownloadOutlined";
import Edit from "@mui/icons-material/EditOutlined";
import Delete from "@mui/icons-material/DeleteOutlineRounded";
import Layers from "@mui/icons-material/LayersOutlined";
import Key from "@mui/icons-material/KeyRounded";
import type { Route } from "./+types/main";
import { islandGap } from "./theme";
import { Mark, Order } from "./Fields";
import { move, newRule, request, type Config, type Rule, type Settings } from "./model";
import { exportRule, importRule } from "./ruleFile";
import SettingsDialog from "./SettingsDialog";
import FolderDialog from "./FolderDialog";
import Workflow, { type RuleDraft } from "./Workflow";
import Events from "./Events";

export async function clientLoader({
    request: navigation,
}: Route.ClientLoaderArgs): Promise<Settings> {
    const response = await request("settings", { signal: navigation.signal });
    return response.json();
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
    return (
        <div className="loading">
            <Alert
                severity="error"
                action={
                    <Button color="inherit" onClick={() => location.reload()}>
                        Retry
                    </Button>
                }
            >
                {String(error)}
            </Alert>
        </div>
    );
}

function WebhookTestDialog() {
    const [open, setOpen] = useState(false);
    useEffect(() => {
        const notifications = new EventSource("/api/webhook-tests");
        notifications.onmessage = () => setOpen(true);
        return () => notifications.close();
    }, []);
    const close = () => setOpen(false);
    return (
        <Dialog open={open} onClose={close} aria-describedby="webhook-test-message">
            <DialogTitle>
                <Success color="success" />
                Webhook test successful
            </DialogTitle>
            <DialogContent>
                <DialogContentText id="webhook-test-message">
                    Received FluxDown’s test notification. No files were extracted.
                </DialogContentText>
            </DialogContent>
            <DialogActions>
                <Button variant="contained" autoFocus onClick={close}>
                    OK
                </Button>
            </DialogActions>
        </Dialog>
    );
}

// A non-overlay scrollbar can otherwise push the last reserved card onto a new row.
function measureScrollbar(cards: HTMLDivElement | null) {
    if (!cards) return;
    const observer = new ResizeObserver(() => {
        const width = cards.offsetWidth - cards.clientWidth;
        cards.closest<HTMLElement>(".panels")?.style.setProperty("--rules-scrollbar", `${width}px`);
    });
    observer.observe(cards);
    return () => observer.disconnect();
}

function EmptyRules({ create, busy }: { create: () => void; busy: boolean }) {
    return (
        <div className="empty">
            <svg
                className="boxArt"
                width="172"
                height="134"
                viewBox="0 0 172 134"
                fill="none"
                aria-hidden="true"
            >
                <ellipse cx="85" cy="116" rx="61" ry="8" fill="currentColor" opacity=".08" />
                <g
                    stroke="currentColor"
                    strokeWidth="2.3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                >
                    <path d="M32 57 85 38l54 19-54 21z" fill="#4176B0" fillOpacity=".18" />
                    <path
                        d="M32 57v42l53 21 54-21V57L85 78z"
                        fill="var(--mui-palette-primary-main)"
                    />
                    <path d="M85 78v42l54-21V57z" fill="currentColor" fillOpacity=".16" />
                    <path
                        d="M32 57 15 71l52 21 18-14 18 14 53-21-17-14-54 21z"
                        fill="var(--mui-palette-background-paper)"
                    />
                    <path d="m48 92 13 5m-13 1 8 3M85 78v42" />
                    <g transform="rotate(-9 85 37)">
                        <rect
                            x="64"
                            y="9"
                            width="42"
                            height="52"
                            rx="5"
                            fill="var(--mui-palette-background-paper)"
                        />
                        <path d="M82 10v5h6v5h-6v5h6v5h-6v5h6v5" />
                        <rect
                            x="81"
                            y="40"
                            width="10"
                            height="12"
                            rx="3"
                            fill="var(--mui-palette-primary-main)"
                        />
                    </g>
                    <path d="m36 24 5 6m-14 5 8 2m99-21v12m-6-6h12m-13 15 3-2" />
                </g>
            </svg>
            <h2>Create your first rule</h2>
            <p>
                Match a filename, choose an archive type, and tell FluxDown Auto Extract how to
                unpack it.
            </p>
            <Button variant="contained" startIcon={<Add />} disabled={busy} onClick={create}>
                New rule
            </Button>
        </div>
    );
}

// Rule names can repeat, and the saved rule format has no ID.
const cardIds = new WeakMap<Rule, number>();
let nextCardId = 1;

function cardId(rule: Rule) {
    let id = cardIds.get(rule);
    if (id === undefined) {
        id = nextCardId++;
        cardIds.set(rule, id);
    }
    return id;
}

function RuleCard({
    rule,
    index,
    draggable,
    children,
}: {
    rule: Rule;
    index: number;
    draggable: boolean;
    children: ReactNode;
}) {
    const { ref, sortable } = useSortable({ id: cardId(rule), index, disabled: !draggable });
    return (
        <Paper
            ref={ref}
            component="article"
            role="article"
            variant="outlined"
            className={"rule " + (rule.enabled ? "" : "off")}
            aria-label={`Rule ${sortable.index + 1}: ${rule.name}`}
            tabIndex={draggable ? 0 : -1}
            data-sortable={draggable}
        >
            <span className="ruleIndex">#{sortable.index + 1}</span>
            {children}
        </Paper>
    );
}

export default function Dashboard({ loaderData }: Route.ComponentProps) {
    const [data, setData] = useState(loaderData);
    const [dialog, setDialog] = useState<"settings" | RuleDraft | "delete" | "run" | null>(
        data.config.configured ? null : "settings",
    );
    const fileInput = useRef<HTMLInputElement>(null);
    const [index, setIndex] = useState(0);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    // At 67rem, 33vw can accommodate the 22rem minimum for all five filters.
    const inlineEvents = useMediaQuery("(min-width: 67rem)");
    const [eventsOpen, setEventsOpen] = useState(false);
    if (inlineEvents && eventsOpen) setEventsOpen(false);
    function open(mode: typeof dialog, i = 0) {
        setError("");
        setIndex(i);
        setDialog(mode);
    }
    const { config } = data;
    const rules = config.rules;
    const save = async (next: Config) => {
        setBusy(true);
        setError("");
        try {
            await request("settings", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(next),
            });
            setData({ ...data, config: next });
            open(null);
        } catch (e) {
            setData(data);
            setError(String(e));
        } finally {
            setBusy(false);
        }
    };
    function reorder({ canceled, operation: { source } }: DragEndEvent) {
        if (canceled || busy || !isSortable(source) || source.initialIndex === source.index) return;
        const next = {
            ...config,
            rules: move(rules, source.initialIndex, source.index - source.initialIndex),
        };
        // Commit dnd-kit's preview immediately; save restores the previous order on failure.
        setData({ ...data, config: next });
        void save(next);
    }
    async function selectRule(input: HTMLInputElement) {
        const file = input.files?.[0];
        if (!file) return;
        input.value = "";
        setBusy(true);
        setError("");
        try {
            const initial = await importRule(file);
            open({ mode: "Import", initial }, rules.length);
        } catch (e) {
            setError(String(e));
        } finally {
            setBusy(false);
        }
    }
    const create = () => open({ mode: "New", initial: newRule() }, rules.length);
    const close = () => open(null);
    const controls = { busy, error, close };
    return (
        <Box className="shell" sx={{ gap: islandGap, p: islandGap }}>
            <Paper component="header" className="island row top">
                <Mark />
                <h1 className="grow">FluxDown Auto Extract</h1>
                <input
                    ref={fileInput}
                    hidden
                    type="file"
                    accept=".json"
                    onChange={(event) => selectRule(event.currentTarget)}
                />
                <IconButton
                    disabled={busy}
                    aria-label="Import rule"
                    title="Import rule"
                    onClick={() => fileInput.current?.click()}
                >
                    <Upload />
                </IconButton>
                <IconButton
                    disabled={busy || !rules.some((rule) => rule.enabled)}
                    aria-label="Run rules in folder"
                    title="Run rules in folder"
                    onClick={() => open("run")}
                >
                    <Run />
                </IconButton>
                <IconButton disabled={busy} aria-label="Settings" onClick={() => open("settings")}>
                    <SettingsIcon />
                </IconButton>
                {!inlineEvents && (
                    <IconButton
                        aria-label="Open events"
                        aria-haspopup="dialog"
                        aria-expanded={eventsOpen}
                        onClick={() => setEventsOpen(true)}
                    >
                        <History />
                    </IconButton>
                )}
            </Paper>
            <Box
                className="panels"
                sx={(theme) => ({
                    "--panel-gap": {
                        xs: theme.spacing(islandGap.xs),
                        lg: theme.spacing(islandGap.lg),
                    },
                    "--rule-count": rules.length,
                })}
            >
                <Paper component="main" className="island rules">
                    <div className="row heading">
                        <h2 className="row grow">
                            <Match />
                            Match rules
                        </h2>
                        {rules.length > 0 && (
                            <Button
                                variant="contained"
                                disabled={busy}
                                startIcon={<Add />}
                                onClick={create}
                            >
                                New rule
                            </Button>
                        )}
                    </div>
                    {error && !dialog && <Alert severity="error">{error}</Alert>}
                    {!rules.length ? (
                        <EmptyRules create={create} busy={busy} />
                    ) : (
                        <DragDropProvider onDragEnd={reorder}>
                            <small>
                                The first enabled rule that matches runs.
                                {rules.length > 1 && " Drag cards to reorder."}
                            </small>
                            <div className="cards" ref={measureScrollbar}>
                                {rules.map((rule, i) => (
                                    <RuleCard
                                        key={cardId(rule)}
                                        rule={rule}
                                        index={i}
                                        draggable={rules.length > 1 && !busy}
                                    >
                                        <div className="row">
                                            <span className="format">{rule.archive}</span>
                                            <h3 className="grow">{rule.name}</h3>
                                            <Switch
                                                disabled={busy}
                                                checked={rule.enabled}
                                                slotProps={{
                                                    input: { "aria-label": "Enable " + rule.name },
                                                }}
                                                onChange={(_, enabled) =>
                                                    save({
                                                        ...config,
                                                        rules: rules.map((r, j) =>
                                                            j === i ? { ...rule, enabled } : r,
                                                        ),
                                                    })
                                                }
                                            />
                                        </div>
                                        <small>Regular expression</small>
                                        <code>{rule.patterns.join("\nor\n")}</code>
                                        {rule.filterMode === null && (
                                            <Alert severity="warning">
                                                Edit Clear up and choose Include or Exclude before
                                                extraction can run.
                                            </Alert>
                                        )}
                                        <div className="row info">
                                            <Layers fontSize="small" />
                                            {rule.layers} {rule.layers === 1 ? "layer" : "layers"}
                                            <Key fontSize="small" />
                                            {rule.passwords.length}{" "}
                                            {rule.passwords.length === 1 ? "password" : "passwords"}
                                        </div>
                                        <div className="row actions">
                                            {rules.length > 1 && !busy && (
                                                <Order
                                                    index={i}
                                                    count={rules.length}
                                                    onMove={(d) =>
                                                        save({
                                                            ...config,
                                                            rules: move(rules, i, d),
                                                        })
                                                    }
                                                />
                                            )}
                                            <span className="grow" />
                                            <IconButton
                                                size="small"
                                                disabled={busy}
                                                aria-label={"Export rule " + rule.name}
                                                title={
                                                    rule.passwords.length
                                                        ? "Export rule with plain-text passwords"
                                                        : "Export rule"
                                                }
                                                onClick={() => exportRule(rule)}
                                            >
                                                <Download fontSize="small" />
                                            </IconButton>
                                            <Button
                                                variant="outlined"
                                                color="error"
                                                size="medium"
                                                sx={{ minWidth: 0, px: 1.5 }}
                                                disabled={busy}
                                                aria-label={"Delete " + rule.name}
                                                onClick={() => open("delete", i)}
                                            >
                                                <Delete />
                                            </Button>
                                            <Button
                                                disabled={busy}
                                                color="inherit"
                                                startIcon={<Edit />}
                                                onClick={() =>
                                                    open({ mode: "Edit", initial: rule }, i)
                                                }
                                            >
                                                Edit rule
                                            </Button>
                                        </div>
                                    </RuleCard>
                                ))}
                            </div>
                        </DragDropProvider>
                    )}
                </Paper>
                <Events
                    inline={inlineEvents}
                    open={eventsOpen}
                    onClose={() => setEventsOpen(false)}
                />
            </Box>
            {dialog === "settings" && <SettingsDialog {...controls} data={data} save={save} />}
            {dialog === "run" && (
                <FolderDialog
                    close={close}
                    queued={(count) => {
                        close();
                        setNotice(
                            count
                                ? `Queued ${count} ${count === 1 ? "task" : "tasks"}. See Events for results.`
                                : "No files matched an enabled rule.",
                        );
                    }}
                />
            )}
            <Snackbar
                open={!!notice}
                autoHideDuration={5000}
                message={notice}
                onClose={() => setNotice("")}
            />
            {dialog && typeof dialog === "object" && (
                <Workflow
                    {...controls}
                    {...dialog}
                    save={(rule) => {
                        const next = [...rules];
                        next[index] = rule;
                        void save({ ...config, rules: next });
                    }}
                />
            )}
            {dialog === "delete" && (
                <Dialog open onClose={busy ? undefined : close}>
                    <DialogTitle>Delete “{rules[index].name}”?</DialogTitle>
                    {error && <Alert severity="error">{error}</Alert>}
                    <DialogActions>
                        <Button variant="outlined" color="error" disabled={busy} onClick={close}>
                            Cancel
                        </Button>
                        <Button
                            variant="contained"
                            color="error"
                            disabled={busy}
                            onClick={() =>
                                save({ ...config, rules: rules.filter((_, i) => i !== index) })
                            }
                        >
                            Delete
                        </Button>
                    </DialogActions>
                </Dialog>
            )}
            <WebhookTestDialog />
        </Box>
    );
}
