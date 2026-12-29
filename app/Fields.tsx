import Button from "@mui/material/Button";
import IconButton from "@mui/material/IconButton";
import MenuItem from "@mui/material/MenuItem";
import TextField from "@mui/material/TextField";
import Switch from "@mui/material/Switch";
import FormControlLabel from "@mui/material/FormControlLabel";
import Up from "@mui/icons-material/ArrowUpwardRounded";
import Down from "@mui/icons-material/ArrowDownwardRounded";
import Remove from "@mui/icons-material/RemoveCircleOutlineRounded";
import Add from "@mui/icons-material/AddRounded";
import { move, type Replacement } from "./model";

export function Toggle({
    label,
    value,
    change,
}: {
    label: string;
    value: boolean;
    change: (value: boolean) => void;
}) {
    return (
        <FormControlLabel
            label={label}
            control={<Switch checked={value} onChange={(e) => change(e.target.checked)} />}
        />
    );
}

export function Order({
    index,
    count,
    onMove,
}: {
    index: number;
    count: number;
    onMove: (delta: number) => void;
}) {
    return (
        <>
            <IconButton
                size="small"
                aria-label="Move up"
                disabled={!index}
                onClick={() => onMove(-1)}
            >
                <Up fontSize="small" />
            </IconButton>
            <IconButton
                size="small"
                aria-label="Move down"
                disabled={index + 1 === count}
                onClick={() => onMove(1)}
            >
                <Down fontSize="small" />
            </IconButton>
        </>
    );
}

export function Replacements({
    rows,
    change,
    paths = false,
}: {
    rows: Replacement[];
    change: (rows: Replacement[]) => void;
    paths?: boolean;
}) {
    const update = (i: number, patch: Partial<Replacement>) =>
        change(rows.map((row, j) => (j === i ? { ...row, ...patch } : row)));
    return (
        <div className="fields">
            {rows.map((row, i) => (
                <div className="replacement" key={i}>
                    <TextField
                        select
                        size="small"
                        label="Mode"
                        value={row.regular ? "regex" : "normal"}
                        onChange={(e) => update(i, { regular: e.target.value === "regex" })}
                    >
                        <MenuItem value="normal">Normal</MenuItem>
                        <MenuItem value="regex">Regex</MenuItem>
                    </TextField>
                    <TextField
                        size="small"
                        label="Find"
                        value={row.find}
                        placeholder={paths ? "/downloads/" : "old-"}
                        onChange={(e) => update(i, { find: e.target.value })}
                    />
                    <TextField
                        size="small"
                        label="Replace"
                        value={row.replace}
                        placeholder={paths ? "/Volumes/NAS/" : "new-"}
                        onChange={(e) => update(i, { replace: e.target.value })}
                    />
                    <div className="row">
                        <Order
                            index={i}
                            count={rows.length}
                            onMove={(d) => change(move(rows, i, d))}
                        />
                        <IconButton
                            aria-label="Remove replacement"
                            size="small"
                            color="error"
                            onClick={() => change(rows.filter((_, j) => i !== j))}
                        >
                            <Remove fontSize="small" />
                        </IconButton>
                    </div>
                </div>
            ))}
            {rows.some((row) => row.regular) && (
                <small>Regex matches the start. Use $1 or $&#123;name&#125; for captures.</small>
            )}
            <Button
                color="inherit"
                variant="outlined"
                startIcon={<Add />}
                onClick={() => change([...rows, { regular: false, find: "", replace: "" }])}
            >
                {paths ? "Add path mapping" : "Add rename step"}
            </Button>
        </div>
    );
}

export function Mark() {
    return (
        <svg
            className="mark"
            aria-hidden="true"
            width="40"
            height="40"
            viewBox="0 0 40 40"
            fill="none"
        >
            <rect width="40" height="40" rx="12" fill="currentColor" />
            <g stroke="#143f41" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M8 17.5 20 23l12-5.5M8 17.5V27l12 5.5L32 27v-9.5M20 23v9.5M8 17.5l5-2.4m19 2.4-5-2.4" />
                <path d="M20 7v10m-4.2-4.2L20 17l4.2-4.2" />
            </g>
        </svg>
    );
}
