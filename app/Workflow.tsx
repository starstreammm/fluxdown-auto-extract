import { Fragment, useRef, useState, type ReactNode } from "react";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import ButtonBase from "@mui/material/ButtonBase";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import IconButton from "@mui/material/IconButton";
import MenuItem from "@mui/material/MenuItem";
import TextField from "@mui/material/TextField";
import Add from "@mui/icons-material/AddRounded";
import Remove from "@mui/icons-material/RemoveCircleOutlineRounded";
import Expand from "@mui/icons-material/ExpandMoreRounded";
import Check from "@mui/icons-material/CheckRounded";
import Match from "@mui/icons-material/ManageSearchRounded";
import Tune from "@mui/icons-material/TuneRounded";
import Loop from "@mui/icons-material/LoopRounded";
import Unlock from "@mui/icons-material/LockOpenRounded";
import Folder from "@mui/icons-material/FolderOpenRounded";
import { Order, Replacements, Toggle } from "./Fields";
import StepArrow from "./StepArrow";
import { move, request, type Rule, type Condition, type Step } from "./model";

function Items({
    label,
    rows,
    change,
    required = false,
    kind = "regex",
}: {
    label: string;
    rows: string[];
    change: (rows: string[]) => void;
    required?: boolean;
    kind?: "regex" | "command" | "password";
}) {
    return (
        <div className="fields items">
            {rows.map((value, i) => (
                <Fragment key={i}>
                    {kind === "regex" && i > 0 && <small className="or">or</small>}
                    <div className="row">
                        <TextField
                            fullWidth
                            size="small"
                            type={kind === "password" ? "password" : "text"}
                            autoComplete={kind === "password" ? "new-password" : "off"}
                            label={label + " " + (i + 1)}
                            required={kind !== "password"}
                            value={value}
                            onChange={(e) =>
                                change(rows.map((row, j) => (i === j ? e.target.value : row)))
                            }
                        />
                        {kind !== "regex" && (
                            <Order
                                index={i}
                                count={rows.length}
                                onMove={(d) => change(move(rows, i, d))}
                            />
                        )}
                        {(!required || rows.length > 1) && (
                            <IconButton
                                aria-label={`Remove ${label.toLowerCase()} ${i + 1}`}
                                color="error"
                                size="small"
                                onClick={() => change(rows.filter((_, j) => i !== j))}
                            >
                                <Remove fontSize="small" />
                            </IconButton>
                        )}
                    </div>
                </Fragment>
            ))}
            <Button
                color="inherit"
                variant="outlined"
                startIcon={<Add />}
                onClick={() => change([...rows, ""])}
            >
                Add {label.toLowerCase()}
            </Button>
        </div>
    );
}

function Preparation({
    step,
    change,
    children,
}: {
    step: Step;
    change: (step: Step) => void;
    children?: ReactNode;
}) {
    return (
        <>
            <small>Apply prefix replacements in order to working copies of the files.</small>
            <Replacements rows={step.renames} change={(renames) => change({ ...step, renames })} />
            {children}
            <small>
                Commands run in order in the working folder as the server user. Only use trusted
                commands.
            </small>
            <Items
                kind="command"
                label="Shell command"
                rows={step.commands}
                change={(commands) => change({ ...step, commands })}
            />
        </>
    );
}

