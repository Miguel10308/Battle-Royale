ULTIMA QUEDA - PACOTE PARA RENDER

Este projeto mantém apenas o modo Battle Royale. O lobby online usa PeerJS hospedado no mesmo serviço Render, em /peerjs.

PUBLICAR:
1. Extraia esta pasta e envie os arquivos para um repositório GitHub.
2. No Render, escolha New > Blueprint e conecte o repositório.
3. O Render encontrará render.yaml e criará o serviço web.
4. Aguarde o deploy e abra o endereço *.onrender.com.

O serviço usa o plano gratuito quando disponível. No plano free, o Render pode suspender o serviço após inatividade; a primeira abertura pode demorar.

IMPORTANTE:
- Não coloque senhas, tokens ou chaves privadas no código.
- O arquivo index.html já aponta o PeerJS para o mesmo domínio do jogo.
- O clima automático tem 65% de chance de dia, 25% de entardecer, 10% de noite e 12% de chance independente de chuva.
- A lógica multiplayer original foi preservada; esta configuração prepara o servidor de sinalização PeerJS, mas não substitui testes com vários celulares após publicar.
