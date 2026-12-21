import type { ActionState } from "@/app/actions";

/** Akce pro useActionState: pošle formulář na route handler a vrátí jeho odpověď i při stavu 4xx. */
export const postForm =
  (url: string) =>
  async (_prev: ActionState, fd: FormData): Promise<ActionState> => {
    try {
      const res = await fetch(url, { method: "POST", body: fd });
      return (await res.json()) as ActionState;
    } catch {
      return { error: "Odeslání se nepodařilo. Zkontrolujte připojení a zkuste to prosím znovu." };
    }
  };
