# Última Queda — kit de preparação para CrazyGames

Documento de trabalho. Não representa submissão concluída nem aprovação da plataforma.

## 1. Metadados preliminares

**Título:** Última Queda  
**Título internacional sugerido:** Last Drop (confirmar se o título internacional será usado)  
**Gênero:** 3D action / battle royale / multiplayer  
**Idioma da descrição:** inglês, com português como idioma adicional.

### Short description (EN)
Drop into a colorful 3D arena, explore the map, collect supplies, build ice defenses, and try to be the last player standing.

### Long description (EN)
Última Queda is a 3D multiplayer survival game set in colorful arenas. Explore different locations, collect supplies, customize your character, complete missions, and use ice barriers to adapt to each match. Play on desktop or mobile with responsive controls, improve your rank, and compete to become the last player standing.

### Short description (PT-BR)
Entre em arenas 3D, explore o mapa, colete recursos, construa defesas de gelo e tente ser o último jogador na partida.

**Observação:** descrição preliminar. Confirmar os modos disponíveis e a experiência real na build que será enviada antes de preencher o portal.

## 2. Brief para o Cloud: capas

Criar três versões coerentes da mesma arte, sem inventar telas ou recursos que não existem no jogo.

- **Paisagem:** 1920 × 1080, proporção 16:9.
- **Retrato:** 800 × 1200, proporção 2:3.
- **Quadrada:** 800 × 800, proporção 1:1.

### Direção visual
- Usar o personagem e o universo visual reais de Última Queda como referência.
- Arena 3D colorida, cenário amplo, sensação de aventura e competição.
- Uma barreira de gelo pode aparecer como elemento visual reconhecível.
- Composição limpa, personagem em destaque e leitura fácil em miniatura.
- Inserir somente o título “ÚLTIMA QUEDA” na arte.
- Não inserir molduras, botões, chamadas como “Play Now”, ícones de lojas ou logotipos de outras plataformas.
- Não copiar personagens, marcas, mapas ou artes de outros jogos.
- Manter cores, personagem e identidade consistentes nas três proporções.

**Importante:** as capas podem ser ilustrações promocionais, mas devem representar honestamente o universo do jogo. Não apresentar recursos que não existam.

## 3. Brief para o Cloud: vídeos de prévia

A CrazyGames solicita duas versões do vídeo de prévia:

- Paisagem, 1080p, 16:9.
- Retrato, 1080p, 2:3.
- Duração máxima: 20 segundos.
- Tamanho máximo: 50 MB por vídeo.
- Sem áudio.
- Começar com a mesma arte estática usada como capa.
- Sem barras pretas, cursor visível, telas pretas, transições de logotipo, textos promocionais ou ícones de aplicativos/redes sociais.

### Roteiro sugerido (15–20 segundos)
1. Mostrar a capa estática por um instante.
2. Cortar para uma entrada ampla da arena real.
3. Mostrar deslocamento do personagem e exploração do mapa.
4. Mostrar a coleta de recursos e a construção de uma defesa de gelo.
5. Mostrar uma mudança rápida de cenário ou modo que realmente exista na versão final.
6. Encerrar com um momento de vitória ou celebração real do jogo.

Usar captura da build real sempre que o vídeo mostrar gameplay. Não simular menus, jogadores, mapas, interface ou funcionalidades que não estejam presentes. Exportar sem áudio e preparar as duas proporções separadamente.

## 4. Capturas de tela reais

Preparar capturas limpas da build atual para o material de apresentação e revisão:
- Lobby principal.
- Visão ampla de uma arena.
- Partida em andamento, com a interface legível.
- Tela de personalização/progressão, se estiver presente na versão enviada.

As capturas devem vir do jogo real. Não substituir gameplay por imagens geradas por IA.

## 5. Revisão técnica antes de gerar o ZIP HTML5

### Situação encontrada no repositório
- A entrada web principal está em `index.html`.
- O backend está em `server.js` e usa PostgreSQL, JWT e rotas `/api/*`.
- O `package.json` só define o comando de inicialização do servidor; não existe atualmente um comando de build/export HTML5.
- A interface chama algumas rotas com caminhos relativos, por exemplo `/api/leaderboard`.
- O módulo de conta usa `location.origin` como endereço da API.
- O backend limita CORS às origens locais `http://localhost:8082` e `http://127.0.0.1:8082`.
- O fluxo atual apresenta uma tela própria de cadastro/login quando não existe sessão.

### Bloqueios técnicos identificados
1. **Endereço da API:** no domínio da CrazyGames, `location.origin` e `/api/*` apontariam para a origem da plataforma, não para o backend Render. É necessário configurar uma base de API explícita para a build CrazyGames.
2. **CORS:** o backend ainda não autoriza a origem real que será usada no preview CrazyGames. A origem exata deve ser confirmada no portal antes de adicioná-la à allowlist. Não abrir CORS para qualquer domínio.
3. **Login:** os requisitos da Basic Launch não permitem opções externas de login. O fluxo atual de conta própria precisa ser adaptado para permitir jogar como convidado na versão CrazyGames. Para uma implementação completa, a conta CrazyGames deve ser ligada ao progresso do jogador conforme a documentação oficial.
4. **SDK:** o PR inicial do SDK está baseado em uma versão anterior da branch principal. O código precisa ser reaplicado/revisado sobre a versão atual do jogo antes de considerar a integração atualizada.
5. **Salvamento de progresso:** o jogo usa atualmente o backend próprio e armazenamento local. A integração com o módulo Data da CrazyGames e a estratégia de migração precisam ser definidas para a versão da plataforma.
6. **Identidade da plataforma:** a integração completa de conta exige o identificador do jogo fornecido pelo Developer Portal e validação do token no servidor. Não inventar esse identificador.

## 6. Pacote de publicação

O pacote de submissão deverá conter a build web atualizada, com `index.html` como entrada e apenas os arquivos realmente necessários. O backend continuará hospedado separadamente no Render; não colocar segredos, `DATABASE_URL`, `JWT_SECRET`, chaves de proprietário ou outros valores privados dentro do ZIP.

Antes de gerar o ZIP final:
- Atualizar a build com as mudanças aprovadas.
- Definir a URL correta do backend.
- Confirmar as regras CORS da origem de preview.
- Adaptar o fluxo de convidado/conta.
- Integrar e inicializar o SDK v3.
- Verificar tamanho inicial, tamanho total e quantidade de arquivos.
- Gerar um ZIP limpo e identificar a versão/commit de origem.

## 7. Submissão

A submissão será feita no Developer Portal: carregar o pacote HTML5, preencher título, descrição, instruções/controles, categoria e imagens, selecionar as opções de salvamento compatíveis com a implementação e enviar para análise.

A CrazyGames exige três capas (paisagem, retrato e quadrada) e dois vídeos de prévia (paisagem e retrato). A análise e a aprovação são decisões da plataforma. A pessoa adulta responsável pela conta deverá revisar os termos e realizar as confirmações exigidas pelo portal.

## 8. Fontes oficiais consultadas

- SDK HTML5 v3: https://docs.crazygames.com/sdk/intro/
- Requisitos de publicação: https://docs.crazygames.com/requirements/intro/
- Integração de contas: https://docs.crazygames.com/requirements/account-integration/
- Módulo de dados: https://docs.crazygames.com/sdk/data/
- Capas e vídeos: https://docs.crazygames.com/requirements/game-covers/
- Requisitos técnicos: https://docs.crazygames.com/requirements/technical/
