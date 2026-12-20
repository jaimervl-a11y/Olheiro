# Olheiro

App de análise esportiva (começando pela NBA): linhas de jogadores com histórico de acerto (X/10), média por quarto, matchup contra a defesa do adversário, múltiplas e sinais ao vivo.

- `engine/build.py` — motor de dados. Puxa a ESPN (jogos, estatísticas, jogada a jogada por quarto, lesões) e, se houver a chave, a The Odds API (linhas e odds). Gera `docs/data/nba.json`.
- `docs/` — o app web (abre no celular e pode ser instalado na Tela de Início).
- `.github/workflows/atualizar.yml` — roda o motor a cada 2 horas e salva os dados.

A chave da The Odds API fica no segredo `ODDS_API_KEY` do repositório (Settings → Secrets and variables → Actions). Sem ela, o app usa linhas estimadas pela média recente.