function Conditions({ rule, patch }: { rule: Rule; patch: (value: Partial<Rule>) => void }) {
    const update = (i: number, value: Partial<Condition>) =>
        patch({ conditions: rule.conditions.map((c, j) => (j === i ? { ...c, ...value } : c)) });
    return (
        <>
            <div className="row conditionHeader">
                <h3 className="grow">Loop conditions</h3>
                <Button
                    size="small"
                    color="inherit"
                    startIcon={<Add />}
                    onClick={() =>
                        patch({
                            conditions: [
                                ...rule.conditions,
                                { item: "count", op: ">", value: "1" },
                            ],
                        })
                    }
                >
                    Add condition
                </Button>
            </div>
            <small>
                {rule.layers === 1
                    ? "Set Maximum layers to 2 or more to use conditions."
                    : "Starting at layer 2, check the layer number or the previous layer’s files."}
            </small>
            {rule.conditions.length > 0 && (
                <div className="row pair">
                    <TextField
                        select
                        size="small"
                        label="Loop action"
                        value={rule.breakOnMatch ? "stop" : "continue"}
                        onChange={(e) => patch({ breakOnMatch: e.target.value === "stop" })}
                    >
                        <MenuItem value="stop">Stop on match</MenuItem>
                        <MenuItem value="continue">Continue only on match</MenuItem>
                    </TextField>
                    <TextField
                        select
                        size="small"
                        label="Match"
                        value={rule.matchAll ? "all" : "any"}
                        onChange={(e) => patch({ matchAll: e.target.value === "all" })}
                    >
                        <MenuItem value="all">All conditions (AND)</MenuItem>
                        <MenuItem value="any">Any condition (OR)</MenuItem>
                    </TextField>
                </div>
            )}
            {rule.conditions.map((c, i) => (
                <div className="condition" key={i}>
                    <TextField
                        size="small"
                        select
                        label="Item"
                        value={c.item}
                        onChange={(e) => {
                            const item = e.target.value as Condition["item"];
                            update(i, {
                                item,
                                op: item === "filenames" ? "contain" : "=",
                                value: "",
                            });
                        }}
                    >
                        <MenuItem value="layer">Layer number</MenuItem>
                        <MenuItem value="count">Number of files</MenuItem>
                        <MenuItem value="filenames">Filenames</MenuItem>
                    </TextField>
                    <TextField
                        size="small"
                        select
                        label="Operator"
                        value={c.op}
                        onChange={(e) => update(i, { op: e.target.value })}
                    >
                        {(c.item === "filenames"
                            ? ["contain", "not contain"]
                            : [">", "<", "=", "<=", ">=", "!="]
                        ).map((op) => (
                            <MenuItem value={op} key={op}>
                                {op}
                            </MenuItem>
                        ))}
                    </TextField>
                    <TextField
                        size="small"
                        label="Value"
                        required
                        type={c.item === "filenames" ? "text" : "number"}
                        value={c.value}
                        onChange={(e) => update(i, { value: e.target.value })}
                    />
                    <IconButton
                        size="small"
                        color="error"
                        aria-label="Remove condition"
                        onClick={() =>
                            patch({ conditions: rule.conditions.filter((_, j) => j !== i) })
                        }
                    >
                        <Remove fontSize="small" />
                    </IconButton>
                </div>
            ))}
        </>
    );
}

function ClearUp({ rule, patch }: { rule: Rule; patch: (value: Partial<Rule>) => void }) {
    const mode = rule.filterMode;
    return (
        <>
            <small>
                Save beside the download in a new &lt;filename&gt; folder. If the archive contains a
                single top-level folder, save its contents in &lt;filename&gt;_&lt;folder&gt;
                instead.
            </small>
            <div className="filters" role="group" aria-label="Clear up mode">
                {(["include", "exclude"] as const).map((filterMode) => (
                    <ButtonBase
                        key={filterMode}
                        aria-pressed={mode === filterMode}
                        onClick={() => patch({ filterMode })}
                    >
                        {filterMode === "include" ? "Include" : "Exclude"}
                    </ButtonBase>
                ))}
            </div>
            {mode === null ? (
                <Alert severity="warning">
                    This rule has both lists. Choose Include or Exclude before running it. Only the
                    selected list will apply.
                </Alert>
            ) : (
                <>
                    <small>
                        {mode === "include"
                            ? "Keep only files that match any regex."
                            : "Skip files that match any regex."}{" "}
                        Use / for the output root. For example, folder1/file3 and /folder1/file3
                        both match that path. Matching a folder also matches its contents. Leave the
                        list empty to keep everything.
                    </small>
                    <Items
                        label={mode === "include" ? "Include regex" : "Exclude regex"}
                        rows={rule[mode]}
                        change={(rows) => patch({ [mode]: rows })}
                    />
                </>
            )}
            <small>
                Optional commands run in order in the filtered output folder before it is saved.
                Only use trusted commands.
            </small>
            <Items
                kind="command"
                label="Shell command"
                rows={rule.cleanupCommands}
                change={(cleanupCommands) => patch({ cleanupCommands })}
            />
            <Toggle
                label="Delete the downloaded file after success"
                value={rule.deleteOriginal}
                change={(deleteOriginal) => patch({ deleteOriginal })}
            />
        </>
    );
}

export type RuleDraft = { initial: Rule; mode: "New" | "Edit" | "Import" };

