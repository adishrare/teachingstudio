/**
 * A small stand-in for the parts of supabase-js that the app's data layer uses
 * (from/select/eq/in/order/range/maybeSingle/insert/upsert/update/delete/match/rpc),
 * executing real SQL on PostgreSQL as the "authenticated" role with the user's id,
 * so row-level security, constraints and triggers apply exactly as on Supabase.
 * Test-only; never shipped.
 */
import type { Client } from "pg";

const typeCache = new Map<string, Record<string, string>>();

type Filter = { col: string; op: "eq" | "in"; val: unknown };
type Result = { data: any; error: { message: string } | null };

const ident = (s: string) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw new Error(`bad identifier ${s}`);
  return `"${s}"`;
};

class Query implements PromiseLike<Result> {
  private filters: Filter[] = [];
  private orderCol: string | null = null;
  private rangeFrom: number | null = null;
  private rangeTo: number | null = null;
  private single = false;
  private kind: "select" | "insert" | "upsert" | "update" | "delete" = "select";
  private cols = "*";
  private rows: Record<string, unknown>[] = [];
  private onConflict = "id";

  constructor(private db: Client, private userId: string, private table: string) {}

  select(cols = "*") {
    this.cols = cols;
    return this;
  }
  insert(rows: Record<string, unknown> | Record<string, unknown>[]) {
    this.kind = "insert";
    this.rows = Array.isArray(rows) ? rows : [rows];
    return this;
  }
  upsert(rows: Record<string, unknown> | Record<string, unknown>[], opts?: { onConflict?: string }) {
    this.kind = "upsert";
    this.rows = Array.isArray(rows) ? rows : [rows];
    this.onConflict = opts?.onConflict ?? "id";
    return this;
  }
  update(row: Record<string, unknown>) {
    this.kind = "update";
    this.rows = [row];
    return this;
  }
  delete() {
    this.kind = "delete";
    return this;
  }
  eq(col: string, val: unknown) {
    this.filters.push({ col, op: "eq", val });
    return this;
  }
  in(col: string, val: unknown[]) {
    this.filters.push({ col, op: "in", val });
    return this;
  }
  match(obj: Record<string, unknown>) {
    for (const [k, v] of Object.entries(obj)) this.eq(k, v);
    return this;
  }
  order(col: string) {
    this.orderCol = col;
    return this;
  }
  range(from: number, to: number) {
    this.rangeFrom = from;
    this.rangeTo = to;
    return this;
  }
  maybeSingle() {
    this.single = true;
    return this;
  }

  private where(params: unknown[]): string {
    if (!this.filters.length) return "";
    const parts = this.filters.map((f) => {
      params.push(f.val);
      return f.op === "eq" ? `${ident(f.col)} = $${params.length}` : `${ident(f.col)}::text = any($${params.length}::text[])`;
    });
    return ` where ${parts.join(" and ")}`;
  }

  private types: Record<string, string> = {};

  /** Like PostgREST: JSON values go to jsonb columns as JSON, arrays to array columns as arrays. */
  private value(col: string, v: unknown): unknown {
    if (v === null || v === undefined) return null;
    if (this.types[col] === "jsonb" || this.types[col] === "json") return JSON.stringify(v);
    return v;
  }

  private async loadTypes() {
    const cached = typeCache.get(this.table);
    if (cached) {
      this.types = cached;
      return;
    }
    const r = await this.db.query(
      "select column_name, data_type from information_schema.columns where table_schema = 'public' and table_name = $1",
      [this.table]
    );
    this.types = Object.fromEntries(r.rows.map((x) => [x.column_name, x.data_type]));
    typeCache.set(this.table, this.types);
  }

  private async run(): Promise<Result> {
    await this.loadTypes();
    const params: unknown[] = [];
    let text = "";
    const t = `public.${ident(this.table)}`;
    if (this.kind === "select") {
      const cols = this.cols === "*" ? "*" : this.cols.split(",").map((c) => ident(c.trim())).join(", ");
      text = `select ${cols} from ${t}${this.where(params)}`;
      if (this.orderCol) text += ` order by ${ident(this.orderCol)}`;
      if (this.rangeFrom !== null) text += ` offset ${this.rangeFrom} limit ${this.rangeTo! - this.rangeFrom + 1}`;
    } else if (this.kind === "insert" || this.kind === "upsert") {
      if (!this.rows.length) return { data: [], error: null };
      const cols = Object.keys(this.rows[0]!);
      const values = this.rows
        .map((r) => `(${cols.map((c) => (params.push(this.value(c, r[c])), `$${params.length}`)).join(", ")})`)
        .join(", ");
      text = `insert into ${t} (${cols.map(ident).join(", ")}) values ${values}`;
      if (this.kind === "upsert") {
        const conflict = this.onConflict.split(",").map((c) => c.trim());
        const updates = cols.filter((c) => !conflict.includes(c)).map((c) => `${ident(c)} = excluded.${ident(c)}`);
        text += ` on conflict (${conflict.map(ident).join(", ")}) ${updates.length ? `do update set ${updates.join(", ")}` : "do nothing"}`;
      }
    } else if (this.kind === "update") {
      const row = this.rows[0]!;
      const sets = Object.keys(row).map((c) => (params.push(this.value(c, row[c])), `${ident(c)} = $${params.length}`));
      text = `update ${t} set ${sets.join(", ")}${this.where(params)}`;
    } else {
      text = `delete from ${t}${this.where(params)}`;
    }
    return asUser(this.db, this.userId, async () => {
      const r = await this.db.query(text, params);
      return this.single ? r.rows[0] ?? null : r.rows;
    });
  }

  then<A = Result, B = never>(ok?: ((v: Result) => A | PromiseLike<A>) | null, fail?: ((e: unknown) => B | PromiseLike<B>) | null) {
    return this.run().then(ok, fail);
  }
}

async function asUser(db: Client, userId: string, fn: () => Promise<unknown>): Promise<Result> {
  await db.query("begin");
  try {
    await db.query("set local role authenticated");
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
    const data = await fn();
    await db.query("commit");
    return { data, error: null };
  } catch (e) {
    await db.query("rollback");
    return { data: null, error: { message: e instanceof Error ? e.message : String(e) } };
  }
}

export function fakeSupabase(db: Client, userId: string) {
  return {
    from: (table: string) => new Query(db, userId, table),
    rpc: async (fn: string, args: Record<string, unknown>) => {
      const keys = Object.keys(args);
      const call = `select public.${ident(fn)}(${keys.map((k, i) => `${ident(k)} => $${i + 1}`).join(", ")}) as r`;
      const res = await asUser(db, userId, async () => (await db.query(call, keys.map((k) => args[k]))).rows[0].r);
      return res;
    },
  } as any;
}
