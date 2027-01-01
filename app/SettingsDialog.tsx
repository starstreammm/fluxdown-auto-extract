import { useState } from "react";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogTitle from "@mui/material/DialogTitle";
import DialogContent from "@mui/material/DialogContent";
import DialogActions from "@mui/material/DialogActions";
import IconButton from "@mui/material/IconButton";
import TextField from "@mui/material/TextField";
import MenuItem from "@mui/material/MenuItem";
import Copy from "@mui/icons-material/ContentCopyRounded";
import Check from "@mui/icons-material/CheckRounded";
import { Mark, Replacements } from "./Fields";
import type { Settings, Config } from "./model";

function CopyField({ label, value }: { label: string; value: string }) {
    const [state, setState] = useState("");
    return (
        <TextField
            label={label}
            size="small"
            value={value}
            helperText={state}
            slotProps={{
                input: {
                    readOnly: true,
                    endAdornment: (
                        <IconButton
                            size="small"
                            aria-label={"Copy " + label}
                            onClick={async () => {
                                try {
                                    await navigator.clipboard.writeText(value);
                                    setState("Copied");
                                } catch {
                                    setState("Select the text to copy it manually.");
                                }
                            }}
                        >
                            {state === "Copied" ? (
                                <Check fontSize="small" />
                            ) : (
                                <Copy fontSize="small" />
                            )}
                        </IconButton>
                    ),
                },
            }}
        />
    );
}

export default function SettingsDialog({
    data,
    save,
    close,
    busy,
    error,
}: {
    data: Settings;
    save: (config: Config) => void;
    close: () => void;
    busy: boolean;
    error: string;
}) {
    const [draft, setDraft] = useState(data.config);
    const host = draft.host ?? location.host;
    const origin = /^https?:\/\//i.test(host) ? host : `${location.protocol}//${host}`;
    const webhook = `${host ? origin.replace(/\/+$/, "") : location.origin}/api/webhook`;
    const welcome = !data.config.configured;
    const patch = (changes: Partial<Config>) => setDraft({ ...draft, ...changes });
    const available =
        draft.engine === "auto"
            ? data.engines[0]
            : data.engines.find((name) => name === draft.engine);
    return (
        <Dialog open fullWidth maxWidth="sm" onClose={welcome || busy ? undefined : close}>
            <DialogTitle className="row">
                <Mark />
                {welcome ? "Welcome to FluxDown Auto Extract" : "Settings"}
            </DialogTitle>
            <DialogContent>
                <div className="fields setup">
                    <section className="fields">
                        <h3>Extraction tool</h3>
                        <TextField
                            select
                            size="small"
                            label="Executable"
                            value={draft.engine}
                            onChange={(e) => patch({ engine: e.target.value as Config["engine"] })}
                        >
                            <MenuItem value="auto">Automatic</MenuItem>
                            {["7zz", "7z"].map((engine) => (
                                <MenuItem key={engine} value={engine}>
                                    {engine} ·{" "}
                                    {data.engines.includes(engine) ? "Detected" : "Not found"}
                                </MenuItem>
                            ))}
                        </TextField>
                        {available ? (
                            <small className="row">
                                <Check color="success" fontSize="small" />
                                Using {available} from the server’s PATH.
                            </small>
                        ) : (
                            <Alert severity="warning">
                                Install {draft.engine === "auto" ? "7zz or 7z" : draft.engine} on
                                the server’s PATH before extracting.
                            </Alert>
                        )}
                    </section>
                    <section className="fields">
                        <h3>Path mapping</h3>
                        <small>
                            Replace the start of a FluxDown save directory with a local path. Leave
                            empty if both apps see the same folders.
                        </small>
                        {draft.mappings.length > 0 && (
                            <TextField
                                select
                                size="small"
                                label="Rule order"
                                value={draft.manualOrder ? "manual" : "longest"}
                                onChange={(e) =>
                                    patch({ manualOrder: e.target.value === "manual" })
                                }
                            >
                                <MenuItem value="longest">Longest first</MenuItem>
                                <MenuItem value="manual">Manual · first match</MenuItem>
                            </TextField>
                        )}
                        <Replacements
                            paths
                            rows={draft.mappings}
                            change={(mappings) => patch({ mappings })}
                        />
                    </section>
                    <section className="fields">
                        <h3>Connect FluxDown</h3>
                        <small>
                            In Self-hosted webhooks, add a Custom endpoint for <b>task.completed</b>
                            . Add the header below and leave the signing secret and body template
                            blank. Use HTTPS outside localhost. Choose <b>Send Test</b> in FluxDown
                            to confirm the connection here.
                        </small>
                        <TextField
                            size="small"
                            label="Host"
                            value={host}
                            placeholder={location.host}
                            onChange={(e) => patch({ host: e.target.value.trim() })}
                        />
                        <CopyField key={webhook} label="Webhook URL" value={webhook} />
                        <CopyField label="Header" value={data.header} />
                        <CopyField label="Value" value={data.value} />
                    </section>
                </div>
            </DialogContent>
            {error && <Alert severity="error">{error}</Alert>}
            <DialogActions>
                {!welcome && (
                    <Button variant="outlined" color="error" disabled={busy} onClick={close}>
                        Cancel
                    </Button>
                )}
                <Button
                    disabled={busy}
                    variant="contained"
                    onClick={() =>
                        save({
                            ...draft,
                            host: host && host !== location.host ? host : null,
                            configured: true,
                        })
                    }
                >
                    {welcome ? "Start" : "Save"}
                </Button>
            </DialogActions>
        </Dialog>
    );
}
