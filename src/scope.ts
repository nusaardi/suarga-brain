// Which ids a given library text actually shows the model. The checker accepts an id only if the pack in
// use contains it: a reference id is invalid on pack S (no references there) even though the card exists.
export interface PackScope {
  styles: Set<string>;
  techniques: Set<string>;
  formats: Set<string>;
  hookFormulas: Set<string>;
  refs: Set<string>;
  assets: Set<string>;
  hooks: Set<string>;
}

/** The JSON lines of one "=== NAME (" section of a pack. */
export function sectionLines(text: string, name: string): string[] {
  const head = text.indexOf(`\n=== ${name.toUpperCase()} (`);
  if (head < 0) return [];
  const start = text.indexOf("\n", head + 2) + 1;
  const end = text.indexOf("\n\n===", start);
  return text.slice(start, end < 0 ? undefined : end).split("\n").filter(Boolean);
}

const idOf = (line: string, key: string): string | null => {
  const m = new RegExp(`^\\{"${key}":"([^"]+)"`).exec(line) ?? new RegExp(`"${key}":"([^"]+)"`).exec(line);
  return m ? m[1]! : null;
};

const scopes = new Map<string, PackScope>();

export function packScope(text: string): PackScope {
  // Packs are megabytes; parse each distinct text once per process.
  const key = `${text.length}:${text.slice(-200)}:${text.slice(0, 200)}`;
  const hit = scopes.get(key);
  if (hit) return hit;
  const s: PackScope = { styles: new Set(), techniques: new Set(), formats: new Set(), hookFormulas: new Set(), refs: new Set(), assets: new Set(), hooks: new Set() };
  for (const l of sectionLines(text, "catalogs")) {
    const id = idOf(l, "style");
    if (id) s.styles.add(id);
  }
  for (const l of sectionLines(text, "techniques")) {
    const id = idOf(l, "id");
    if (id) s.techniques.add(id);
  }
  for (const l of sectionLines(text, "formats")) {
    const id = idOf(l, "id");
    if (!id) continue;
    if (l.startsWith('{"kind":"format"')) s.formats.add(id);
    else if (l.startsWith('{"kind":"hook-formula"')) s.hookFormulas.add(id);
  }
  for (const l of sectionLines(text, "references")) {
    const id = idOf(l, "ref");
    if (id) s.refs.add(id);
  }
  for (const [name, set] of [["assets", s.assets], ["hooks", s.hooks]] as const)
    for (const l of sectionLines(text, name)) {
      const m = /^\[([^\]]+)\]/.exec(l);
      if (m) set.add(m[1]!);
    }
  scopes.set(key, s);
  return s;
}
