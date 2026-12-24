"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { getSession } from "@/lib/auth";
import { sealSession, SESSION_COOKIE, sessionCookieOptions } from "@/lib/session";
import { withPoolDb } from "@/db/pool";
import { CommentError, createComment, createReply, setCommentStatus, setVerificationStatus } from "@/lib/comments-core";
import { logError } from "@/lib/log";
import { loginMail, sendMail } from "@/lib/mail";
import { LOGIN_LINK_MINUTES, consumeLoginToken, createLoginToken } from "@/lib/accounts-core";
import { clientIp, confirmComment, hitLimit, keyHash } from "@/lib/privacy-core";
import { privacySecret, siteUrl } from "@/lib/privacy";

export type ActionState = { error?: string; ok?: boolean };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function str(fd: FormData, key: string, max = 20000): string {
  const v = fd.get(key);
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

/** Jen lokální absolutní cesta; "//host", "/\\host" nebo cesta s řídicími znaky by byl otevřený redirect. */
const safeNext = (next: string) => (/^\/(?![\/\\])[^\x00-\x1f\x7f]*$/.test(next) ? next : "/rt");

/**
 * Žádost o odkaz pro přihlášení. Odpověď je vždy stejná, ať účet existuje, nebo ne;
 * odkaz přijde jen na e-mail aktivního člena týmu. Účet se hledá a e-mail posílá až po
 * odeslání odpovědi, takže existenci účtu neprozradí ani její doba. Neodeslaný e-mail
 * proto najdete jen v logu, uživateli se neukáže.
 */
export async function requestLogin(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const email = str(fd, "email", 200).toLowerCase();
  const next = safeNext(str(fd, "next", 500) || "/rt");
  if (!EMAIL_RE.test(email)) return { error: "Zadejte platný e-mail." };
  try {
    const secret = privacySecret();
    const ip = clientIp(await headers());
    const ok = await withPoolDb(
      async (pdb) =>
        (await hitLimit(pdb, "prihlaseni-ip", keyHash(secret, ip), [{ windowS: 3600, max: 20 }])) &&
        (await hitLimit(pdb, "prihlaseni-email", keyHash(secret, email), [{ windowS: 3600, max: 5 }])),
    );
    if (!ok) return { error: "O odkaz jste žádali v poslední době několikrát. Zkuste to prosím za hodinu." };
  } catch (e) {
    return failure(e, "Odkaz se nepodařilo připravit. Zkuste to prosím znovu.");
  }
  after(() => sendLoginLink(email, next));
  return { ok: true };
}

/** Běží po odeslání odpovědi; chyby jen zaloguje (bez e-mailu a odkazu). */
async function sendLoginLink(email: string, next: string): Promise<void> {
  try {
    const link = await withPoolDb((pdb) => createLoginToken(pdb, email));
    if (!link) return;
    const url = `${siteUrl()}/vstup/prihlasit?t=${encodeURIComponent(link.token)}&next=${encodeURIComponent(next)}`;
    const sent = await sendMail({ to: email, ...loginMail({ name: link.user.name, url, minutes: LOGIN_LINK_MINUTES }) });
    if (!sent) console.error("přihlášení: e-mail s odkazem se nepodařilo odeslat");
  } catch (e) {
    logError("přihlášení: odkaz se nepodařilo připravit", e);
  }
}

/** Přihlášení tlačítkem na stránce z odkazu (samotné otevření odkazu nic nespotřebuje). */
export async function completeLogin(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const token = str(fd, "t", 200);
  const next = safeNext(str(fd, "next", 500) || "/rt");
  let user: Awaited<ReturnType<typeof consumeLoginToken>>;
  try {
    user = await withPoolDb((pdb) => consumeLoginToken(pdb, token));
  } catch (e) {
    return failure(e, "Přihlášení se nepodařilo. Zkuste to prosím znovu.");
  }
  if (!user) return { error: "Odkaz neplatí. Platí jen jednou a jen 20 minut; požádejte o nový." };
  const sealed = await sealSession({ uid: user.id, name: user.name, organization: user.organization ?? "", role: user.role });
  (await cookies()).set(SESSION_COOKIE, sealed, sessionCookieOptions);
  redirect(next);
}

export async function logout() {
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/vstup");
}

/** Chyby z jádra (validace) ukážeme uživateli, ostatní zalogujeme a vrátíme obecnou zprávu. */
function failure(e: unknown, fallback: string): ActionState {
  if (e instanceof CommentError) return { error: e.message };
  logError(`akce: ${fallback}`, e);
  return { error: fallback };
}

export async function addComment(_prev: ActionState, fd: FormData): Promise<ActionState> {
  let session: Awaited<ReturnType<typeof getSession>>;
  try {
    session = await getSession();
  } catch (e) {
    return failure(e, "Připomínku se nepodařilo uložit. Zkuste to prosím znovu.");
  }
  if (!session) return { error: "Přihlášení vypršelo." };
  const slug = str(fd, "slug", 100);
  try {
    await withPoolDb((db) =>
      createComment(db, {
        documentId: Number(fd.get("documentId")),
        versionId: Number(fd.get("versionId")),
        blockKey: str(fd, "blockKey", 300),
        kind: str(fd, "kind", 20),
        severity: str(fd, "severity", 20),
        body: str(fd, "body"),
        quote: str(fd, "quote", 2000),
        proposedText: str(fd, "proposedText"),
        source: str(fd, "source", 2000),
        needsVerification: fd.get("needsVerification") === "on",
        codesText: str(fd, "codes", 500),
        authorName: session.name,
        organization: session.organization || null,
        onBehalf: str(fd, "onBehalf", 20) === "organizace" ? "organizace" : "osoba",
        channel: "rt",
        authorUserId: session.uid,
        actor: session.name,
      }),
    );
  } catch (e) {
    return failure(e, "Připomínku se nepodařilo uložit. Zkuste to prosím znovu.");
  }
  revalidatePath(`/d/${slug}`);
  revalidatePath("/pripominky");
  revalidatePath("/rt");
  return { ok: true };
}

export async function addReply(_prev: ActionState, fd: FormData): Promise<ActionState> {
  let session: Awaited<ReturnType<typeof getSession>>;
  try {
    session = await getSession();
  } catch (e) {
    return failure(e, "Odpověď se nepodařilo uložit.");
  }
  if (!session) return { error: "Přihlášení vypršelo." };
  const slug = str(fd, "slug", 100);
  try {
    await withPoolDb((db) => createReply(db, { parentId: Number(fd.get("parentId")), body: str(fd, "body"), authorName: session.name, organization: session.organization || null, authorUserId: session.uid, actor: session.name }));
  } catch (e) {
    return failure(e, "Odpověď se nepodařilo uložit.");
  }
  revalidatePath(`/d/${slug}`);
  return { ok: true };
}

export async function updateCommentStatus(fd: FormData): Promise<void> {
  try {
    const session = await getSession();
    if (!session) return;
    await withPoolDb((db) =>
      setCommentStatus(db, {
        id: Number(fd.get("id")),
        status: str(fd, "status", 30),
        assignee: str(fd, "assignee", 120),
        topic: str(fd, "topic", 120),
        priority: str(fd, "priority", 20),
        role: session.role,
        actor: session.name,
      }),
    );
  } catch (e) {
    if (!(e instanceof CommentError)) logError("připomínky: změna stavu se nepodařila", e);
    return;
  }
  revalidatePath("/pripominky");
  const slug = str(fd, "slug", 100);
  if (slug) revalidatePath(`/d/${slug}`);
}

/** Potvrzení veřejné připomínky tlačítkem na stránce /potvrdit (ne samotným otevřením odkazu). */
export async function confirmPublicComment(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const token = str(fd, "t", 200);
  let row: Awaited<ReturnType<typeof confirmComment>>;
  try {
    row = await withPoolDb((pdb) => confirmComment(pdb, token));
  } catch (e) {
    return failure(e, "Připomínku se nepodařilo potvrdit. Zkuste to prosím znovu.");
  }
  if (!row) return { error: "Odkaz neplatí. Připomínka už je potvrzená, nebo odkaz vypršel (platí 7 dní)." };
  const site = siteUrl();
  const notify = process.env.COMMENT_NOTIFY_TO;
  if (notify) {
    const sent = await sendMail({ to: notify, subject: `${row.body.startsWith("Návrh nového opatření:") ? "Nový návrh opatření" : "Nová veřejná připomínka"} č. ${row.id}`, text: `${row.name}${row.organization ? ` (${row.organization})` : ""}\n\n${row.quote ? `K místu: „${row.quote}“\n\n` : ""}${row.body}\n\n${site}/pripominky?channel=verejnost` });
    // Jen číslo připomínky: jméno, e-mail ani text do logu nepatří.
    if (!sent) console.error(`připomínky: notifikace týmu o připomínce č. ${row.id} se neodeslala`);
  }
  revalidatePath("/pripominky");
  revalidatePath("/rt");
  return { ok: true };
}

export async function updateVerification(fd: FormData): Promise<void> {
  try {
    const session = await getSession();
    if (!session) return;
    await withPoolDb((db) => setVerificationStatus(db, { id: Number(fd.get("id")), status: str(fd, "status", 30), assignee: str(fd, "assignee", 120), note: str(fd, "note", 4000), role: session.role, actor: session.name }));
  } catch (e) {
    if (!(e instanceof CommentError)) logError("ověřování: změna stavu se nepodařila", e);
    return;
  }
  revalidatePath("/overit");
}
