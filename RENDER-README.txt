ULTIMA QUEDA - PUBLICACAO NO RENDER

O servico Render existente esta conectado ao repositorio Miguel10308/Battle-Royale, branch main, diretorio raiz e deploy automatico. Os arquivos server.js, package.json, index.html e render.yaml devem ficar na raiz do repositorio.

VARIAVEIS DO RENDER
Mantenha DATABASE_URL e JWT_SECRET. Depois de enviar este codigo, adicione OWNER_USERNAME=Cirilo e OWNER_SETUP_KEY com uma chave longa e aleatoria. A chave deve ficar apenas nas variaveis do Render, nunca no GitHub ou em mensagens.

PRIMEIRO ACESSO DO PROPRIETARIO
Apos o deploy, abra o jogo, entre na conta Cirilo que ja existe e abra Configuracao inicial do dono para informar OWNER_SETUP_KEY. A chave promove a conta existente, sem criar outra e sem apagar o progresso. Depois de promover a conta existente, remova OWNER_SETUP_KEY do Render. Mantenha OWNER_USERNAME, DATABASE_URL e JWT_SECRET.

SAUDE DO SERVICO
O endpoint /health testa a conexao com o PostgreSQL. Ele retorna status de erro se o banco nao estiver acessivel.

PLANO GRATUITO
O Render pode suspender servicos gratuitos apos periodos sem atividade. A primeira abertura depois da suspensao pode demorar.

ANDROID
O projeto Android carrega https://ultima-queda.onrender.com/ para usar a versao web atual. O workflow do GitHub gera um APK debug como artefato depois de um push.

ANTES DE ABRIR A TODOS
Faca backup do banco e teste /health, cadastro e login do proprietario, cadastro de jogador, salvamento, painel administrativo, bloqueio/desbloqueio e o APK. O codigo foi verificado estaticamente; ainda nao houve teste de ponta a ponta com o banco real.
