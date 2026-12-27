// Tempo real do aplicativo de instalar.
//
// O CRM usa do serviço de tempo real da Supabase uma coisa só: ser avisado
// quando uma linha muda em poucas tabelas (mensagens, conversas, avisos,
// reações e presença). O serviço original não roda como programa comum no
// Windows, então este arquivo faz essa parte, falando o mesmo protocolo que
// o navegador já fala. As telas não mudam.
//
// Como funciona:
//   1. um gatilho no banco avisa cada inserção, alteração e exclusão nas
//      tabelas inscritas (as da publicação `supabase_realtime`);
//   2. o motor escuta os avisos;
//   3. para cada pessoa conectada que pediu aquela tabela, o motor busca a
//      linha pela API do banco COM A SESSÃO DA PESSOA. Se as regras de acesso
//      não deixam ela ler a linha, ela não recebe nada.
//
// Exclusão não tem linha para buscar: vai só a chave, e só para quem é da
// mesma conta da linha apagada. O conteúdo de antes de uma alteração também não
// vai: quem recebe pode ler a linha de agora, não necessariamente a de antes.
//
// Qualquer aparelho da rede consegue abrir uma conexão aqui antes de se
// identificar. Nada do que chega é de confiança: formato conferido, quantidade
// limitada, e erro de uma mensagem não passa dela.

import crypto from "node:crypto";
import pg from "pg";
import { WebSocketServer } from "ws";

const CANAL = "crm_imob_tempo_real";

const CANAIS_POR_CONEXAO = 60;
const PEDIDOS_POR_CANAL = 40;
const CONEXOES_POR_APARELHO = 200;
const CONEXOES_NO_TOTAL = 2000;
const TEMPO_PARA_SE_IDENTIFICAR = 20_000;

const SQL_DOS_GATILHOS = `
create schema if not exists crm_imob_motor;

create or replace function crm_imob_motor.avisar_mudanca()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  linha jsonb;
  antiga jsonb;
  chave jsonb := '{}'::jsonb;
  coluna text;
  corpo text;
begin
  if tg_op <> 'DELETE' then linha := to_jsonb(new); end if;
  if tg_op <> 'INSERT' then antiga := to_jsonb(old); end if;
  foreach coluna in array tg_argv loop
    chave := chave || jsonb_build_object(coluna, coalesce(linha, antiga) -> coluna);
  end loop;
  corpo := jsonb_build_object('t', tg_table_name, 'op', tg_op, 'pk', chave, 'new', linha, 'old', antiga)::text;
  if octet_length(corpo) > 7000 then
    -- Linha grande demais para o aviso: vai só o que identifica e localiza.
    corpo := jsonb_build_object(
      't', tg_table_name, 'op', tg_op, 'pk', chave, 'curto', true,
      'old', case when antiga is null then null else chave || jsonb_build_object(
        'account_id', antiga -> 'account_id', 'conversation_id', antiga -> 'conversation_id') end
    )::text;
  end if;
  perform pg_notify('${CANAL}', corpo);
  return null;
end
$$;

revoke all on function crm_imob_motor.avisar_mudanca() from public;

do $$
declare
  tabela record;
  colunas text;
begin
  for tabela in
    select c.oid, c.relname
    from pg_publication_tables p
    join pg_class c on c.relname = p.tablename
    join pg_namespace n on n.oid = c.relnamespace and n.nspname = p.schemaname
    where p.pubname = 'supabase_realtime' and p.schemaname = 'public'
  loop
    select string_agg(quote_literal(a.attname), ', ' order by a.attnum) into colunas
    from pg_index i
    join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
    where i.indrelid = tabela.oid and i.indisprimary;
    if colunas is null then continue; end if;
    execute format('drop trigger if exists crm_imob_tempo_real on public.%I', tabela.relname);
    execute format(
      'create trigger crm_imob_tempo_real after insert or update or delete on public.%I '
      'for each row execute function crm_imob_motor.avisar_mudanca(%s)', tabela.relname, colunas);
  end loop;
end
$$;
`;

