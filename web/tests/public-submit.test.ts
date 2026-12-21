/**
 * Veřejné odeslání připomínky (/odeslat/…): limity podle IP a e-mailu se stavem 429,
 * délka textu, původ požadavku. A žádost o odkaz pro přihlášení: účet se hledá a e-mail
 * posílá až po odpovědi. Databáze je PGlite, e-mail a after() jsou podvržené.
 */
import { createHash } from "node:crypto";
import { format } from "node:util";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import * as schema from "@/db/schema";
import type { AnyDb } from "@/db/pool";
import { importDocumentVersion } from "@/lib/importer";
import { idSeq, testDb } from "./helpers/db";

const h = vi.hoisted(() => ({ db: null as unknown, headers: new Headers(), after: [] as (() => Promise<void>)[], sendMail: vi.fn(async () => true) }));

vi.mock("@/db/pool", () => ({ withPoolDb: (fn: (db: unknown) => unknown) => fn(h.db) }));
vi.mock("@/db", async () => ({
  schema: await import("@/db/schema"),
  db: new Proxy({}, { get: (_t, p) => { const v = Reflect.get(h.db as object, p); return typeof v === "function" ? v.bind(h.db) : v; } }),
}));
vi.mock("@/lib/mail", () => {
  const mail = () => ({ subject: "s", text: "t", html: "h" });
  return { sendMail: h.sendMail, loginMail: mail, commentVerification: mail, proposalVerification: mail };
});
vi.mock("next/headers", () => ({ headers: async () => h.headers, cookies: async () => ({}) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/server", async (orig) => ({ ...(await orig<object>()), after: (fn: () => Promise<void>) => h.after.push(fn) }));
vi.mock("@/lib/auth", () => ({ getSession: async () => null }));

import { confirmPublicComment, requestLogin } from "@/app/actions";
import { POST as postNavrh } from "@/app/odeslat/navrh/route";
import { POST as postPripominka } from "@/app/odeslat/pripominka/route";

let db: AnyDb;
let client: PGlite;
let ids: { documentId: number; versionId: number };
let n = 0;

function send(fields: Record<string, string> = {}, headers: Record<string, string> = {}, post = postPripominka) {
  const fd = new FormData();
  const all = {
    documentId: String(ids.documentId),
    versionId: String(ids.versionId),
    blockKey: "obecne",
    kind: "vecna",
    name: "Jana",
    email: `jana${++n}@example.cz`,
    body: `Připomínka číslo ${n} ke studii.`,
    ts: String(Date.now() - 10_000),
    ...fields,
  };
  for (const [k, v] of Object.entries(all)) fd.set(k, v);
  return post(new Request("http://localhost/odeslat/pripominka", { method: "POST", body: fd, headers: { host: "localhost", "x-forwarded-for": "203.0.113.5", ...headers } }));
}
const comments = () => db.select().from(schema.comments);

beforeAll(async () => {
  ({ db, client } = await testDb());
  h.db = db;
  const r = await importDocumentVersion(db, { slug: "studie", title: "Studie", kind: "studie", sourcePath: "s.md", sort: 0, label: "v1", src: "# Studie\n\nOdstavec o primární péči.\n", makeId: idSeq() });
  if (r.status !== "imported") throw new Error("import selhal");
  ids = { documentId: r.documentId, versionId: r.versionId };
});

beforeEach(async () => {
  vi.unstubAllEnvs();
  vi.stubEnv("PRIVACY_SECRET", "testovaci-tajemstvi-0123456789");
  vi.stubEnv("VERCEL", "");
  h.after.length = 0;
  h.headers = new Headers({ "x-forwarded-for": "203.0.113.5" });
  h.sendMail.mockReset().mockResolvedValue(true);
  await client.exec("delete from events where entity <> 'import'; delete from comments; delete from rate_hits; delete from login_tokens; delete from users;");
});

describe("veřejná připomínka", () => {
  it("šestou z jedné IP za 10 minut odmítne se stavem 429, z jiné IP projde", async () => {
    for (let i = 0; i < 5; i++) expect((await send()).status).toBe(200);
    const res = await send();
    expect(res.status).toBe(429);
    expect((await res.json()).error).toMatch(/Z vaší sítě/);
    expect(await comments()).toHaveLength(5);
    expect(h.sendMail).toHaveBeenCalledTimes(5);
    expect((await send({}, { "x-forwarded-for": "203.0.113.6" })).status).toBe(200);
  });

  it("podvržená první adresa v x-forwarded-for limit neobejde", async () => {
    for (let i = 0; i < 5; i++) await send({}, { "x-forwarded-for": `10.0.0.${i}, 203.0.113.5` });
    expect((await send({}, { "x-forwarded-for": "10.0.0.99, 203.0.113.5" })).status).toBe(429);
  });

  it("limit na e-mail platí i při střídání adres IP a při souběhu", async () => {
    const res = await Promise.all(Array.from({ length: 8 }, (_, i) => send({ email: "jedna@example.cz" }, { "x-forwarded-for": `198.51.100.${i}` })));
    expect(res.filter((r) => r.status === 200)).toHaveLength(5);
    expect(res.filter((r) => r.status === 429)).toHaveLength(3);
  });

  it("mnoho odeslání z různých adres nezablokuje ostatní", async () => {
    for (let i = 0; i < 31; i++) await send({}, { "x-forwarded-for": `198.51.100.${i}` });
    expect((await send()).status).toBe(200);
  });

  it("přijme 5000 znaků i s konci řádků CRLF, delší text odmítne a nezkrátí", async () => {
    expect((await send({ body: "a\r\n".repeat(2499) + "bb" })).status).toBe(200);
    const res = await send({ body: "a".repeat(5001) });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/příliš dlouhá/);
    expect(await comments()).toHaveLength(1);
  });

  it("odmítne cizí původ a příliš velký požadavek, vlastní původ pustí", async () => {
    expect((await send({}, { origin: "https://cizi.example" })).status).toBe(403);
    expect((await send({}, { origin: "http://localhost" })).status).toBe(200);
    expect((await send({}, { "content-length": "600000" })).status).toBe(413);
  });

  it("tělo bez Content-Length nad limit přestane číst a vrátí 413, do limitu projde k validaci", async () => {
    const LIMIT = 512 * 1024;
    const chunked = (total: number) => {
      const head = new TextEncoder().encode("website=&name=Jana&body=");
      let sent = 0;
      const cancel = vi.fn();
      const body = new ReadableStream<Uint8Array>({
        pull(c) {
          if (sent >= total) return c.close();
          const chunk = sent === 0 ? head : new Uint8Array(Math.min(16 * 1024, total - sent)).fill(97);
          sent += chunk.byteLength;
          c.enqueue(chunk);
        },
        cancel,
      });
      const init = { method: "POST", body, duplex: "half", headers: { "content-type": "application/x-www-form-urlencoded" } };
      const req = new Request("http://localhost/odeslat/pripominka", init as RequestInit);
      expect(req.headers.get("content-length")).toBeNull();
      return { res: postPripominka(req), cancel, sent: () => sent };
    };
    const over = chunked(LIMIT * 4);
    expect((await over.res).status).toBe(413);
    expect(over.cancel).toHaveBeenCalled();
    expect(over.sent()).toBeLessThan(LIMIT * 2);
    expect((await chunked(LIMIT + 1).res).status).toBe(413);

    const under = await chunked(LIMIT).res;
    expect(under.status).toBe(400);
    expect((await under.json()).error).toMatch(/příliš rychle/);
  });

  it("nečitelné tělo vrátí 400", async () => {
    const res = await postPripominka(new Request("http://localhost/odeslat/pripominka", { method: "POST", body: "{}", headers: { "content-type": "application/json" } }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/nepodařilo přečíst/);
  });

  it("bez odeslaného e-mailu záznam smaže", async () => {
    h.sendMail.mockResolvedValue(false);
    expect((await send()).status).toBe(502);
    expect(await comments()).toHaveLength(0);
  });

  it("návrh opatření s neúplnými odpověďmi vrátí 400", async () => {
    expect((await send({ answers: "{}" }, {}, postNavrh)).status).toBe(400);
  });
});

describe("notifikace týmu o potvrzené připomínce", () => {
  it("neodeslanou zaloguje jen číslem, bez jména, e-mailu a textu", async () => {
    await send({ name: "Jana Testovací", email: "jana.testovaci@example.cz", body: "Tajný text připomínky." });
    const token = "t".repeat(43);
    await db.update(schema.comments).set({ verifyTokenHash: createHash("sha256").update(token).digest("hex") });
    const [{ id }] = await comments();
    vi.stubEnv("COMMENT_NOTIFY_TO", "tym@example.cz");
    h.sendMail.mockResolvedValue(false);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const fd = new FormData();
    fd.set("t", token);
    expect(await confirmPublicComment({}, fd)).toEqual({ ok: true });
    expect(log.mock.calls).toEqual([[`připomínky: notifikace týmu o připomínce č. ${id} se neodeslala`]]);
    log.mockRestore();
  });
});

describe("log chyby databáze u veřejné připomínky", () => {
  it("neobsahuje adresu ani text připomínky, kód a příčinu ano", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await client.exec("alter table comments add constraint nic_neprojde check (false) not valid");
    let status: number;
    try {
      status = (await send({ email: "test@example.com", body: "Tajný text připomínky ke studii." })).status;
    } finally {
      await client.exec("alter table comments drop constraint nic_neprojde");
    }
    expect(status).toBe(500);
    expect(log).toHaveBeenCalledTimes(1);
    const out = format(...log.mock.calls[0]);
    log.mockRestore();
    expect(out).not.toContain("test@example.com");
    expect(out).not.toContain("Tajný text");
    expect(out).toContain("23514");
    expect(out).toContain("nic_neprojde");
  });
});

describe("žádost o odkaz pro přihlášení", () => {
  const ask = (email: string) => {
    const fd = new FormData();
    fd.set("email", email);
    return requestLogin({}, fd);
  };
  const tokens = () => db.select().from(schema.loginTokens);

  it("odpoví stejně pro existující i neznámý účet a účet hledá až po odpovědi", async () => {
    await db.insert(schema.users).values({ email: "clen@example.cz", name: "Člen Týmu", role: "koordinator" });
    expect(await ask("clen@example.cz")).toEqual({ ok: true });
    expect(await ask("nikdo@example.cz")).toEqual({ ok: true });
    expect(h.after).toHaveLength(2);
    expect(await tokens()).toHaveLength(0);
    expect(h.sendMail).not.toHaveBeenCalled();

    for (const fn of h.after) await fn();
    expect(await tokens()).toHaveLength(1);
    expect(h.sendMail).toHaveBeenCalledTimes(1);
    expect(h.sendMail).toHaveBeenCalledWith(expect.objectContaining({ to: "clen@example.cz" }));
  });

  it("neodeslaný e-mail jen zaloguje, bez adresy", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await db.insert(schema.users).values({ email: "clen@example.cz", name: "Člen Týmu", role: "koordinator" });
    h.sendMail.mockResolvedValue(false);
    expect(await ask("clen@example.cz")).toEqual({ ok: true });
    await h.after[0]();
    expect(log).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(log.mock.calls)).not.toContain("clen@example.cz");
    log.mockRestore();
  });

  it("chybu databáze zaloguje bez adresy", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await ask("clen@example.cz");
    await client.exec("alter table users rename to users_pryc");
    try {
      await h.after[0]();
    } finally {
      await client.exec("alter table users_pryc rename to users");
    }
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0].map(String).join(" ")).toMatch(/users/);
    expect(log.mock.calls[0].map(String).join(" ")).not.toContain("clen@example.cz");
    log.mockRestore();
  });

  it("přes limit vrátí chybu a nic nenaplánuje", async () => {
    for (let i = 0; i < 5; i++) await ask("nikdo@example.cz");
    expect((await ask("nikdo@example.cz")).error).toMatch(/několikrát/);
    expect(h.after).toHaveLength(5);
  });
});
