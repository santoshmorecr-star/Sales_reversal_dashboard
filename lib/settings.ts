import { getJSON, locked, setJSON, version } from "./store";

export type Settings = {
  match?: string; // text that marks a row as a sales reversal (overrides the default wording)
  tools?: Record<string, string>; // tool chosen by hand, per panel
  discovered?: Record<string, string>; // tool found automatically, per panel
};

// Routes are bundled separately, so "did the settings change" is read from storage
export const settingsVersion = () => version("settings");

export async function readSettings(): Promise<Settings> {
  return (await getJSON<Settings>("settings")) ?? {};
}

export function writeSettings(patch: (s: Settings) => Settings) {
  return locked("settings", async () => {
    const next = patch(await readSettings());
    await setJSON("settings", next);
    return next;
  });
}