/** Confere a assinatura e a validade de um JWT HS256. Devolve os dados ou null. */
export function lerSessao(token, segredo) {
  if (typeof token !== "string") return null;
  const partes = token.split(".");
  if (partes.length !== 3) return null;
  const esperado = crypto.createHmac("sha256", segredo).update(`${partes[0]}.${partes[1]}`).digest();
  let recebido;
  try {
    recebido = Buffer.from(partes[2], "base64url");
  } catch {
    return null;
  }
  if (recebido.length !== esperado.length || !crypto.timingSafeEqual(recebido, esperado)) return null;
  try {
    const cabecalho = JSON.parse(Buffer.from(partes[0], "base64url").toString("utf8"));
    if (cabecalho.alg !== "HS256") return null;
    const dados = JSON.parse(Buffer.from(partes[1], "base64url").toString("utf8"));
    if (typeof dados.exp === "number" && dados.exp * 1000 < Date.now()) return null;
    return dados;
  } catch {
    return null;
  }
}

/** Entende filtros simples, como `account_id=eq.123` e `status=in.(a,b)`. */
export function lerFiltro(texto) {
  if (texto === undefined || texto === null || texto === "") return null;
  if (typeof texto !== "string" || texto.length > 4000) return { invalido: true };
  const igual = texto.indexOf("=");
  if (igual === -1) return { invalido: true };
  const coluna = texto.slice(0, igual);
  const resto = texto.slice(igual + 1);
  const ponto = resto.indexOf(".");
  if (ponto === -1) return { invalido: true };
  const operador = resto.slice(0, ponto);
  const valor = resto.slice(ponto + 1);
  if (operador === "eq" || operador === "neq") return { coluna, operador, valor };
  if (operador === "in") {
    const lista = valor.replace(/^\(/, "").replace(/\)$/, "").split(",").map((v) => v.trim().replace(/^"|"$/g, ""));
    return { coluna, operador, lista };
  }
  return { invalido: true };
}

export function filtroBate(filtro, linha) {
  if (!filtro) return true;
  if (filtro.invalido || !linha) return false;
  const valor = linha[filtro.coluna];
  const texto = valor === null || valor === undefined ? null : String(valor);
  if (filtro.operador === "eq") return texto === filtro.valor;
  if (filtro.operador === "neq") return texto !== filtro.valor;
  if (filtro.operador === "in") return texto !== null && filtro.lista.includes(texto);
  return false;
}

