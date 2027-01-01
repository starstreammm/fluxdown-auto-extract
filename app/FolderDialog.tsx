import { useEffect, useState } from "react";
import Alert from "@mui/material/Alert";
import Breadcrumbs from "@mui/material/Breadcrumbs";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import IconButton from "@mui/material/IconButton";
import LinearProgress from "@mui/material/LinearProgress";
import Link from "@mui/material/Link";
import List from "@mui/material/List";
import ListItemButton from "@mui/material/ListItemButton";
import ListItemIcon from "@mui/material/ListItemIcon";
import ListItemText from "@mui/material/ListItemText";
import Back from "@mui/icons-material/ArrowBackRounded";
import Folder from "@mui/icons-material/FolderOutlined";
import Refresh from "@mui/icons-material/RefreshRounded";
import { request } from "./model";

type Listing = { path: string; folders: string[]; files: number };

type Props = { close: () => void } & (
    { initial: string; select: (path: string) => void } | { queued: (count: number) => void }
);

export default function FolderDialog(props: Props) {
    const { close } = props;
    const run = "queued" in props;
    const [folder, setFolder] = useState(() => {
        if (run) return "";
        const path = props.initial.replaceAll("\\", "/");
        return /^(\/|[A-Za-z]:\/)/.test(path) ? path : "";
    });
    const [refresh, setRefresh] = useState(0);
    const [listing, setListing] = useState<Listing>();
    const [failure, setFailure] = useState("");
    const [busy, setBusy] = useState(false);
    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        async function load() {
            try {
                const response = await request("folders?" + new URLSearchParams({ path: folder }), {
                    signal,
                });
                const data: Listing = await response.json();
                if (!signal.aborted) setListing(data);
            } catch (e) {
                if (!signal.aborted) setFailure(String(e));
            }
        }
        void load();
        return () => controller.abort();
    }, [folder, refresh]);

    function navigate(next: string) {
        setListing(undefined);
        setFailure("");
        setFolder(next);
        if (next === folder) setRefresh((count) => count + 1);
    }

    const path = listing?.path ?? folder;
    async function choose() {
        if (!run) {
            props.select(path);
            return;
        }
        setBusy(true);
        setFailure("");
        try {
            const response = await request("run", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ path }),
            });
            const result: { queued: number } = await response.json();
            props.queued(result.queued);
        } catch (e) {
            setFailure(String(e));
            setBusy(false);
        }
    }
    const parts = path.split("/").filter(Boolean);
    const root = path.startsWith("/") ? "/" : "";
    const crumbs = [root, ...parts];
    const prefix = (index: number) => (index ? root + parts.slice(0, index).join("/") + "/" : "");
    return (
        <Dialog open fullWidth maxWidth="sm" onClose={busy ? undefined : close}>
            <DialogTitle>
                <Folder />
                {run ? "Run rules in folder" : "Choose replacement folder"}
            </DialogTitle>
            <DialogContent>
                <div className="row">
                    <IconButton
                        size="small"
                        aria-label="Parent folder"
                        disabled={busy || !parts.length}
                        onClick={() => navigate(prefix(parts.length - 1))}
                    >
                        <Back fontSize="small" />
                    </IconButton>
                    <Breadcrumbs
                        className="grow"
                        aria-label="Server path"
                        maxItems={crumbs.length}
                        sx={{
                            "& .MuiBreadcrumbs-li": { minWidth: 0 },
                            "& .MuiBreadcrumbs-separator:nth-child(2)": {
                                display: root ? "none" : "flex",
                            },
                        }}
                    >
                        {crumbs.map((name, i) => (
                            <Link
                                key={i}
                                component="button"
                                disabled={busy}
                                underline="hover"
                                color={i === parts.length ? "text.primary" : "inherit"}
                                aria-current={i === parts.length ? "location" : undefined}
                                onClick={() => navigate(prefix(i))}
                            >
                                {name || "Server"}
                            </Link>
                        ))}
                    </Breadcrumbs>
                    <IconButton
                        size="small"
                        aria-label="Refresh folder"
                        disabled={busy}
                        onClick={() => navigate(folder)}
                    >
                        <Refresh fontSize="small" />
                    </IconButton>
                </div>
                {!listing && !failure && <LinearProgress aria-label="Reading folder" />}
                {failure && <Alert severity="error">{failure}</Alert>}
                <List dense key={path} sx={{ height: "36vh", overflow: "auto", my: 1 }}>
                    {listing?.folders.map((name) => (
                        <ListItemButton
                            key={name}
                            disabled={busy}
                            onClick={() => navigate(path + name + "/")}
                        >
                            <ListItemIcon>
                                <Folder />
                            </ListItemIcon>
                            <ListItemText primary={name} />
                        </ListItemButton>
                    ))}
                    {listing && !listing.folders.length && <small>No subfolders.</small>}
                </List>
                {run && listing?.path && (
                    <small>
                        {listing.files} {listing.files === 1 ? "file" : "files"} in this folder.
                        Subfolders are skipped. The first matching enabled rule can run commands and
                        delete originals.
                    </small>
                )}
            </DialogContent>
            <DialogActions>
                <Button disabled={busy} onClick={close}>
                    Cancel
                </Button>
                <Button
                    variant="contained"
                    disabled={busy || !listing?.path || (run && !listing.files)}
                    onClick={choose}
                >
                    {busy ? "Queuing…" : run ? "Run" : "Use this folder"}
                </Button>
            </DialogActions>
        </Dialog>
    );
}
