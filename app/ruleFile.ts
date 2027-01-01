import type { Rule } from "./model";

export function exportRule(rule: Rule) {
    const file = new Blob([JSON.stringify(rule, null, 4)], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(file);
    link.download = rule.name.trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, "_") + ".json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringList(value: unknown): value is string[] {
    return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isStep(value: unknown) {
    return (
        isObject(value) &&
        isStringList(value.commands) &&
        Array.isArray(value.renames) &&
        value.renames.every(
            (row) =>
                isObject(row) &&
                typeof row.regular === "boolean" &&
                typeof row.find === "string" &&
                typeof row.replace === "string",
        )
    );
}

// Check the editor's input shape locally. The server validates regexes and commands on save.
function isRule(value: unknown): value is Rule {
    return (
        isObject(value) &&
        typeof value.name === "string" &&
        typeof value.enabled === "boolean" &&
        isStringList(value.patterns) &&
        value.patterns.length > 0 &&
        (value.archive === "7z" || value.archive === "rar" || value.archive === "zip") &&
        isStep(value.before) &&
        Number.isInteger(value.layers) &&
        isStep(value.each) &&
        typeof value.autoRename === "boolean" &&
        Array.isArray(value.conditions) &&
        value.conditions.every(
            (c) =>
                isObject(c) &&
                (c.item === "layer" || c.item === "count" || c.item === "filenames") &&
                typeof c.op === "string" &&
                typeof c.value === "string",
        ) &&
        typeof value.matchAll === "boolean" &&
        typeof value.breakOnMatch === "boolean" &&
        isStringList(value.passwords) &&
        (value.filterMode === "include" ||
            value.filterMode === "exclude" ||
            value.filterMode === null) &&
        isStringList(value.include) &&
        isStringList(value.exclude) &&
        isStringList(value.cleanupCommands) &&
        typeof value.deleteOriginal === "boolean"
    );
}

export async function importRule(file: File): Promise<Rule> {
    if (!/\.json$/i.test(file.name)) throw new Error("Choose a .json file.");
    const text = await file.text();
    let rule: unknown;
    try {
        rule = JSON.parse(text);
    } catch {
        throw new Error("The selected file is not valid JSON.");
    }
    if (!isRule(rule)) throw new Error("Choose a JSON file exported from a rule card.");
    return rule;
}
