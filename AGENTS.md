# Instruções para trabalhar no Memora

O Memora é um aplicativo local de gravação e transcrição para macOS. O projeto local no Codex deve apontar para a pasta `memora`. O caminho antigo `sonora` é um link de compatibilidade para a build instalada e o MCP. Confirme a raiz real e leia [README.md](README.md), `package.json` e os testes da área antes de editar. [PROJECT.md](PROJECT.md) é histórico: não trate validações antigas ou comportamentos de candidatas como fatos sobre a build atual.

## Restrições do projeto

- Não feche, reinicie, reinstale ou substitua a instância de uso sem autorização para essa etapa. Mesmo com autorização, confirme que não há gravação nem transcrição ativa antes de interferir na instância.
- O bundle local carrega código do checkout. Use a pasta `memora` como local de trabalho para todas as mudanças e preserve as alterações de outros chats. Mantenha os perfis de teste separados dos dados reais em `.local/`.
- `.local/` guarda dados privados de uso e de execução, incluindo gravações, transcrições e preferências. Não use reuniões reais como fixtures; não copie, apague ou reprocese dados existentes fora do pedido. Não publique logs que contenham áudio, texto de reunião ou credenciais.
- Mantenha o nome visível **Memora**. Identificadores internos com `sonora` (`local.sonora.memora`, `local.sonora.capture`, `SONORA_*`, `window.sonora`) são contratos de compatibilidade, não dívida para limpar junto de outra tarefa.
- Trate OpenAI como opção explícita. Preserve a operação local e o bloqueio de novos envios quando a política da sessão for somente local. Teste com mocks e conteúdo sintético; chamadas reais exigem autorização específica. Não leia, exponha ou copie a chave; o usuário a configura na interface.
- Mantenha o MCP de leitura e a superfície IPC restrita a operações explícitas e validadas no processo principal. Não exponha operações genéricas de arquivos, shell ou IPC no renderer.

## Onde mexer

| Frente | Comece por |
| --- | --- |
| Captura e mudança de dispositivos | `src/recording.js`, `src/capture-device.mjs`, `src/level-monitor.mjs`, `src/retro-buffer.mjs`, `src/native.cjs`, `native/Capture.swift` |
| Barra de menus e HUD (janela que abre ao clicar) | `native/StatusItem.swift`, `src/status-item.cjs`, `src/status-placement.cjs`, `src/main.cjs` |
| Sessões, transcrição e fila | `src/recordings.cjs`, `src/transcription-progress.cjs`, `src/experimental.cjs`, `test/transcription-queue.test.mjs` |
| Histórico, leitor e edição de falas | `src/library.cjs`, `src/reader.js`, `src/transcript-edits.cjs`, `test/long-meeting.test.mjs` |
| OpenAI | `src/openai-settings.cjs`, `src/openai-vault.cjs`, `src/openai-realtime.cjs`, `src/openai-files.cjs`, `test/openai-*.test.mjs` |
| Pacotes e inicialização | `scripts/app-bundle.mjs`, `scripts/start-app.mjs`, `scripts/source-build.mjs` |

## Como validar

1. Rode `npm run check` e os testes do fluxo alterado (`node --test test/<arquivo>.test.mjs`); use `npm test` para a suíte completa.
2. Para mudanças que cruzem janelas, IPC ou captura, escolha o smoke pertinente em perfil isolado e verifique também a recuperação após falha. Smoke não equivale a testar o app instalado.
3. Em captura, cubra início, parada e troca de fonte. Uma desconexão deve preservar a sessão e o áudio já gravado. Em fila, cubra duplicatas, cancelamento e preservação do áudio e da transcrição anterior. No leitor, inclua sessões longas, busca, edição e reabertura.
4. Separe no relato **código alterado**, **testes executados**, **build gerada**, **app instalado** e **teste no app instalado**. Não declare como validado o que passou só em simulação. Se build ou instalação forem autorizadas, preserve um caminho de reversão, confira a assinatura e o caminho que a instância realmente carrega, e nunca restaure dados antigos por cima dos atuais.

Evite escopo lateral: não mude artefatos instalados, dependências, configurações globais ou nomes internos por causa de uma alteração de documentação. Se encontrar divergência relevante, registre o que verificou e atualize apenas a referência afetada.
