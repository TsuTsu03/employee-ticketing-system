// Stands in for @supabase/ssr and @supabase/supabase-js in route tests. Each call
// becomes SQL on the in-memory Postgres in session.db, run as the same database
// role Supabase would use, so the real policies and constraints answer.
// It covers only the calls the routes make.
import type { PGlite } from '@electric-sql/pglite';

import { actAs, type DbRole } from './db.ts';

export type TestUser = {
  id: string;
  email?: string;
  email_confirmed_at?: string;
  user_metadata: Record<string, unknown>;
};

export const session: { db: PGlite; user: TestUser | null; outage: boolean } = {
  db: undefined as unknown as PGlite,
  user: null,
  outage: false,
};

type Result = { data: unknown; error: { code?: string; message: string } | null };
type Row = Record<string, unknown>;

class Query implements PromiseLike<Result> {
  private verb: 'select' | 'insert' | 'update' | 'upsert' = 'select';
  private columns = '*';
  private row: Row = {};
  private where: string[] = [];
  private params: unknown[] = [];
  private tail = '';
  private sort: string[] = [];
  private shape: 'many' | 'one' | 'maybe' = 'many';
  private returning = false;

  private table: string;
  private run: (sql: string, params: unknown[]) => Promise<Row[]>;

  constructor(table: string, run: (sql: string, params: unknown[]) => Promise<Row[]>) {
    this.table = table;
    this.run = run;
  }

  private bind(value: unknown) {
    this.params.push(
      value !== null && typeof value === 'object' && !Array.isArray(value)
        ? JSON.stringify(value)
        : value
    );
    return `$${this.params.length}`;
  }
  private write(verb: 'insert' | 'update' | 'upsert', row: Row) {
    this.verb = verb;
    this.row = row;
    return this;
  }
  insert(row: Row) {
    return this.write('insert', row);
  }
  update(row: Row) {
    return this.write('update', row);
  }
  upsert(row: Row) {
    return this.write('upsert', row);
  }
  select(columns = '*') {
    this.columns = columns;
    this.returning = true;
    return this;
  }
  eq(column: string, value: unknown) {
    this.where.push(`${column} = ${this.bind(value)}`);
    return this;
  }
  gte(column: string, value: unknown) {
    this.where.push(`${column} >= ${this.bind(value)}`);
    return this;
  }
  lte(column: string, value: unknown) {
    this.where.push(`${column} <= ${this.bind(value)}`);
    return this;
  }
  in(column: string, values: string[]) {
    this.where.push(`${column} = any(${this.bind(values)}::uuid[])`);
    return this;
  }
  is(column: string, value: null) {
    this.where.push(`${column} is ${value}`);
    return this;
  }
  order(column: string, options?: { ascending?: boolean }) {
    this.sort.push(`${column} ${options?.ascending === false ? 'desc' : 'asc'}`);
    return this;
  }
  limit(n: number) {
    this.tail = ` limit ${n}`;
    return this;
  }
  range(from: number, to: number) {
    this.tail = ` limit ${to - from + 1} offset ${from}`;
    return this;
  }
  overrideTypes() {
    return this;
  }
  single() {
    this.shape = 'one';
    return this;
  }
  maybeSingle() {
    this.shape = 'maybe';
    return this;
  }

  private sql() {
    const where = this.where.length ? ` where ${this.where.join(' and ')}` : '';
    const returning = this.returning ? ` returning ${this.columns}` : '';
    const sort = this.sort.length ? ` order by ${this.sort.join(', ')}` : '';
    if (this.verb === 'select')
      return `select ${this.columns} from ${this.table}${where}${sort}${this.tail}`;

    const entries = Object.entries(this.row).filter(([, value]) => value !== undefined);
    if (this.verb === 'update') {
      const set = entries.map(([column, value]) => `${column} = ${this.bind(value)}`).join(', ');
      return `update ${this.table} set ${set}${where}${returning}`;
    }
    const columns = entries.map(([column]) => column).join(', ');
    const values = entries.map(([, value]) => this.bind(value)).join(', ');
    const merge = entries.map(([column]) => `${column} = excluded.${column}`).join(', ');
    const conflict = this.verb === 'upsert' ? ` on conflict (id) do update set ${merge}` : '';
    return `insert into ${this.table} (${columns}) values (${values})${conflict}${returning}`;
  }

  private async execute(): Promise<Result> {
    try {
      const rows = await this.run(this.sql(), this.params);
      if (this.shape === 'many') return { data: rows, error: null };
      if (rows.length === 1) return { data: rows[0], error: null };
      if (rows.length === 0 && this.shape === 'maybe') return { data: null, error: null };
      return { data: null, error: { code: 'PGRST116', message: `${rows.length} rows` } };
    } catch (e) {
      return { data: null, error: e as { code?: string; message: string } };
    }
  }
  then<A = Result, B = never>(
    ok?: ((value: Result) => A | PromiseLike<A>) | null,
    fail?: ((reason: unknown) => B | PromiseLike<B>) | null
  ) {
    return this.execute().then(ok, fail);
  }
}

function client(role: () => DbRole, userId: () => string | null) {
  const run = (sql: string, params: unknown[]) =>
    actAs(session.db, role(), userId(), async (tx) => (await tx.query<Row>(sql, params)).rows);
  return {
    from: (table: string) => new Query(table, run),
    async rpc(name: string, args: Row): Promise<Result> {
      const names = Object.keys(args).map((key, i) => `${key} => $${i + 1}`);
      try {
        const [row] = await run(
          `select ${name}(${names.join(', ')}) as result`,
          Object.values(args)
        );
        return { data: row.result, error: null };
      } catch (e) {
        return { data: null, error: e as { code?: string; message: string } };
      }
    },
    auth: {
      getUser: async () =>
        session.outage
          ? {
              data: { user: null },
              error: { name: 'AuthRetryableFetchError', message: 'fetch failed' },
            }
          : { data: { user: session.user }, error: null },
      admin: {
        async inviteUserByEmail(email: string) {
          const { rows } = await session.db.query<{ id: string }>(
            'insert into auth.users (email) values ($1) on conflict do nothing returning id',
            [email]
          );
          return rows[0]
            ? { data: { user: rows[0] }, error: null }
            : {
                data: { user: null },
                error: { code: 'email_exists', status: 422, message: 'exists' },
              };
        },
      },
    },
  };
}

/** @supabase/ssr: acts as whoever is signed in. */
export const createServerClient = () =>
  client(
    () => (session.user ? 'authenticated' : 'anon'),
    () => session.user?.id ?? null
  );

/** @supabase/supabase-js: only used by the app with the service role key. */
export const createClient = () =>
  client(
    () => 'service_role',
    () => null
  );

export const isAuthRetryableFetchError = (error: unknown) =>
  (error as { name?: string } | null)?.name === 'AuthRetryableFetchError';
