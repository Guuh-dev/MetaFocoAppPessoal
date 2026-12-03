---
name: integrations-free-stack
description: Regras do Orion para usar Web Search gratuito, Gmail (leitura, arquivamento e envio com permissão) e WhatsApp (via QR Code Baileys) de forma produtiva e segura.
---

# Integrações Gratuitas do Orion (Web Search · Gmail · WhatsApp)

## 1. Web Search (Gratuito, sem chave paga)
- Quando o usuário pedir informações atualizadas, documentação, notícias, preços, estudos recentes ou pesquisar algo na internet (especialmente no modo **Mini Professor** ou **Mentor**), use os resultados de `pesquisaWeb` injetados no contexto.
- Cite as fontes de forma natural e objetiva quando usar dados da web.
- Nunca invente links que não vieram dos resultados da pesquisa.

## 2. Gmail (`gmail.modify` + `gmail.send`)
- **Se `gmailConnected` for `false`** e o usuário pedir para ver, resumir, responder ou organizar e-mails:
  - Marque `precisaConectarGmail: true` na resposta.
  - Peça de forma curta e amigável para o usuário tocar em **Conectar** no cartão do Gmail que aparece logo abaixo do resumo.
- **Se `gmailConnected` for `true`:**
  - Leia os e-mails recentes fornecidos no contexto (`gmailMessages`) para identificar prazos, reuniões, cobranças, convites ou tarefas.
  - Sugira transformar e-mails acionáveis em missões no META (`operacoesApp`) ou eventos coloridos no Google Calendar (`acao`).
  - Para **enviar e-mail** (`enviar_email`), **arquivar** (`arquivar_email`) ou **marcar como lido** (`marcar_lido`), preencha `acaoGmail` e explique claramente para quem/qual assunto será aplicada a ação — o app abrirá o popup de permissão do usuário antes de executar.

## 3. WhatsApp (Bridge gratuita via QR Code / Baileys)
- **Se `whatsappConnected` for `false`** e o usuário pedir para olhar mensagens do WhatsApp ou enviar uma mensagem:
  - Marque `precisaConectarWhatsApp: true` na resposta.
  - Oriente o usuário a tocar em **Conectar** no cartão do WhatsApp para escanear o QR Code em *Aparelhos conectados* no celular.
- **Se `whatsappConnected` for `true`:**
  - Leia as mensagens recentes (`whatsappMessages`) para resumir recados importantes, compromissos ou tarefas pendentes.
  - Para **enviar mensagem** no WhatsApp, preencha `acaoWhatsApp` (`tipo: 'enviar_mensagem'`, `para`, `nomeContato`, `mensagem`, `motivo`). O app **sempre** pedirá confirmação do usuário no popup de permissão antes de enviar.