export default function Workflow({
    initial,
    mode,
    save,
    close,
    busy,
    error,
}: RuleDraft & {
    save: (rule: Rule) => void;
    close: () => void;
    busy: boolean;
    error: string;
}) {
    const [rule, setRule] = useState(initial);
    const [active, setActive] = useState(0);
    const [reached, setReached] = useState(mode === "New" ? 0 : 4);
    const [checked, setChecked] = useState(initial);
    const [checking, setChecking] = useState(false);
    const [stepError, setStepError] = useState("");
    const workflow = useRef<HTMLDivElement>(null);

    const layersValid = Number.isInteger(rule.layers) && rule.layers >= 1 && rule.layers <= 64;
    const prepared = (step: Step) =>
        step.renames.every((row) => row.find !== "") &&
        step.commands.every((command) => command.trim() !== "");
    const ready = [
        !!rule.name.trim() && rule.patterns.every(Boolean),
        prepared(rule.before),
        layersValid &&
            prepared(rule.each) &&
            rule.conditions.every((c) =>
                c.item === "filenames" ? !!c.value : /^\d+$/.test(c.value),
            ),
        true,
        rule.filterMode !== null &&
            rule[rule.filterMode].every(Boolean) &&
            rule.cleanupCommands.every((command) => command.trim() !== ""),
    ];
    // Recheck edited regexes in Rust, not with the browser's different regex dialect.
    const unchecked = (step: Step, previous: Step) =>
        step.renames !== previous.renames && step.renames.some((row) => row.regular);
    const pending = [
        rule.patterns !== checked.patterns,
        unchecked(rule.before, checked.before),
        unchecked(rule.each, checked.each),
    ];
    const firstIncomplete = ready.findIndex((valid, i) => !valid || pending[i]);
    const unlocked = firstIncomplete < 0 ? reached : Math.min(reached, firstIncomplete);
    const canSave = unlocked === 4 && ready[4];
    const patch = (value: Partial<Rule>) => {
        setStepError("");
        setRule({ ...rule, ...value });
    };

    function select(index: number) {
        setStepError("");
        setActive(index);
        requestAnimationFrame(() => {
            const title =
                workflow.current?.querySelector<HTMLButtonElement>('[aria-expanded="true"]');
            title?.focus({ preventScroll: true });
            title?.scrollIntoView({ block: "start" });
        });
    }

    async function advance() {
        if (pending[active]) {
            const step = active === 1 ? rule.before : rule.each;
            const patterns =
                active === 0
                    ? rule.patterns
                    : step.renames.filter((row) => row.regular).map((row) => row.find);
            setChecking(true);
            try {
                await request("patterns/validate", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(patterns),
                });
                const key = (["patterns", "before", "each"] as const)[active];
                setChecked({ ...checked, [key]: rule[key] });
            } catch (e) {
                setStepError(String(e));
                return;
            } finally {
                setChecking(false);
            }
        }
        setReached(Math.max(reached, active + 1));
        select(active + 1);
    }

    function arrow(index: number) {
        const state = index === active ? "active" : index < unlocked ? "completed" : "disabled";
        return <StepArrow state={state} />;
    }

    function node(
        index: number,
        icon: ReactNode,
        title: string,
        summary: string,
        children: ReactNode,
    ) {
        const open = active === index;
        const disabled = index > unlocked;
        const completed = !open && (index < unlocked || canSave);
        return (
            <section
                className={"node" + (open ? " expanded" : "")}
                data-state={disabled ? "disabled" : completed ? "completed" : "available"}
            >
                <ButtonBase
                    className="nodeTitle"
                    disabled={disabled}
                    aria-expanded={open}
                    aria-current={open ? "step" : undefined}
                    onClick={() => select(index)}
                >
                    <span className="stepIcon">{completed ? <Check /> : icon}</span>
                    <span className="grow">
                        <strong>{title}</strong>
                        <small>{summary}</small>
                    </span>
                    <Expand className="caret" />
                </ButtonBase>
                {open && <div className="fields nodeBody">{children}</div>}
            </section>
        );
    }
    const count = (n: number, item: string) => `${n} ${item}${n === 1 ? "" : "s"}`;
    const summary = (step: Step) =>
        `${count(step.renames.length, "rename")} · ${count(step.commands.length, "command")}`;
    const pw = rule.passwords;
    const hasCommands =
        rule.before.commands.length + rule.each.commands.length + rule.cleanupCommands.length > 0;
    const original = rule.deleteOriginal ? "Delete the original on success" : "Keep the original";
    const cleanup = [
        rule.filterMode === "include" ? "Include" : "Exclude",
        rule.cleanupCommands.length ? count(rule.cleanupCommands.length, "command") : "",
        original,
    ]
        .filter(Boolean)
        .join(" · ");
    return (
        <Dialog
            open
            fullWidth
            maxWidth="md"
            onClose={busy || checking ? undefined : close}
            className="editor"
        >
            <DialogTitle>{mode} rule</DialogTitle>
            <DialogContent>
                <div className="workflow" ref={workflow} inert={busy || checking}>
                    {mode === "Import" && (hasCommands || rule.deleteOriginal) && (
                        <Alert severity="warning" sx={{ alignSelf: "stretch", mb: 1 }}>
                            {hasCommands &&
                                "Review the shell commands. They run as the server user. "}
                            {rule.deleteOriginal &&
                                "This rule deletes the download after extraction."}
                        </Alert>
                    )}
                    {node(
                        0,
                        <Match />,
                        "Match download",
                        rule.patterns.join(" or ") || "Choose the original filename pattern",
                        <>
                            {mode === "Import" && (
                                <Toggle
                                    label="Enable this rule after import"
                                    value={rule.enabled}
                                    change={(enabled) => patch({ enabled })}
                                />
                            )}
                            <div className="row pair">
                                <TextField
                                    label="Rule name"
                                    size="small"
                                    value={rule.name}
                                    required
                                    onChange={(e) => patch({ name: e.target.value })}
                                />
                                <TextField
                                    select
                                    size="small"
                                    label="Archive type"
                                    value={rule.archive}
                                    onChange={(e) =>
                                        patch({ archive: e.target.value as Rule["archive"] })
                                    }
                                >
                                    {["7z", "rar", "zip"].map((ext) => (
                                        <MenuItem key={ext} value={ext}>
                                            {ext}
                                        </MenuItem>
                                    ))}
                                </TextField>
                            </div>
                            <small>
                                Use Rust regex without / delimiters. Both 1111.{rule.archive} and
                                1111.{rule.archive}.002 match only as 1111. Unrecognized suffixes
                                stay in the filename. Any volume can trigger extraction once the set
                                is complete.
                            </small>
                            <Items
                                required
                                label="Filename regex"
                                rows={rule.patterns}
                                change={(patterns) => patch({ patterns })}
                            />
                        </>,
                    )}
                    {arrow(0)}
                    {node(
                        1,
                        <Tune />,
                        "Before extraction",
                        summary(rule.before),
                        <Preparation step={rule.before} change={(before) => patch({ before })} />,
                    )}
                    {arrow(1)}
                    <section
                        className="loopBlock"
                        aria-label="Layer loop"
                        data-disabled={unlocked < 2}
                    >
                        <div className="row loopHeader">
                            <span className="stepIcon">
                                <Loop />
                            </span>
                            <div className="grow">
                                <h3>Layer loop</h3>
                                <small>
                                    {rule.layers === 1
                                        ? "Extract a single layer."
                                        : "Each new layer uses the previous layer’s output."}
                                </small>
                            </div>
                            <TextField
                                size="small"
                                label="Maximum layers"
                                type="number"
                                disabled={unlocked < 2}
                                value={rule.layers || ""}
                                error={!layersValid}
                                helperText={!layersValid && "Choose 1–64 layers"}
                                slotProps={{ htmlInput: { min: 1, max: 64 } }}
                                onChange={(e) => {
                                    patch({ layers: Number(e.target.value) });
                                    setActive(2);
                                }}
                            />
                        </div>
                        {node(
                            2,
                            <Tune />,
                            "Prepare each layer",
                            `${count(rule.conditions.length, "condition")} · ${summary(rule.each)}`,
                            <>
                                <Conditions rule={rule} patch={patch} />
                                <h3 className="layerActions">Layer actions</h3>
                                <Preparation step={rule.each} change={(each) => patch({ each })}>
                                    <Toggle
                                        label="Auto-rename archives and numbered volumes"
                                        value={rule.autoRename}
                                        change={(autoRename) => patch({ autoRename })}
                                    />
                                </Preparation>
                            </>,
                        )}
                        {arrow(2)}
                        {node(
                            3,
                            <Unlock />,
                            "Extract each layer",
                            pw.length ? count(pw.length, "saved password") : "No password",
                            <>
                                <small>
                                    Try passwords from top to bottom, then try without a password.
                                    Saved locally in SQLite.
                                </small>
                                <Items
                                    kind="password"
                                    label="Password"
                                    rows={pw}
                                    change={(passwords) => patch({ passwords })}
                                />
                            </>,
                        )}
                    </section>
                    {arrow(3)}
                    {node(
                        4,
                        <Folder />,
                        "Clear up",
                        rule.filterMode === null ? "Choose Include or Exclude" : cleanup,
                        <ClearUp rule={rule} patch={patch} />,
                    )}
                </div>
            </DialogContent>
            {(stepError || error) && <Alert severity="error">{stepError || error}</Alert>}
            <DialogActions>
                <Button
                    disabled={busy || checking}
                    color="error"
                    variant="outlined"
                    onClick={close}
                >
                    Cancel
                </Button>
                <Button
                    disabled={busy || checking || !ready[active]}
                    variant="contained"
                    onClick={() =>
                        canSave ? save({ ...rule, passwords: pw.filter(Boolean) }) : advance()
                    }
                >
                    {canSave ? "Save" : "Next"}
                </Button>
            </DialogActions>
        </Dialog>
    );
}
