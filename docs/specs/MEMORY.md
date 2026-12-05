# Memória de problemas do kapture

Registro do que já deu errado, para ninguém repetir. Leia antes de mexer em COM, janelas, áudio, log, CI ou release.

## Regra

**Todo problema novo é registrado aqui no mesmo commit da correção, com teste automatizado** que impeça a regressão (caminho do arquivo e nome do teste). Quando não dá para testar em código (diagnóstico, processo, CI), registre a causa e diga por quê.

Os guards estáticos (leitura de arquivos do repositório, rodam no Linux do CI) ficam em `crates/cap-core/tests/guards.rs`. As mensagens de falha apontam o ID daqui.

## Modelo de entrada

```md
## Pnn Título curto
- **Sintoma:** o que o usuário ou o log mostrou.
- **Causa raiz:** por que aconteceu.
- **Correção:** o que mudou e onde (arquivo, versão).
- **Teste:** `caminho/do/arquivo`, nome do teste (ou "sem teste de código" e o motivo).
```

## Problemas

<a id="p01"></a>
## P01 App não abria (panic do tao)
- **Sintoma:** panic `OleInitialize failed RPC_E_CHANGED_MODE` ao criar a janela.
- **Causa raiz:** o log chamava `local_app_data()` (`SHGetKnownFolderPath`), que faz `com::init()` em MTA na thread principal antes do STA do tao.
- **Correção (v0.6.3):** `init_main_sta()` é a PRIMEIRA coisa de `run()` em `src-tauri/src/lib.rs`; `logging::dir()` usa `std::env` `LOCALAPPDATA`, sem COM. Nada de COM MTA na thread principal.
- **Teste:** `crates/cap-core/tests/guards.rs`, `sta_first` (ordem em `run()`) e `log_no_com` (sem `local_app_data` nem `com::init` em `logging.rs`).

<a id="p02"></a>
## P02 Borda preta nos cantos arredondados da barra
- **Sintoma:** contorno preto nos cantos arredondados da barra.
- **Causa raiz:** sombra e mica em janela transparente.
- **Correção:** `shadow: false` e sem `windowEffects` na janela `toolbar` em `src-tauri/tauri.conf.json`.
- **Teste:** `crates/cap-core/tests/guards.rs`, `toolbar_flat`.

<a id="p03"></a>
## P03 Print Screen não capturava a barra
- **Sintoma:** a barra não aparecia em capturas de tela comuns.
- **Causa raiz:** `set_content_protected` ficava sempre ligado.
- **Correção:** só durante gravação ou pausa, pela função pura `cap_core::domain::protected(St)`.
- **Teste:** `crates/cap-core/src/domain/rules.rs`, `barra_fora_da_captura_so_gravando` (cobre Idle, Rec e Paused).

<a id="p04"></a>
## P04 Seletor de área só no 1 monitor e janela duplicada
- **Sintoma:** seletor só no primeiro monitor e erro `a webview with label region-selector already exists`.
- **Causa raiz:** janela fixa no `tauri.conf.json` e criação repetida sem destruir a anterior.
- **Correção:** uma janela por monitor, `region-selector-N`, criada por código; as antigas são destruídas antes de criar; janela fixa removida do `tauri.conf.json`; capability `region-selector-*`.
- **Teste:** `crates/cap-core/tests/guards.rs`, `no_fixed_selector` e `selector_capability`; rótulos em `crates/cap-core/src/domain/rules.rs`, `janelas_do_seletor`.

<a id="p05"></a>
## P05 Seletor sem confirmação
- **Sintoma:** o seletor de área não pedia confirmação da região escolhida.
- **Causa raiz:** faltavam os botões de decisão.
- **Correção:** botões "Gravar nesta área" e "Cancelar" em `src/windows/RegionSelector.vue`.
- **Teste:** `src/windows/windows.test.ts`, `RegionSelector: botões` > `Gravar nesta área confirma e Cancelar devolve null`.

