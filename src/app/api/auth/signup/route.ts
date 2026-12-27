// Cadastro no pacote para servidor (install/). O gateway manda /auth/v1/signup para cá.
//
// O serviço de login responde "já cadastrado" antes de conferir o convite, e isso diria a um estranho
// quem trabalha na imobiliária. Aqui, sem convite válido e com o primeiro dono já criado, a resposta é
// sempre a mesma e o pedido nem chega a ele. O banco confere de novo (migração 910).
//
// No aplicativo de instalar quem faz isto é o porteiro (desktop/motor/porteiro.mjs), e esta rota não
// existe: AUTH_INTERNAL_URL só é preenchida no docker-compose.

import { supabaseAdmin } from "@/lib/automations/admin-client";

const MAX_BODY = 32 * 1024;
const FORWARDED = ["content-type", "x-client-info", "x-supabase-api-version", "x-real-ip", "x-forwarded-for", "user-agent"];
const RETURNED = ["content-type", "x-supabase-api-version", "x-sb-error-code", "retry-after"];

function refuse(status: number, code: string) {
  return Response.json({ code: status, error_code: code, msg: code }, { status });
}

async function hasValidInvite(body: string): Promise<boolean> {
  let hash: unknown;
  try {
    hash = JSON.parse(body)?.data?.invite_hash;
  } catch {
    return false;
  }
  if (typeof hash !== "string" || !/^[0-9a-f]{64}$/.test(hash)) return false;
  const { data, error } = await supabaseAdmin().rpc("peek_invitation", { p_token_hash: hash });
  return !error && (data as { ok?: boolean } | null)?.ok === true;
}

async function hasOwner(): Promise<boolean> {
  const { data, error } = await supabaseAdmin().from("profiles").select("id").limit(1);
  if (error) throw new Error(error.message);
  return data.length > 0;
}

export async function POST(request: Request) {
  const auth = process.env.AUTH_INTERNAL_URL;
  if (!auth) return refuse(404, "not_found");
  const body = await request.text();
  if (body.length > MAX_BODY) return refuse(413, "request_too_large");
  try {
    if (!(await hasValidInvite(body)) && (await hasOwner())) return refuse(403, "signup_requires_invite");
    const headers = new Headers();
    for (const name of FORWARDED) {
      const value = request.headers.get(name);
      if (value) headers.set(name, value);
    }
    const answer = await fetch(`${auth}/signup${new URL(request.url).search}`, { method: "POST", headers, body, cache: "no-store" });
    const back = new Headers();
    for (const name of RETURNED) {
      const value = answer.headers.get(name);
      if (value) back.set(name, value);
    }
    return new Response(await answer.text(), { status: answer.status, headers: back });
  } catch (error) {
    console.error("[signup]", error instanceof Error ? error.message : "failed");
    return refuse(502, "bad_gateway");
  }
}
