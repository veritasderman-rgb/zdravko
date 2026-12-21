import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/auth";
import { can } from "@/lib/roles";
import { listComments } from "@/lib/queries";
import { commentsCsv } from "@/lib/export";
import { logError } from "@/lib/log";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  // Hledaný text `q` i připomínky mohou nést osobní údaje; nezachycenou chybu by Next zalogoval celou.
  try {
    const session = await getSession();
    if (!session) return new NextResponse("Unauthorized", { status: 401 });
    if (!can(session.role, "export")) return new NextResponse("Export smí autor a koordinátor.", { status: 403 });
    const sp = req.nextUrl.searchParams;
    const g = (k: string) => sp.get(k) || undefined;
    const rows = await listComments({ doc: g("doc"), status: g("status"), severity: g("severity"), kind: g("kind"), code: g("code"), q: g("q"), channel: g("channel"), overeni: g("overeni"), navrh: g("navrh") });
    const publicMode = sp.get("verejne") === "1";

    const body = commentsCsv(rows, publicMode);
    return new NextResponse(body, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="pripominky-${new Date().toISOString().slice(0, 10)}.csv"`,
      },
    });
  } catch (e) {
    logError("export připomínek se nepodařil", e);
    return new NextResponse("Export se nepodařil. Zkuste to prosím znovu.", { status: 500 });
  }
}
