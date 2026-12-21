import { addProposal, handleSubmit } from "@/lib/public-submit";

export async function POST(req: Request) {
  return handleSubmit(req, addProposal);
}
