/**
 * Logování zachycených výjimek na serveru. Objekt chyby se do logu nikdy nepředává celý:
 * chyba z Drizzle nese dotaz i jeho parametry (e-mail, text připomínky) a chyba z Postgresu
 * v `detail` celý odmítnutý řádek. Vypisují se jen vybraná pole: název, kód, zpráva příčiny
 * a řádky zásobníku.
 */
type ErrorLike = { name?: unknown; code?: unknown; message?: unknown; stack?: unknown; cause?: unknown; query?: unknown; params?: unknown };

export function redactEmails(s: string): string {
  return s.replace(/[^\s"'<>():,;\\]+@[^\s"'<>():,;\\]+/g, "[e-mail]");
}

export function logError(context: string, error: unknown): void {
  console.error(`${context}\n${describe(error)}`);
}

function describe(error: unknown): string {
  const chain: ErrorLike[] = [];
  for (let e = error; e != null && chain.length < 4; e = (e as ErrorLike).cause) {
    chain.push(typeof e === "object" ? (e as ErrorLike) : { name: typeof e, message: String(e) });
  }
  // Postgres umí hodnotu parametru zopakovat i ve zprávě (neplatný vstup pro typ), proto se z ní vyškrtne.
  const values = chain
    .flatMap((e) => (Array.isArray(e.params) ? e.params.flat() : []))
    .filter((v): v is string => typeof v === "string" && v.length >= 4)
    .sort((a, b) => b.length - a.length);
  const clean = (s: string) => redactEmails(values.reduce((out, v) => out.replaceAll(v, "[parametr]"), s));

  return chain
    .map((e, i) => {
      const own = typeof e.message === "string" ? e.message : "";
      // Zpráva chyby z Drizzle je sám dotaz s parametry.
      const isQuery = own.startsWith("Failed query:") || (typeof e.query === "string" && e.query !== "" && own.includes(e.query));
      const name = e.constructor !== Object && e.constructor?.name !== "Error" ? e.constructor?.name : e.name;
      const code = typeof e.code === "string" || typeof e.code === "number" ? ` [${e.code}]` : "";
      const message = isQuery ? "dotaz do databáze selhal" : clean(own).slice(0, 500);
      return `${i ? "příčina: " : ""}${String(name ?? "Error")}${code}: ${message}${frames(e.stack, own)}`;
    })
    .join("\n");
}

/** Jen řádky „at …“. Zásobník začíná zprávou, která může mít více řádků, proto se nejdřív odřízne. */
function frames(stack: unknown, message: string): string {
  if (typeof stack !== "string") return "";
  const at = stack.indexOf(message);
  if (at < 0) return "";
  const lines = stack.slice(at + message.length).split("\n").filter((l) => /^\s+at /.test(l));
  return lines.map((l) => `\n${l}`).join("");
}