export async function criarTempoReal({ urlDoBanco, portaDaApi, chavePublica, chavePublicaFixa, segredoJwt, registrar }) {
  const avisar = registrar ?? (() => {});
  const conexoes = new Set();
  let proximoId = 1;
  let banco = null;
  let parado = false;

  // ------------------------------------------------------------- banco

  async function ligarBanco() {
    if (parado) return;
    const cliente = new pg.Client({ connectionString: urlDoBanco });
    cliente.on("error", () => religar(cliente));
    cliente.on("end", () => religar(cliente));
    cliente.on("notification", (aviso) => {
      if (aviso.channel !== CANAL || !aviso.payload) return;
      let mudanca;
      try {
        mudanca = JSON.parse(aviso.payload);
      } catch {
        return;
      }
      distribuir(mudanca).catch((erro) => avisar(`tempo real: ${erro?.message ?? erro}`));
    });
    await cliente.connect();
    await cliente.query(SQL_DOS_GATILHOS);
    await cliente.query(`listen ${CANAL}`);
    banco = cliente;
  }

  function religar(cliente) {
    if (banco !== cliente || parado) return;
    banco = null;
    setTimeout(() => ligarBanco().catch(() => religar(null)), 2000).unref();
  }

  /** Conta dona de uma linha: a própria coluna, ou a da conversa a que ela pertence. */
  async function contaDaLinha(linha) {
    if (!linha) return null;
    if (linha.account_id) return String(linha.account_id);
    if (linha.conversation_id && banco) {
      const r = await banco.query("select account_id from public.conversations where id = $1", [linha.conversation_id]);
      return r.rows[0]?.account_id ? String(r.rows[0].account_id) : null;
    }
    return null;
  }

  // --------------------------------------------------------------- API

  async function pedirNaApi(caminho, token) {
    const resposta = await fetch(`http://127.0.0.1:${portaDaApi}${caminho}`, {
      headers: { apikey: chavePublica, authorization: `Bearer ${token}`, accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });
    if (!resposta.ok) return null;
    return resposta.json();
  }

  function caminhoDaLinha(tabela, chave) {
    const parametros = Object.entries(chave).map(([coluna, valor]) => `${encodeURIComponent(coluna)}=eq.${encodeURIComponent(String(valor))}`);
    return `/${encodeURIComponent(tabela)}?${parametros.join("&")}&limit=1`;
  }

  async function contaDaPessoa(canal) {
    if (canal.conta !== undefined) return canal.conta;
    const linhas = await pedirNaApi(`/profiles?select=account_id&user_id=eq.${encodeURIComponent(canal.sessao.sub)}&limit=1`, canal.token);
    canal.conta = linhas?.[0]?.account_id ? String(linhas[0].account_id) : null;
    return canal.conta;
  }

  // -------------------------------------------------------- distribuição

  async function distribuir(mudanca) {
    const { t: tabela, op, pk } = mudanca;
    if (!tabela || !op || !pk) return;

    // Quem pediu esta tabela e este tipo de mudança.
    const interessados = [];
    for (const conexao of conexoes) {
      for (const canal of conexao.canais.values()) {
        const pedidos = canal.pedidos.filter(
          (p) => (p.schema === "public" || p.schema === "*") && (!p.table || p.table === "*" || p.table === tabela) && (p.event === "*" || p.event === op),
        );
        if (pedidos.length > 0) interessados.push({ conexao, canal, pedidos });
      }
    }
    if (interessados.length === 0) return;

    const quando = new Date().toISOString();
    const linhaPorSessao = new Map();

    for (const { conexao, canal, pedidos } of interessados) {
      const sessao = lerSessao(canal.token, segredoJwt);
      if (!sessao || (sessao.role !== "authenticated" && sessao.role !== "service_role")) continue;

      let linha = null;
      let antiga = {};
      if (op === "DELETE") {
        const apagada = mudanca.old ?? pk;
        if (sessao.role !== "service_role") {
          const dona = await contaDaLinha(apagada);
          if (!dona || dona !== (await contaDaPessoa(canal))) continue;
        }
        antiga = pk;
        const servem = pedidos.filter((p) => filtroBate(p.filtro, apagada));
        if (servem.length === 0) continue;
        enviar(conexao, [null, null, canal.topico, "postgres_changes", {
          ids: servem.map((p) => p.id),
          data: { schema: "public", table: tabela, commit_timestamp: quando, type: op, columns: [], record: {}, old_record: antiga, errors: null },
        }]);
        continue;
      }

      // Inserção e alteração: a linha vem pela API, com a sessão de quem vai receber.
      if (!linhaPorSessao.has(canal.token)) {
        const linhas = await pedirNaApi(caminhoDaLinha(tabela, pk), canal.token).catch(() => null);
        linhaPorSessao.set(canal.token, linhas?.[0] ?? null);
      }
      linha = linhaPorSessao.get(canal.token);
      if (!linha) continue;
      const servem = pedidos.filter((p) => filtroBate(p.filtro, linha));
      if (servem.length === 0) continue;
      if (op === "UPDATE") antiga = pk;
      enviar(conexao, [null, null, canal.topico, "postgres_changes", {
        ids: servem.map((p) => p.id),
        data: { schema: "public", table: tabela, commit_timestamp: quando, type: op, columns: [], record: linha, old_record: antiga, errors: null },
      }]);
    }
  }

  // ------------------------------------------------------------ conexão

  function enviar(conexao, mensagem) {
    if (conexao.soquete.readyState === 1) conexao.soquete.send(JSON.stringify(mensagem));
  }

  function responder(conexao, refDeEntrada, ref, topico, status, resposta = {}) {
    enviar(conexao, [refDeEntrada, ref, topico, "phx_reply", { status, response: resposta }]);
  }

  function tratar(conexao, bruto) {
    let mensagem;
    try {
      mensagem = JSON.parse(bruto);
    } catch {
      return;
    }
    if (!Array.isArray(mensagem) || mensagem.length < 5) return;
    const [refDeEntrada, ref, topico, evento, conteudo] = mensagem;
    if (typeof topico !== "string" || topico.length > 300 || typeof evento !== "string") return;

    if (topico === "phoenix" && evento === "heartbeat") {
      responder(conexao, null, ref, "phoenix", "ok");
      return;
    }

    if (evento === "phx_join") {
      const token = conteudo?.access_token === chavePublicaFixa ? chavePublica : conteudo?.access_token;
      const sessao = lerSessao(token, segredoJwt);
      if (!sessao) {
        responder(conexao, refDeEntrada, ref, topico, "error", { reason: "sessão inválida ou vencida" });
        return;
      }
      const lista = conteudo?.config?.postgres_changes ?? [];
      const valida = Array.isArray(lista) && lista.length <= PEDIDOS_POR_CANAL && lista.every((p) => p !== null && typeof p === "object");
      if (!valida || (conexao.canais.size >= CANAIS_POR_CONEXAO && !conexao.canais.has(topico))) {
        responder(conexao, refDeEntrada, ref, topico, "error", { reason: "pedido inválido" });
        return;
      }
      conexao.identificada = true;
      const pedidos = lista.map((p) => ({
        id: proximoId++,
        event: p.event,
        schema: p.schema,
        table: p.table,
        filter: p.filter,
        filtro: lerFiltro(p.filter),
      }));
      conexao.canais.set(topico, { topico, token, sessao, pedidos, conta: undefined });
      responder(conexao, refDeEntrada, ref, topico, "ok", {
        postgres_changes: pedidos.map(({ id, event, schema, table, filter }) => {
          const pedido = { id, event, schema };
          if (table !== undefined) pedido.table = table;
          if (filter !== undefined) pedido.filter = filter;
          return pedido;
        }),
      });
      if (pedidos.length > 0) {
        enviar(conexao, [refDeEntrada, null, topico, "system", {
          extension: "postgres_changes", status: "ok", message: "Subscribed to PostgreSQL", channel: topico.replace(/^realtime:/, ""),
        }]);
      }
      return;
    }

    const canal = conexao.canais.get(topico);
    if (evento === "access_token" && canal) {
      const token = conteudo?.access_token;
      const sessao = lerSessao(token, segredoJwt);
      if (sessao) {
        if (sessao.sub !== canal.sessao.sub) canal.conta = undefined;
        canal.token = token;
        canal.sessao = sessao;
      }
      return;
    }
    if (evento === "phx_leave") {
      conexao.canais.delete(topico);
      responder(conexao, refDeEntrada, ref, topico, "ok");
      enviar(conexao, [refDeEntrada, null, topico, "phx_close", {}]);
      return;
    }
    // Transmissão entre navegadores e presença de canal não são usadas pelo CRM.
    if (ref) responder(conexao, refDeEntrada, ref, topico, "ok");
  }

  const servidor = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });
  servidor.on("connection", (soquete, pedido) => {
    const aparelho = pedido?.socket?.remoteAddress ?? "";
    let doAparelho = 0;
    for (const c of conexoes) if (c.aparelho === aparelho) doAparelho += 1;
    if (doAparelho >= CONEXOES_POR_APARELHO || conexoes.size >= CONEXOES_NO_TOTAL) {
      soquete.on("error", () => {});
      soquete.close(1013);
      return;
    }
    const conexao = { soquete, aparelho, canais: new Map(), viva: true, identificada: false };
    conexoes.add(conexao);
    setTimeout(() => {
      if (!conexao.identificada) soquete.terminate();
    }, TEMPO_PARA_SE_IDENTIFICAR).unref();
    soquete.on("message", (dados, binario) => {
      if (binario) return;
      try {
        tratar(conexao, dados.toString("utf8"));
      } catch (erro) {
        avisar(`tempo real: mensagem recusada: ${erro?.message ?? erro}`);
      }
    });
    soquete.on("pong", () => {
      conexao.viva = true;
    });
    soquete.on("close", () => conexoes.delete(conexao));
    soquete.on("error", () => conexoes.delete(conexao));
  });

  // Derruba conexão que sumiu sem avisar (computador dormiu, rede caiu).
  const vigia = setInterval(() => {
    for (const conexao of conexoes) {
      if (!conexao.viva) {
        conexao.soquete.terminate();
        conexoes.delete(conexao);
        continue;
      }
      conexao.viva = false;
      try {
        conexao.soquete.ping();
      } catch {
        // some no próximo giro
      }
    }
  }, 45000);
  vigia.unref();

  await ligarBanco();

  return {
    /** Entrega ao tempo real um pedido de troca de protocolo vindo do porteiro. */
    atender(pedido, soquete, cabeca) {
      servidor.handleUpgrade(pedido, soquete, cabeca, (ws) => servidor.emit("connection", ws, pedido));
    },
    async parar() {
      parado = true;
      clearInterval(vigia);
      for (const conexao of conexoes) conexao.soquete.terminate();
      servidor.close();
      if (banco) await banco.end().catch(() => {});
    },
  };
}
