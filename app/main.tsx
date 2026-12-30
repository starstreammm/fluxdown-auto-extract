import { useState } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogTitle from "@mui/material/DialogTitle";
import IconButton from "@mui/material/IconButton";
import Paper from "@mui/material/Paper";
import Switch from "@mui/material/Switch";
import SettingsIcon from "@mui/icons-material/SettingsOutlined";
import Match from "@mui/icons-material/ManageSearchRounded";
import Add from "@mui/icons-material/AddRounded";
import Edit from "@mui/icons-material/EditOutlined";
import Delete from "@mui/icons-material/DeleteOutlineRounded";
import Layers from "@mui/icons-material/LayersOutlined";
import Key from "@mui/icons-material/KeyRounded";
import type { Route } from "./+types/main";
import { islandGap } from "./theme";
import { Mark, Order } from "./Fields";
import { move, newRule, request, type Config, type Settings } from "./model";
import SettingsDialog from "./SettingsDialog";
import Workflow from "./Workflow";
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

function EmptyRules({ create }: { create: () => void }) {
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
            <Button variant="contained" startIcon={<Add />} onClick={create}>
                New rule
            </Button>
        </div>
    );
}

export default function Dashboard({ loaderData }: Route.ComponentProps) {
    const [data, setData] = useState(loaderData);
    const [dialog, setDialog] = useState<"settings" | "edit" | "delete" | null>(
        data.config.configured ? null : "settings",
    );
    const [index, setIndex] = useState(0);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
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
            setError(String(e));
        } finally {
            setBusy(false);
        }
    };
    const create = () => open("edit", rules.length);
    const close = () => open(null);
    const controls = { busy, error, close };
    return (
        <Box className="shell" sx={{ gap: islandGap, p: islandGap }}>
            <Paper component="header" className="island row top">
                <Mark />
                <h1 className="grow">FluxDown Auto Extract</h1>
                <IconButton disabled={busy} aria-label="Settings" onClick={() => open("settings")}>
                    <SettingsIcon />
                </IconButton>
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
                        <EmptyRules create={create} />
                    ) : (
                        <>
                            <small>The first enabled rule that matches runs.</small>
                            <div className="cards" ref={measureScrollbar}>
                                {rules.map((rule, i) => (
                                    <Paper
                                        component="article"
                                        key={i}
                                        variant="outlined"
                                        className={"rule " + (rule.enabled ? "" : "off")}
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
                                                aria-label={"Delete " + rule.name}
                                                onClick={() => open("delete", i)}
                                            >
                                                <Delete fontSize="small" />
                                            </IconButton>
                                            <Button
                                                disabled={busy}
                                                color="inherit"
                                                startIcon={<Edit />}
                                                onClick={() => open("edit", i)}
                                            >
                                                Edit rule
                                            </Button>
                                        </div>
                                    </Paper>
                                ))}
                            </div>
                        </>
                    )}
                </Paper>
                <Events />
            </Box>
            {dialog === "settings" && <SettingsDialog {...controls} data={data} save={save} />}
            {dialog === "edit" && (
                <Workflow
                    {...controls}
                    initial={rules[index] ?? newRule()}
                    creating={index === rules.length}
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
        </Box>
    );
}
