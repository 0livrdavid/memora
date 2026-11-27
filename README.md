# Memora

Aplicativo local para macOS que grava reuniões e outras conversas e organiza o áudio, as transcrições e os momentos importantes em um histórico. O Memora fica na barra de menus e usa Electron na interface e componentes nativos em Swift para acessar recursos do macOS.

## Usar no Mac

1. Abra **Aplicativos → Memora** e clique no ícone na barra de menus.
2. Em **Configurações**, escolha o microfone e a fonte de áudio do computador. Se quiser isolar o áudio da chamada, selecione os aplicativos desejados, como Chrome e Discord. Conceda apenas as permissões exigidas pelos recursos que você for usar.
3. Inicie a gravação pela barra de menus. Durante a sessão, você pode marcar um momento ou capturar uma imagem quando os respectivos controles estiverem disponíveis.
4. Pare e salve. No **Histórico**, abra a gravação para acompanhar a transcrição, ouvir trechos e revisar falas e falantes. Quando já houver uma transcrição em andamento, novas solicitações podem entrar na fila.

A gravação retroativa é opcional: quando habilitada, mantém um trecho recente de áudio em memória, pelo tempo configurado, até você acionar a gravação retroativa. Os medidores de nível também podem acessar as fontes selecionadas sem gerar uma gravação. Avise os participantes e confirme que pode gravar antes de iniciar.

### Transcrição e privacidade

- **Local:** o fluxo de transcrição usa WhisperX e Nemotron, com runtimes e modelos preparados neste Mac. Não depende de chave da OpenAI.
- **OpenAI (opcional):** a integração depende da configuração, da chave, dos modelos disponíveis e do consentimento. Os recursos têm configurações próprias, como transcrição, transcrição ao vivo, perguntas e resumo. Ativar a integração pode enviar áudio ou texto à OpenAI e gerar cobrança. Não use reuniões reais para testar a integração.
- **Dados:** gravações e preferências nesta instalação ficam em `.local/`. Trate essa pasta como privada: não a compartilhe nem a use como área de testes. A limpeza pelo app é permanente; revise os itens selecionados antes de confirmar.

## Desenvolvimento

**Pasta do projeto no Codex:** `/Users/davidoliveira/Code/Electron/memora`.

São necessários Node.js 22 ou superior, um runtime Electron disponível e as Command Line Tools do Xcode para compilar os helpers. Se a descoberta do Electron falhar, `SONORA_ELECTRON` pode apontar para o executável de um runtime já instalado. A captura nativa depende da versão do macOS e das permissões da instância que estiver em execução.

| Comando | O que faz |
| --- | --- |
| `npm run web` | Serve as telas conectadas ao Memora aberto neste Mac, em `http://127.0.0.1:4173`. Abra o link de conexão exibido no terminal. |
| `npm run check` | Verifica a sintaxe dos arquivos JavaScript de `src/` e `scripts/`. |
| `npm test` | Executa a suíte Node em `test/*.test.mjs`. |
| `npm run smoke` | Executa o smoke do Electron em perfil isolado; pode compilar helpers. |
| `npm run smoke:recording` | Exercita o fluxo de gravação com áudio sintético no perfil de teste. |
| `npm run test:native` | Usa captura nativa real; execute só em teste autorizado e controlado. |
| `npm run build:app` | Gera ou atualiza o pacote local; não é o mesmo que instalar em Aplicativos. |

O modo web usa os HTML, CSS e módulos de `src/`. A versão atualizada do Memora precisa estar aberta no Mac com o mesmo perfil (`SONORA_DATA` ou `.local`). O comando serve a interface em `127.0.0.1` e se conecta ao aplicativo por um socket privado. Abra uma vez o link de conexão do terminal no navegador desejado. A biblioteca e a fila de transcrição são compartilhadas. Exclusões e outras ações que pedem confirmação exibem o diálogo do Memora no Mac. A opção **Gravação no Mac** abre os controles de captura do aplicativo. A importação web recebe arquivos de até 8 GB e guarda o áudio da reunião após o processamento.

Use `npm run web -- --port 4174` para trocar a porta, `npm run web -- --read-only` para consultar a biblioteca real com o aplicativo fechado ou `npm run web -- --demo` para experimentar com dados sintéticos em um perfil temporário.

**Após a renomeação:** a pasta `sonora` continua como link de compatibilidade para inicializações e integrações antigas. Abra a versão instalada por **Aplicativos → Memora**. `npm start` pode falhar a partir da pasta nova porque o launcher compara os caminhos registrados no recibo da build. Não apague o recibo, o pacote anterior ou o link para forçar a inicialização.

### Onde encontrar cada parte

- `src/main.cjs` e os arquivos `*-preload.cjs`: ciclo do Electron, janelas e ponte IPC.
- `src/recording.js`, `src/recordings.cjs` e `native/`: captura, persistência do áudio, integração com macOS.
- `src/reader.js`, `src/transcript-*.cjs` e `src/transcript-*.mjs`: leitura, revisão e processamento dos trechos.
- `src/openai-*.cjs`, `src/experimental.cjs` e `src/experimental-worker.py`: integração opcional, processamento local e workers.
- `scripts/` e `test/`: launchers, build e verificações.

Consulte [AGENTS.md](AGENTS.md) antes de alterar o código. [PROJECT.md](PROJECT.md) registra decisões e evidências de etapas anteriores; [INSTALLATION.md](INSTALLATION.md) descreve uma candidata histórica específica. Para saber o que vale na versão atual, confira o código e a build em uso.