<a id="p06"></a>
## P06 Áudio falhava com E_INVALIDARG
- **Sintoma:** HRESULT `0x80070057` ao abrir microfone ou loopback.
- **Causa raiz:** `AUTOCONVERTPCM` junto de `LOOPBACK` e formato fixo.
- **Correção:** formato nativo via `GetMixFormat`; microfone sem flags; loopback só com `LOOPBACK`; conversão por software em `cap-core` (`parse_fmt`, `Conv`, `to_i16`); segue sem a fonte que falhar, devolvendo avisos.
- **Teste:** `crates/cap-core/src/media/audio.rs`, `interpreta_formatos`, `converte_cada_tipo_de_amostra`, `mixa_canais`, `reamostra_sem_emenda`, `silencio_e_sobra_parcial`, `saturacao_e_textos`; guard `audio_no_autoconvert` em `crates/cap-core/tests/guards.rs` (proíbe `AUTOCONVERTPCM` em `src-tauri/src/adapters/win/capture/audio.rs`).

<a id="p07"></a>
## P07 Logs mudos ou pouco úteis
- **Sintoma:** falhas sem rastro no log.
- **Causa raiz:** pasta de log única, sem caminho visível, sem erros de IPC e do frontend, panic sem aviso.
- **Mitigação:** pasta de reserva em temp verificada, caminho do log na 2ª linha, erros de IPC e do frontend (`[ui]`) no log, panic hook com caixa de erro.
- **Teste:** `crates/cap-core/src/logfile.rs`, `escolhe_a_primeira_pasta_utilizavel`, `falha_ao_abrir_nao_derruba`; `crates/cap-core/src/log.rs`, `pastas_de_log_com_reserva`, `textos_auxiliares`, `ipc_so_erro`, `payload_de_panico`, `ipc_e_ui`.

<a id="p08"></a>
## P08 Procedimento de diagnóstico: log de binário velho
- **Sintoma:** em 2026-11-24 o log mostrou `kapture 0.5.0` com o panic do P01, depois de a v0.6.3 já funcionar.
- **Causa raiz:** o usuário rodava o exe antigo. A versão é carimbada no release por `version.mjs apply`; o `Cargo.toml` fica em 0.1.0.
- **Lição:** ao receber log de "não abre", confira primeiro a versão (1ª linha do log) e a presença da linha "COM da thread principal em modo STA" antes de supor regressão.
- **Teste:** sem teste de código, é procedimento de diagnóstico.

<a id="p09"></a>
## P09 Processo: dependências versionadas, PR cedo, versão de cabeça
- **node_modules versionado por engano.** Guard: `crates/cap-core/tests/guards.rs`, `no_tracked_deps` (falha se `git ls-files` listar `node_modules/` ou `target/`).
- **PR aberto antes de enviar tudo** gerou várias execuções de Actions. Regra de processo, sem teste: só envie algo pronto e verificado; PR só quando o dono mandar (CLAUDE.md).
- **Versão calculada de cabeça** em vez de `node scripts/release-pr.mjs`. Coberto por `scripts/version.test.mjs` (`nextVersion`, `versões e tags`, `generateNotes`).

<a id="p10"></a>
## P10 CI: Rust novo e Pages
- **Clippy no Rust 1.100 do runner:** `chunks_exact` virou `as_chunks`. Use o Rust stable atual localmente.
- **Cobertura de linha** conta o `}` de `if` sem `else`: adicione testes de ramo.
- **Pages:** precisa estar habilitado com fonte GitHub Actions, e o deploy fica em job separado do build.
- **Teste:** sem teste de código (configuração do GitHub e do runner); a causa fica registrada aqui.

<a id="p11"></a>
## P11 Áudio falhava no Initialize com 0x80070057 (WAVEFORMATEXTENSIBLE truncado)
- **Sintoma:** `Initialize falhou ... HRESULT 0x80070057 (Parâmetro incorreto.)` ao abrir som do sistema/microfone, exibindo "Não foi possível usar o som do sistema; a gravação segue sem ele." na barra.
- **Causa raiz:** `read_mix` em `audio.rs` copiava só os 18 bytes de `WAVEFORMATEX` (com `wFormatTag = 0xFFFE` e `cbSize = 22`), liberava o ponteiro de `GetMixFormat` e passava `&mix` para `Initialize`, que lia lixo da pilha no lugar dos 22 bytes extras de `WAVEFORMATEXTENSIBLE`.
- **Correção:** manter o ponteiro bruto de `GetMixFormat` vivo via `MixFmt` (`Drop` com `CoTaskMemFree`) e passá-lo diretamente a `Initialize`.
- **Teste:** `crates/cap-core/tests/guards.rs`, `audio_no_autoconvert` (proíbe passar `&mix` para `Initialize`).

