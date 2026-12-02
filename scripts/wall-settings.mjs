import { readFileSync, renameSync, writeFileSync } from "node:fs";

export function wallSettings(file) {
  let values = {};
  try {
    const saved = JSON.parse(readFileSync(file, "utf8"));
    if (saved?.mode === "pulse" || saved?.mode === "blush") values.mode = saved.mode;
    if (typeof saved?.skeletons === "boolean") values.skeletons = saved.skeletons;
  } catch (error) {
    if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
  }
  return {
    get(key) { return values[key]; },
    set(key, value) {
      if (values[key] === value) return;
      const next = { ...values, [key]: value };
      const temp = `${file}.${process.pid}.tmp`;
      writeFileSync(temp, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
      renameSync(temp, file);
      values = next;
    },
  };
}
