import "server-only";

/**
 * Veřejné odeslání připomínky a návrhu opatření. Volají ho route handlery pod /odeslat,
 * ne server actions: ty neumějí vrátit stav HTTP a překročený limit má odpovědět 429.
 */
import { db, schema } from "@/db";
import { withPoolDb } from "@/db/pool";
import { STEPS, cleanAnswers, proposalCodes, proposalMarkdown, stepErrors } from "@/content/navrh-opatreni";
import { REGISTRY_CODES, REGISTRY_LABEL } from "@/content/registr";
import { CommentError, PROPOSAL, createComment, type NewComment } from "@/lib/comments-core";
import { logError } from "@/lib/log";
import { commentVerification, proposalVerification, sendMail } from "@/lib/mail";
import { RETENTION, clientIp, dropUnverified, hitLimit, isDuplicate, keyHash, newVerifyToken, spamReason } from "@/lib/privacy-core";
import { privacySecret, siteUrl } from "@/lib/privacy";

type HeaderSource = { get(name: string): string | null };
export type SubmitResult = { status: number; state: { ok?: boolean; error?: string } };

const OK: SubmitResult = { status: 200, state: { ok: true } };
const fail = (status: number, error: string): SubmitResult => ({ status, state: { error } });

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
/** Nejdelší text připomínky; stejné číslo má maxLength ve formuláři. */
const MAX_BODY = 5000;
/** Nejvyšší velikost požadavku; návrh opatření má odpovědi do 60 000 znaků. */
const MAX_REQUEST_BYTES = 512 * 1024;

function str(fd: FormData, key: string, max: number): string {
  const v = fd.get(key);
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

/** Formulář z cizího webu odmítne (server actions to samé dělají samy); bez hlavičky Origin pustí. */
function sameOrigin(h: HeaderSource): boolean {
  const origin = h.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === (h.get("x-forwarded-host") ?? h.get("host"));
  } catch {
    return false;
  }
}

const TOO_LARGE = fail(413, "Odeslaný text je příliš dlouhý.");

/**
 * Tělo požadavku nejvýš do MAX_REQUEST_BYTES, jinak null. Bajty počítá při čtení, protože
 * požadavek po částech (chunked) hlavičku Content-Length nemá.
 */
async function readLimited(req: Request): Promise<Blob | null> {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  const reader = req.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_REQUEST_BYTES) {
      await reader.cancel().catch(() => {});
      return null;
    }
    parts.push(value);
  }
  return new Blob(parts);
}

/** Společný obal route handlerů: původ, velikost, čtení formuláře a převod výsledku na odpověď. */
export async function handleSubmit(req: Request, submit: (fd: FormData, headers: HeaderSource) => Promise<SubmitResult>): Promise<Response> {
  const reply = (r: SubmitResult) => Response.json(r.state, { status: r.status, headers: { "Cache-Control": "no-store" } });
  if (!sameOrigin(req.headers)) return reply(fail(403, "Formulář jde odeslat jen z tohoto webu."));
  if (Number(req.headers.get("content-length") ?? 0) > MAX_REQUEST_BYTES) return reply(TOO_LARGE);
  let fd: FormData;
  try {
    const body = await readLimited(req);
    if (!body) return reply(TOO_LARGE);
    fd = await new Response(body, { headers: { "content-type": req.headers.get("content-type") ?? "" } }).formData();
  } catch {
    return reply(fail(400, "Formulář se nepodařilo přečíst. Obnovte prosím stránku a zkuste to znovu."));
  }
  try {
    return reply(await submit(fd, req.headers));
  } catch (e) {
    logError("veřejné odeslání: požadavek se nepodařilo zpracovat", e);
    return reply(fail(500, "Odeslání se nepodařilo. Zkuste to prosím znovu."));
  }
}

/** Past na roboty a příliš rychlé odeslání: čas otevření formuláře musí být přítomný, ne starší než den a aspoň 2,5 s před odesláním. */
function botCheck(fd: FormData): SubmitResult | null {
  if (str(fd, "website", 200)) return OK;
  const ts = Number(fd.get("ts"));
  const age = Date.now() - ts;
  if (!Number.isFinite(ts) || ts <= 0 || age < 2500 || age > 24 * 60 * 60 * 1000) {
    return fail(400, "Formulář byl odeslán příliš rychle nebo vypršel. Obnovte prosím stránku a zkuste to znovu.");
  }
  return null;
}

