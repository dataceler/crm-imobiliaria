// GET /api/cep/<cep>: endereço pelo CEP, para o cadastro do imóvel.
//
// A consulta sai do servidor (e não do navegador) para funcionar com a
// política de segurança da página e para ter um segundo serviço de
// reserva. Só o CEP é enviado para fora.

import { NextResponse } from "next/server";

import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";
import { fromBrasilApi, fromViaCep, normalizeCep, type CepAddress } from "@/lib/properties/cep";

const TIMEOUT_MS = 5000;

async function fetchJson(url: string): Promise<unknown | null> {
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ cep: string }> },
) {
  try {
    const { userId } = await getCurrentAccount();
    const limit = checkRateLimit(`cep:${userId}`, { limit: 60, windowMs: 60_000 });
    if (!limit.success) return rateLimitResponse(limit);
    const { cep: raw } = await params;
    const cep = normalizeCep(raw);
    if (!cep) {
      return NextResponse.json({ error: "invalid_cep" }, { status: 400 });
    }

    let address: CepAddress | null = fromViaCep(
      await fetchJson(`https://viacep.com.br/ws/${cep}/json/`),
      cep,
    );
    if (!address) {
      address = fromBrasilApi(
        await fetchJson(`https://brasilapi.com.br/api/cep/v1/${cep}`),
        cep,
      );
    }
    if (!address) {
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    }
    return NextResponse.json(address);
  } catch (error) {
    return toErrorResponse(error);
  }
}
