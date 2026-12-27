# Licenças de terceiros

O CRM Imob é distribuído com a licença MIT ([`LICENSE`](LICENSE)). Ele parte de um projeto aberto e usa peças
de outros, cada uma com a licença dela. Os textos completos estão em [`licencas/`](licencas/).

## Código que está neste repositório

| De quem | O que foi usado | Licença |
|---|---|---|
| [wacrm](https://github.com/ArnasDon/wacrm), de Arnas Donauskas | A base do sistema, a partir do commit `d5b642f` | MIT, em [`LICENSE`](LICENSE) |
| [Tremor](https://github.com/tremorlabs/tremor) | Gráfico de barras, em `src/components/tremor/`, com mudanças | Apache 2.0, em `licencas/tremor.txt` |
| [Supabase](https://github.com/supabase/supabase) | O `docker-compose.yml` de `install/` foi adaptado do deles | Apache 2.0, em `licencas/supabase-docker.txt` |
| [opus-recorder](https://github.com/chris-rudmin/opus-recorder) | Gravador de áudio, em `public/opus/` | MIT, em `licencas/opus-recorder.txt` |
| [supabase/auth](https://github.com/supabase/auth) e [supabase/storage](https://github.com/supabase/storage) | Remendos em `desktop/patches/` | MIT e Apache 2.0, em `licencas/supabase-auth.txt` e `licencas/supabase-storage.txt` |

## Programas que vão dentro do instalador

| Programa | Licença |
|---|---|
| PostgreSQL, nos binários de [postgresql-binaries](https://github.com/theseus-rs/postgresql-binaries) | PostgreSQL, em `licencas/postgresql.txt` e `licencas/postgresql-binarios.txt` |
| pgvector | PostgreSQL, em `licencas/pgvector.txt` |
| PostgREST | MIT, em `licencas/postgrest.txt` |
| supabase/auth, com remendo nosso | MIT, em `licencas/supabase-auth.txt` |
| supabase/storage, com remendo nosso | Apache 2.0, em `licencas/supabase-storage.txt` |
| Electron e Chromium | MIT e outras, nos arquivos `LICENSE` que acompanham o aplicativo |

As bibliotecas de Node.js estão em `package.json` e `desktop/motor/package.json`; a licença de cada uma
vem na pasta dela, em `node_modules`.

WhatsApp e Meta são marcas dos donos delas. Este projeto não tem vínculo com eles nem com a Supabase.
