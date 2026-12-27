# Como contribuir

Problema ou ideia: abra uma [issue](https://github.com/dataceler/crm-imobiliaria/issues). Falha de segurança
**não** vai em issue: veja [.github/SECURITY.md](.github/SECURITY.md).

Nunca coloque dado de cliente de verdade em issue, imagem, teste ou exemplo.

## Antes de enviar uma mudança

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

- Mudança grande: converse numa issue primeiro.
- Texto de tela em português fica em `messages/pt.json`.
- Tabela, coluna ou regra nova é uma migração nova em `supabase/migrations`, a partir da 913. Migração já
  publicada não se edita. Toda tabela tem regra de acesso; `supabase/ci/crm-imob-seguranca-checks.sql` confere.
- Mexeu no motor do aplicativo, no login ou no acesso a dado: rode também as conferências de
  [`desktop/README.md`](desktop/README.md#conferências), sempre em dados de teste.

Sua contribuição entra com a licença MIT do projeto.