type PublicInput = Omit<NewComment, "channel" | "priority" | "verifyTokenHash" | "actor" | "severity"> & { email: string };

/**
 * Společná cesta veřejné připomínky i návrhu opatření: omezení počtu odeslání, kontrola duplicity,
 * uložení s čekáním na potvrzení a potvrzovací e-mail. Bez odeslaného e-mailu se záznam smaže.
 */
async function storePublic(headers: HeaderSource, input: PublicInput, mail: (c: { id: number; token: string; created: Awaited<ReturnType<typeof createComment>> }) => { subject: string; text: string; html: string }): Promise<SubmitResult> {
  // Omezení na straně serveru: z jedné adresy IP nejvýš 5 odeslání za 10 minut a 20 za den,
  // z jednoho e-mailu nejvýš 5 za 10 minut. Společný limit pro všechny tu záměrně není:
  // kdokoli by jím mohl připomínkování zablokovat ostatním.
  // Adresu IP ani e-mail v záznamech limitů neukládáme, jen jejich HMAC.
  const { email } = input;
  const secret = privacySecret();
  const ip = clientIp(headers);

  let created: Awaited<ReturnType<typeof createComment>>;
  let token: string;
  try {
    const result = await withPoolDb(async (pdb) => {
      if (!(await hitLimit(pdb, "pripominka-ip", keyHash(secret, ip), [{ windowS: 600, max: 5 }, { windowS: 86400, max: 20 }]))) return "limit-ip" as const;
      if (!(await hitLimit(pdb, "pripominka-email", keyHash(secret, email), [{ windowS: 600, max: 5 }]))) return "limit-email" as const;
      // Stejný text ze stejného e-mailu podruhé neukládáme (dvojí odeslání, opakované vložení).
      if (await isDuplicate(pdb, email, input.body)) return "duplicate" as const;
      const t = newVerifyToken();
      const c = await createComment(pdb, { ...input, severity: "doporucujici", channel: "verejnost", priority: "nizka", verifyTokenHash: t.hash, actor: "verejnost" });
      return { c, token: t.token };
    });
    if (result === "limit-ip") return fail(429, "Z vaší sítě přišlo v poslední době hodně připomínek. Zkuste to prosím později.");
    if (result === "limit-email") return fail(429, "Z této adresy přišlo za posledních deset minut hodně připomínek. Zkuste to prosím později.");
    if (result === "duplicate") return OK;
    created = result.c;
    token = result.token;
  } catch (e) {
    if (e instanceof CommentError) return fail(400, e.message);
    logError("veřejné odeslání: záznam se nepodařilo uložit", e);
    return fail(500, "Odeslání se nepodařilo uložit. Zkuste to prosím znovu.");
  }

  const sent = await sendMail({ to: email, ...mail({ id: created.id, token, created }) });
  if (!sent) {
    // Bez e-mailu by záznam nešlo potvrdit; smažeme ho, ať jde poslat znovu bez duplicity.
    await withPoolDb((pdb) => dropUnverified(pdb, created.id));
    return fail(502, "Potvrzovací e-mail se nepodařilo odeslat. Zkontrolujte prosím adresu, nebo to zkuste za chvíli znovu.");
  }
  await db.insert(schema.events).values({ entity: "comment", entityId: created.id, action: "verification_sent", actor: "system", payload: {} });
  return OK;
}

/**
 * Veřejná připomínka bez přihlášení: libovolné jméno a e-mail (nikdy se nezveřejňují).
 * Uloží se jako čekající na potvrzení; týmu se ukáže, až autor klikne na odkaz z e-mailu.
 */
