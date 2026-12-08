import fs from "node:fs";
import path from "node:path";
import { emptyStore, type Store, type StoreData } from "./types";

/** A single JSON file, written atomically (temp file then rename). Fine for one process. */
export function jsonFileStore(file: string): Store {
  const load = (): StoreData => {
    if (!fs.existsSync(file)) return emptyStore();
    return { ...emptyStore(), ...JSON.parse(fs.readFileSync(file, "utf8")) };
  };
  const save = (data: StoreData) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, file);
  };
  return {
    read: load,
    update(fn) {
      const data = load();
      const result = fn(data);
      save(data);
      return result;
    },
  };
}

export function memoryStore(initial: StoreData = emptyStore()): Store {
  let data = structuredClone(initial);
  return {
    read: () => structuredClone(data),
    update(fn) {
      const draft = structuredClone(data);
      const result = fn(draft);
      data = draft;
      return result;
    },
  };
}