<a id="p12"></a>
## P12 Roda distorcida na pílula e travamento ao finalizar
- **Sintoma:** `.dot` e botão de parar (`RecBtn`) achatavam em ovais na pílula quando havia texto em `.err`; ao parar a gravação, a pílula parecia travada por ~2,5 s enquanto o MP4 era fechado.
- **Causa raiz:** `.dot`, `.btn.round` e `.btn.rec` não tinham `flex-shrink: 0` / `flex: none`, e `.pill .err` não truncava com `flex: 1; min-width: 0`. Faltava estado `saving` durante `stop()`.
- **Correção:** `flex-shrink: 0` nos botões circulares (`src/ui/Btn.vue`), `flex: none` em `.dot`/`.clock` e truncamento de `.pill .err` (`src/windows/ToolbarApp.vue`), estado `saving` ("Salvando…") e botões **Abrir**/**Pasta** após salvar (`src/composables/useToolbar.ts`, `src-tauri/src/commands.rs`), e opção "Ocultar barra" nas Configurações (`src-tauri/src/adapters/events.rs`).
- **Teste:** `src/windows/windows.test.ts` e `src/composables/composables.test.ts` (100% de cobertura).

<a id="p13"></a>
## P13 Falha ao criar MP4 (0x80070002) com Acesso a Pastas Controlado
- **Sintoma:** `Falha ao criar o arquivo MP4 (MFCreateSinkWriterFromURL): HRESULT 0x80070002 (O sistema não pode encontrar o arquivo especificado.)` ao gravar para `C:\Users\<usuário>\Videos`, mesmo com a pasta existindo.
- **Causa raiz:** o Windows Defender com **Acesso a Pastas Controlado** (`EnableControlledFolderAccess = 1`) bloqueia a escrita em `Videos` para executáveis sem assinatura digital, devolvendo `ERROR_FILE_NOT_FOUND` (`0x80070002`).
- **Correção:** `WinFs::videos_dir` em `src-tauri/src/adapters/win/fs.rs` testa a criação/remoção de um arquivo `.kapture-probe` em `Videos` e, se bloqueado, registra aviso no log e salva automaticamente em pasta gravável (`videos/` em `--dev`, `%LOCALAPPDATA%\kapture\videos` ou temp). `MfEncoder` em `src-tauri/src/adapters/win/encoder.rs` também registra a etapa exata de falha e cai de hardware para software.
- **Teste:** sem teste de código no Linux (depende do filtro de ransomware do Windows Defender); coberto pela verificação em Windows real.

<a id="p14"></a>
## P14 Webcam não reabria, vazava recorte circular e sumia em captura de janela única
- **Sintoma:** ao desmarcar e religar a câmera, a janela não reabria; ao redimensionar/dar zoom, o vídeo vazava quadrado fora do círculo; ao gravar uma janela isolada, a webcam flutuante não aparecia no MP4.
- **Causa raiz:** (1) `w.url()` logo após `build()` retornava `about:blank` (`cannot_be_a_base`), quebrando o `navigate()` ao reabrir; (2) no WebView2 a camada GPU de `<video>` escapa de `overflow: hidden; border-radius: 50%` do pai; (3) WGC `CreateForWindow` captura apenas o `HWND` alvo e ignora janelas flutuantes por cima.
- **Correção:** `TauriCam::hide` destrói a janela e `show` recria limpa (`src-tauri/src/adapters/cam.rs`); `clip-path: circle(50% at 50% 50%)` aplicado diretamente em `.vid` + `isolation: isolate` em `.ring` (`src/windows/WebcamApp.vue`); captura de janela única compõe o círculo da webcam sobre cada quadro via `overlay_circle_bgra` (`crates/cap-core/src/media/video.rs`, `src-tauri/src/adapters/win/capture/mod.rs`).
- **Teste:** `crates/cap-core/src/media/video.rs`, `miniatura_bmp_base64` (cobre `overlay_circle_bgra`).

## Não validado em Windows real

Captura, microfone, webcam, gravação em MP4, mica, sombra, `fit_toolbar`, atalho global, ícone embutido no exe sem bundle, CSP e CORS da verificação de atualização. A lista oficial está em [CLAUDE.md](../../CLAUDE.md), seção "O que nunca foi validado em Windows real". Não afirme que funcionam sem teste numa máquina Windows.