export async function addPublicComment(fd: FormData, headers: HeaderSource): Promise<SubmitResult> {
  const bot = botCheck(fd);
  if (bot) return bot;

  const documentId = Number(fd.get("documentId"));
  const versionId = Number(fd.get("versionId"));
  const blockKey = str(fd, "blockKey", 300) || "obecne";
  const name = str(fd, "name", 80);
  const email = str(fd, "email", 200).toLowerCase();
  const organization = str(fd, "organization", 200);
  const kind = str(fd, "kind", 20);
  // Prohlížeč posílá konce řádků jako CRLF, maxLength ve formuláři je počítá jako jeden znak.
  const body = str(fd, "body", Infinity).replace(/\r\n/g, "\n");

  if (!documentId || !versionId) return fail(400, "Chybí vazba na dokument. Obnovte prosím stránku.");
  if (blockKey === PROPOSAL) return fail(400, "Návrh nového opatření pošlete přes formulář na stránce Navrhnout opatření.");
  if (name.length < 2) return fail(400, "Uveďte jméno nebo přezdívku (aspoň dva znaky).");
  if (!EMAIL_RE.test(email)) return fail(400, "Zadejte platný e-mail.");
  if (body.length < 10) return fail(400, "Napište připomínku (aspoň deset znaků).");
  if (body.length > MAX_BODY) return fail(400, `Připomínka je příliš dlouhá (nejvýš ${MAX_BODY} znaků). Rozdělte ji prosím na víc částí.`);
  const spam = spamReason(body);
  if (spam) return fail(400, spam);

  const site = siteUrl();
  return storePublic(headers, { documentId, versionId, blockKey, kind, body, authorName: name, email, organization: organization || null, onBehalf: "osoba" }, ({ id, token, created }) => {
    const anchor = created.target.block?.anchorId;
    return commentVerification({
      name,
      id,
      body,
      quote: created.quote || null,
      confirmUrl: `${site}/potvrdit?t=${encodeURIComponent(token)}`,
      studyUrl: anchor ? `${site}/studie/kotva?k=${encodeURIComponent(anchor)}` : `${site}/studie`,
      versionLabel: created.target.versionLabel,
      days: RETENTION.unverifiedDays,
      privacyUrl: `${site}/ochrana-udaju`,
    });
  });
}

/**
 * Návrh nového opatření z průvodce na /studie/navrhnout-opatreni. Odpovědi přijdou jako JSON,
 * server je očistí a zkontroluje podle stejné definice otázek jako formulář. Ukládá se jako
 * veřejná připomínka ke studii s klíčem „navrh-opatreni“: shrnutí v textu, celý návrh
 * v „návrhu znění“, zdroje zvlášť a kódy navázaných opatření pro filtr v interní části.
 */
export async function addProposal(fd: FormData, headers: HeaderSource): Promise<SubmitResult> {
  const bot = botCheck(fd);
  if (bot) return bot;

  const documentId = Number(fd.get("documentId"));
  const versionId = Number(fd.get("versionId"));
  if (!documentId || !versionId) return fail(400, "Chybí vazba na studii. Obnovte prosím stránku.");
  let raw: unknown;
  try {
    raw = JSON.parse(str(fd, "answers", 60000) || "{}");
  } catch {
    return fail(400, "Odpovědi se nepodařilo přečíst. Obnovte prosím stránku a zkuste to znovu.");
  }
  const a = cleanAnswers(raw);
  const codes = new Set(REGISTRY_CODES);
  for (const step of STEPS) {
    const errors = stepErrors(step, a, codes);
    const first = Object.entries(errors)[0];
    if (first) {
      const f = step.fields.find((x) => x.id === first[0]);
      return fail(400, `${step.title}: ${f?.label ?? first[0]} ${first[1]}`);
    }
  }
  const title = String(a.title);
  const email = String(a.email).toLowerCase();
  // Počet odkazů hlídá stepErrors po polích (zdroje nejvýš 5, ostatní texty nejvýš 2), stejně jako formulář.

  const body = `Návrh nového opatření: ${title}\n\nProblém: ${String(a.problem).slice(0, 1200)}\n\nCo navrhuje: ${String(a.description).slice(0, 2000)}`;
  const proposedText = proposalMarkdown(a, (c) => REGISTRY_LABEL.get(c));
  const site = siteUrl();
  return storePublic(
    headers,
    {
      documentId,
      versionId,
      blockKey: PROPOSAL,
      kind: "zneni",
      body,
      proposedText,
      source: typeof a.sources === "string" ? a.sources : null,
      codesText: proposalCodes(a).join(" "),
      authorName: String(a.name),
      email,
      organization: a.onBehalf === "organizace" ? String(a.organization) : null,
      onBehalf: a.onBehalf === "organizace" ? "organizace" : "osoba",
    },
    ({ id, token, created }) =>
      proposalVerification({
        name: String(a.name),
        id,
        title,
        summary: proposedText,
        confirmUrl: `${site}/potvrdit?t=${encodeURIComponent(token)}`,
        proposalUrl: `${site}/studie/navrhnout-opatreni`,
        versionLabel: created.target.versionLabel,
        days: RETENTION.unverifiedDays,
        privacyUrl: `${site}/ochrana-udaju`,
      }),
  );
}
