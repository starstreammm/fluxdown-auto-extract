export type Replacement = { regular: boolean; find: string; replace: string };
export type Step = { renames: Replacement[]; commands: string[] };
export type Condition = {
    item: "layer" | "count" | "filenames";
    op: string;
    value: string;
};

export type Rule = {
    name: string;
    enabled: boolean;
    patterns: string[];
    archive: "7z" | "rar" | "zip";
    before: Step;
    layers: number;
    each: Step;
    autoRename: boolean;
    conditions: Condition[];
    matchAll: boolean;
    breakOnMatch: boolean;
    passwords: string[];
    filterMode: "include" | "exclude" | null;
    include: string[];
    exclude: string[];
    cleanupCommands: string[];
    deleteOriginal: boolean;
};

export const newRule = (): Rule => ({
    name: "",
    enabled: true,
    patterns: [""],
    archive: "7z",
    before: { renames: [], commands: [] },
    layers: 1,
    each: { renames: [], commands: [] },
    autoRename: false,
    conditions: [],
    matchAll: true,
    breakOnMatch: true,
    passwords: [],
    filterMode: "exclude",
    include: [],
    exclude: [],
    cleanupCommands: [],
    deleteOriginal: false,
});

export type Config = {
    configured: boolean;
    host: string | null;
    engine: "auto" | "7zz" | "7z";
    manualOrder: boolean;
    mappings: Replacement[];
    rules: Rule[];
};
export type Settings = { config: Config; header: string; value: string; engines: string[] };
export type TaskEvent = {
    id: number;
    created: number;
    status: "running" | "completed" | "skipped" | "failed";
    filename: string;
    rule: string;
    detail: string;
};

export async function request(path: string, init?: RequestInit) {
    const response = await fetch("/api/" + path, init);
    if (!response.ok) throw new Error((await response.text()) || response.statusText);
    return response;
}

export function move<T>(items: T[], index: number, delta: number) {
    const next = [...items];
    next.splice(index + delta, 0, ...next.splice(index, 1));
    return next;
}
