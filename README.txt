ÚLTIMA QUEDA - CONTAS ONLINE (PRIMEIRA IMPLEMENTAÇÃO)

O projeto agora inclui:
- Cadastro com nome de usuário e senha.
- Senhas protegidas com bcrypt.
- Sessões JWT com validade de 7 dias.
- PostgreSQL para contas e progresso.
- Salvamento online de configurações, progressão e recordes do HTML 7.5.
- O modo Battle Royale e o lobby 3D do HTML 7.5 foram mantidos.

CONFIGURAÇÃO OBRIGATÓRIA NO RENDER
1. Crie um PostgreSQL no mesmo workspace do serviço.
2. No serviço web ultima-queda, adicione DATABASE_URL usando a conexão interna do banco.
3. Adicione JWT_SECRET com um valor aleatório longo (pelo menos 32 caracteres).
4. Para preparar a conta de dono, adicione:
   OWNER_USERNAME = seu nome de usuário escolhido
   OWNER_SETUP_KEY = uma chave aleatória longa, diferente da senha da conta
5. Faça o deploy.
6. Abra o jogo, selecione Criar conta e registre o nome definido em OWNER_USERNAME.
7. Abra “Configuração inicial do dono”, informe OWNER_SETUP_KEY e crie a conta. Só a primeira conta válida com essa chave recebe a função owner.
8. Depois que a conta do dono for criada, remova OWNER_SETUP_KEY das variáveis do Render. Mantenha OWNER_USERNAME e JWT_SECRET.

IMPORTANTE
- Nunca compartilhe a senha ou OWNER_SETUP_KEY.
- Se o banco não estiver configurado, as rotas de conta respondem com erro de configuração.
- Esta primeira etapa salva o progresso da conta no servidor. A validação autoritativa de moedas, compras, recompensas e resultados de partidas ainda precisa ser implementada antes de considerar o jogo resistente a trapaças.
- O multiplayer PeerJS continua sendo comunicação entre clientes, não um servidor autoritativo de partida.
- Configure backups do PostgreSQL antes de usar contas reais.
