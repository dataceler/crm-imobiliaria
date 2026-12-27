// Freio de tentativas de senha.
//
// Conta os erros de senha por três ângulos, porque cada um cobre uma forma de ataque:
//   - pessoa + aparelho: alguém insistindo na conta de um colega;
//   - aparelho: um aparelho testando várias contas;
//   - pessoa: vários aparelhos na mesma conta (limite alto, para ninguém travar um colega de
//     propósito com poucos erros).
// Passou do limite, espera. A espera dobra a cada nova rodada de erros, até uma hora. Entrar com
// a senha certa zera a contagem daquela pessoa naquele aparelho.

const MINUTO = 60_000;
const REGRAS = {
  pessoaNoAparelho: { limite: 5, janela: 15 * MINUTO, espera: MINUTO },
  aparelho: { limite: 30, janela: 15 * MINUTO, espera: 5 * MINUTO },
  pessoa: { limite: 40, janela: 15 * MINUTO, espera: 5 * MINUTO },
};
const ESPERA_MAXIMA = 60 * MINUTO;
const MAXIMO_DE_REGISTROS = 20_000;

export function criarFreio({ agora = Date.now, regras = REGRAS } = {}) {
  const registros = new Map();

  const chaves = (email, aparelho) => {
    const pessoa = String(email ?? "").trim().toLowerCase().slice(0, 320);
    return [
      ["pessoaNoAparelho", `pa|${aparelho}|${pessoa}`],
      ["aparelho", `a|${aparelho}`],
      ["pessoa", `p|${pessoa}`],
    ];
  };

  // Quem é usado volta para o fim da fila, então os mais antigos estão na frente: olhar só os
  // primeiros basta, e o custo por tentativa não cresce com a quantidade guardada.
  function limpar() {
    const hora = agora();
    let olhados = 0;
    for (const [chave, r] of registros) {
      const vencido = r.emCurso === 0 && r.ate < hora && r.fim + ESPERA_MAXIMA < hora;
      // Ataque com milhões de nomes: os mais antigos saem, a memória não cresce sem fim.
      if (vencido || registros.size > MAXIMO_DE_REGISTROS) registros.delete(chave);
      olhados += 1;
      if (olhados >= 8 && registros.size <= MAXIMO_DE_REGISTROS) break;
    }
  }

  const novo = (hora, regra) => ({ erros: 0, emCurso: 0, fim: hora + regra.janela, ate: 0, rodadas: 0 });

  return {
    /** Segundos que faltam para poder tentar de novo; 0 se pode. */
    espera(email, aparelho) {
      const hora = agora();
      let falta = 0;
      for (const [tipo, chave] of chaves(email, aparelho)) {
        const r = registros.get(chave);
        if (!r) continue;
        if (r.ate > hora) falta = Math.max(falta, r.ate - hora);
        // As que ainda estão sem resposta também contam: disparar mil de uma vez não fura o limite.
        else if ((r.fim < hora ? 0 : r.erros) + r.emCurso >= regras[tipo].limite) falta = Math.max(falta, 1000);
      }
      return Math.ceil(falta / 1000);
    },
    /** Marca uma tentativa em curso. Devolve a função que registra o resultado dela. */
    comecar(email, aparelho) {
      const hora = agora();
      const usadas = chaves(email, aparelho).map(([tipo, chave]) => {
        const r = registros.get(chave) ?? novo(hora, regras[tipo]);
        r.emCurso += 1;
        registros.delete(chave);
        registros.set(chave, r);
        return [tipo, chave, r];
      });
      limpar();
      let acabou = false;
      return (resultado) => {
        if (acabou) return;
        acabou = true;
        const fim = agora();
        for (const [tipo, chave, r] of usadas) {
          const regra = regras[tipo];
          r.emCurso -= 1;
          if (resultado === "certa" && tipo === "pessoaNoAparelho") registros.delete(chave);
          if (resultado !== "errada") continue;
          if (r.fim < fim) {
            r.erros = 0;
            r.fim = fim + regra.janela;
          }
          r.erros += 1;
          if (r.erros >= regra.limite) {
            r.ate = fim + Math.min(regra.espera * 2 ** r.rodadas, ESPERA_MAXIMA);
            r.rodadas += 1;
            r.erros = 0;
            r.fim = r.ate + regra.janela;
          }
        }
      };
    },
    tamanho: () => registros.size,
  };
}
