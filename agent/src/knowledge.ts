// Keeps an up-to-date copy of the site's content in memory. Visitors' questions never touch the database directly.
import { createHash } from "node:crypto";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import type { Config } from "./config.ts";
import { loadSource, type Loaded } from "./connectors/index.ts";
import { toChunks, type Doc } from "./documents.ts";
import { SearchIndex } from "./search.ts";
import type { Vectors } from "./vectors.ts";

/** Raise this when content is read differently, such as with a new rule for what is private: older copies are then read again. */
const READER = 2;

interface SourceState { name: string; loaded?: Loaded; loadedAt?: number; error?: string }

export class Knowledge {
  index = new SearchIndex([]);
  docs: Doc[] = [];
  /** Changes whenever any of the content changes. */
  version = "";
  /** Search by meaning, once it has finished loading. */
  vectors: Vectors | null = null;
  readonly states: SourceState[];
  private config: Config;
  private timer?: NodeJS.Timeout;
  private file?: string;
  /** `file` keeps the last good copy, so that a restart does not leave visitors waiting while a large site is read again. */
  constructor(config: Config, file?: string) {
    this.config = config;
    this.file = file;
    this.states = config.sources.map((s, i) => ({ name: `${i + 1}. ${s.type}` }));
    if (file) try {
      const saved = JSON.parse(readFileSync(file, "utf8"));
      if (saved.reader === READER && saved.sources === JSON.stringify(config.sources)) { this.states.forEach((s, i) => Object.assign(s, saved.states[i])); this.build(); }
    } catch { /* no copy yet, or not a usable one: the site is read as usual */ }
  }

  static save(file: string, config: Config, states: { loaded?: Loaded; loadedAt?: number }[]) {
    writeFileSync(`${file}.new`, JSON.stringify({ reader: READER, sources: JSON.stringify(config.sources), states: states.map(({ loaded, loadedAt }) => ({ loaded, loadedAt })) }));
    renameSync(`${file}.new`, file);
  }

  /** Whether every source was read in full. If not, nothing may be counted or called the cheapest. */
  get complete() { return this.states.every((s) => s.loaded && !s.loaded.incomplete); }
  get siteUrl() { return this.config.siteUrl; }
  get ready() { return this.index.chunks.length > 0; }

  async refresh(log: (line: string) => void = () => {}): Promise<void> {
    let changed = false;
    await Promise.all(this.config.sources.map(async (source, i) => {
      const state = this.states[i];
      try {
        const loaded = await loadSource(source, this.config.siteUrl);
        // A source that suddenly returns nothing is far more likely to be broken than to be truly empty.
        if (!loaded.docs.length && state.loaded?.docs.length) throw new Error("returned no content; keeping the previous copy");
        const before = state.loaded;
        const emptied = Object.entries(loaded.parts ?? {}).find(([name, n]) => n === 0 && before?.parts?.[name]);
        if (emptied) throw new Error(`${emptied[0]} suddenly has no rows; keeping the previous copy`);
        const lost = new Set(loaded.failedUrls ?? []);
        const have = new Set(loaded.docs.map((d) => d.url));
        const kept = before?.docs.filter((d) => lost.has(d.url) && !have.has(d.url)) ?? [];
        if (kept.length) {
          loaded.docs.push(...kept);
          loaded.notes.push(`kept the previous copy of ${kept.length} pages that could not be opened`);
          if (kept.length === lost.size && !before!.incomplete) loaded.incomplete = false;
        }
        for (const n of loaded.notes) if (!before?.notes.includes(n)) log(`note, source ${state.name}: ${n}`);
        state.loaded = loaded;
        state.loadedAt = Date.now();
        state.error = loaded.docs.length ? undefined : "no usable content";
        changed = true;
      } catch (e) {
        // One broken source must not take away the others, or the last good copy of itself.
        state.error = (e as Error).message || String((e as any).code ?? e);
        log(`source ${state.name} failed: ${state.error}`);
      }
    }));
    if (!changed) return;
    if (this.file) try { Knowledge.save(this.file, this.config, this.states); } catch (e) { log(`could not save a copy of the content: ${(e as Error).message}`); }
    if (!this.build()) return; // nothing new: keep the index that is already built
    void this.vectors?.index(this.index.chunks).catch((e) => log(`search by meaning could not be updated: ${e.message}`));
  }

  /** The site's own questions, offered while a visitor types. Short, so that the chat still loads at once. */
  ownQuestions(limit = 300): string[] { return [...this.index.questions.values()].map((q) => q.text).filter((q) => q.length <= 90).slice(0, limit); }

  /** Uses content that has just been read, instead of reading it again. */
  use(loaded: Loaded[]) { this.states.forEach((s, i) => { s.loaded = loaded[i]; s.loadedAt = Date.now(); }); this.build(); }

  private build(): boolean {
    this.docs = this.states.flatMap((s) => s.loaded?.docs ?? []);
    const chunks = toChunks(this.docs);
    const version = createHash("sha256").update(JSON.stringify(chunks)).digest("base64url").slice(0, 16);
    if (version === this.version) return false;
    this.version = version;
    this.index = new SearchIndex(chunks, this.config.synonyms);
    return true;
  }

  async useVectors(vectors: Vectors | null) {
    if (!vectors) return;
    this.vectors = vectors;
    await vectors.index(this.index.chunks);
  }

  /** Refreshes on a timer, and never starts a refresh while one is still running. */
  keepFresh(log: (line: string) => void) {
    const next = () => { this.timer = setTimeout(async () => { await this.refresh(log).catch((e) => log(String(e))); next(); }, this.ready ? this.config.refreshMinutes * 60_000 : 15_000); };
    next();
  }
  stop() { clearTimeout(this.timer); }
}
