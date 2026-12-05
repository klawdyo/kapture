//! Camada fina de comandos Tauri: só traduz argumentos/erros e delega
//! aos casos de uso do `cap-core`. Erros chegam à interface como texto
//! em português (contrato).

use crate::adapters::TauriEvents;
use cap_core::app::{CamCtl, Lister, LoggedEnc, MicMeter, Recorder, RegionPick, Update, UrlOpen};
use cap_core::domain::{rename_mp4, Devices, RecCfg, RecState, Region, Targets};
use cap_core::log::{log_ipc, log_ipc_err, log_ui as ui_line};
use cap_core::media::PickChan;
use cap_core::ports::Log;
use cap_core::Res;
use serde::Serialize;
use std::sync::Arc;
use std::time::Instant;
use tauri::{AppHandle, Manager, State};

/// Metadados do vídeo salvo devolvidos à tela de detalhes.
#[derive(Debug, Clone, Serialize)]
pub struct SavedInfo {
    pub path: String,
    pub bytes: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thumb: Option<String>,
}

/// Raiz de composição entregue aos comandos (`app.manage`).
pub struct Core {
    pub rec: Arc<Recorder>,
    pub enc: Arc<LoggedEnc>,
    pub lister: Lister,
    pub cam: CamCtl,
    pub pick: RegionPick,
    pub meter: MicMeter,
    pub url: UrlOpen,
    pub upd: Update,
    pub events: Arc<TauriEvents>,
    pub chan: Arc<PickChan>,
    pub log: Arc<dyn Log>,
}

/// Estado compartilhado nos comandos.
type St<'a> = State<'a, Arc<Core>>;

/// Roda um caso de uso numa thread de trabalho (nunca na principal, pois
/// criar janelas ou esperar o usuário ali travaria o app), converte o erro
/// e registra o comando no log com o resultado e a duração.
async fn blk<T, F>(st: St<'_>, name: &'static str, f: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce(&Core) -> Res<T> + Send + 'static,
{
    let t0 = Instant::now();
    let core = st.inner().clone();
    let r = tauri::async_runtime::spawn_blocking(move || f(&core).map_err(|e| e.0))
        .await
        .map_err(|e| {
            st.log
                .error(&format!("ipc {name}: a thread de trabalho falhou: {e}"));
            "Falha interna ao executar a operação.".to_string()
        })
        .and_then(|r| r);
    log_ipc(&*st.log, name, t0.elapsed().as_millis() as u64, &r);
    r
}

#[tauri::command]
pub async fn list_targets(st: St<'_>, app: AppHandle) -> Result<Targets, String> {
    // Oculta a barra apenas da captura (sem piscar na tela) durante o print das miniaturas.
    let bar = app.get_webview_window("toolbar");
    if let Some(w) = &bar {
        let _ = w.set_content_protected(true);
    }
    let r = blk(st, "list_targets", |c| c.lister.targets()).await;
    if let Some(w) = &bar {
        let _ = w.set_content_protected(false);
    }
    r
}

#[tauri::command]
pub async fn list_devices(st: St<'_>) -> Result<Devices, String> {
    blk(st, "list_devices", |c| c.lister.devices()).await
}

#[tauri::command]
pub async fn toggle_cam(st: St<'_>, visible: bool, dev_id: Option<String>) -> Result<(), String> {
    blk(st, "toggle_cam", move |c| {
        c.cam.toggle(visible, dev_id.as_deref())
    })
    .await
}

#[tauri::command]
pub async fn pick_region(st: St<'_>) -> Result<Option<Region>, String> {
    blk(st, "pick_region", |c| c.pick.pick()).await
}

/// Chamado pela janela do seletor (`None` = cancelou).
#[tauri::command]
pub fn submit_region(st: St<'_>, region: Option<Region>) {
    st.log.info(&format!("ipc submit_region: {region:?}"));
    st.chan.submit(region);
}

#[tauri::command]
pub async fn start_rec(st: St<'_>, mut cfg: RecCfg) -> Result<String, String> {
    // Microfone vazio significa "sem microfone".
    cfg.mic_id = cfg.mic_id.filter(|m| !m.is_empty());
    blk(st, "start_rec", move |c| {
        let warns = c.rec.start(&cfg)?;
        // O VU meter é só visual: se falhar, a gravação segue. Se já mede
        // este microfone (ligado pela barra), `start` reaproveita sem erro.
        if let Some(m) = &cfg.mic_id {
            let _ = c.meter.start(m);
        }
        // Avisos (ex.: áudio dispensado) seguem juntos para a interface; vazio = tudo certo.
        Ok(warns.join(" "))
    })
    .await
}

#[tauri::command]
pub async fn pause_rec(st: St<'_>) -> Result<(), String> {
    blk(st, "pause_rec", |c| c.rec.pause()).await
}

#[tauri::command]
pub async fn resume_rec(st: St<'_>) -> Result<(), String> {
    blk(st, "resume_rec", |c| c.rec.resume()).await
}

#[tauri::command]
pub async fn stop_rec(st: St<'_>) -> Result<String, String> {
    // O medidor continua ligado: quem o desliga é `mic_stop` (a barra).
    blk(st, "stop_rec", |c| c.rec.stop()).await
}

/// Liga o VU meter (reinicia sem erro se já houver um ativo).
#[tauri::command]
pub async fn mic_start(st: St<'_>, mic_id: String) -> Result<(), String> {
    blk(st, "mic_start", move |c| c.meter.start(&mic_id)).await
}

/// Desliga o VU meter e zera o nível.
#[tauri::command]
pub async fn mic_stop(st: St<'_>) -> Result<(), String> {
    blk(st, "mic_stop", |c| c.meter.stop()).await
}

#[tauri::command]
pub fn get_state(st: St<'_>) -> RecState {
    st.rec.state()
}

/// Recebe uma mensagem da interface (erros do WebView) e grava no log.
#[tauri::command]
pub fn log_ui(st: St<'_>, lvl: String, msg: String) {
    ui_line(&*st.log, &lvl, &msg);
}

/// Abre a pasta de logs no Explorer (cria a pasta se ainda não existir).
#[tauri::command]
pub fn open_logs(st: St<'_>) -> Result<(), String> {
    let dir = crate::logging::dir();
    let _ = std::fs::create_dir_all(&dir);
    let r = std::process::Command::new("explorer")
        .arg(&dir)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Não foi possível abrir a pasta de logs: {e}"));
    log_ipc(&*st.log, "open_logs", 0, &r);
    r
}

/// Abre no navegador padrão uma página de release do kapture (só
/// `https://github.com/klawdyo/kapture/releases/*`; o resto é recusado).
#[tauri::command]
pub fn open_url(st: St<'_>, url: String) -> Result<(), String> {
    let r = st.url.open(&url).map_err(|e| e.0);
    log_ipc_err(&*st.log, "open_url", &r);
    r
}

/// Inicia o ciclo de atualização em segundo plano (uma vez por execução;
/// chamadas seguintes só reemitem o estado). O resultado chega pelo evento
/// `update-state`.
#[tauri::command]
pub fn update_start(st: St<'_>) {
    let core = st.inner().clone();
    std::thread::spawn(move || core.upd.run());
}

/// Reinicia o app aplicando a atualização já baixada (estado `ready`).
#[tauri::command]
pub async fn update_apply(st: St<'_>) -> Result<(), String> {
    blk(st, "update_apply", |c| c.upd.apply()).await
}

/// Redimensiona a janela da barra (px lógicos), mantendo centro e base.
#[tauri::command]
pub fn fit_toolbar(st: St<'_>, app: tauri::AppHandle, w: f64, h: f64) -> Result<(), String> {
    let r = crate::fit_toolbar(&app, w, h);
    // Chamado a cada mudança da barra: só as falhas vão ao log.
    log_ipc_err(&*st.log, "fit_toolbar", &r);
    r
}

/// Define se a barra deve ser ocultada da captura (e de prints) durante a gravação.
#[tauri::command]
pub fn set_shield(st: St<'_>, on: bool) {
    st.events.set_shield(on);
}

/// Abre o vídeo MP4 salvo ou a pasta dele no Explorer com o arquivo selecionado.
#[tauri::command]
pub fn open_saved(st: St<'_>, path: String, folder: bool) -> Result<(), String> {
    // Validação mínima: só abre arquivos .mp4 existentes em disco.
    let p = std::path::Path::new(&path);
    let ok_ext = p
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("mp4"));
    if !ok_ext || !p.is_file() {
        return Err("Arquivo de gravação não encontrado.".to_string());
    }
    let r = if folder {
        std::process::Command::new("explorer")
            .arg(format!("/select,{path}"))
            .spawn()
    } else {
        std::process::Command::new("explorer").arg(&path).spawn()
    }
    .map(|_| ())
    .map_err(|e| format!("Não foi possível abrir o arquivo: {e}"));
    log_ipc_err(&*st.log, "open_saved", &r);
    r
}

/// Devolve tamanho em bytes e miniatura da última gravação salva.
#[tauri::command]
pub fn saved_info(st: St<'_>, path: String) -> Result<SavedInfo, String> {
    let bytes = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
    Ok(SavedInfo {
        path,
        bytes,
        thumb: st.enc.last_thumb(),
    })
}

/// Renomeia o vídeo MP4 salvo mantendo a extensão `.mp4` na mesma pasta.
#[tauri::command]
pub fn rename_saved(st: St<'_>, path: String, name: String) -> Result<String, String> {
    let p = std::path::Path::new(&path);
    let ok_ext = p
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("mp4"));
    if !ok_ext || !p.is_file() {
        return Err("Arquivo de gravação não encontrado.".to_string());
    }
    let next = rename_mp4(&path, &name).map_err(|e| e.0)?;
    if next.eq_ignore_ascii_case(&path) {
        return Ok(path);
    }
    if std::path::Path::new(&next).exists() {
        return Err("Já existe um arquivo com esse nome.".to_string());
    }
    let r = std::fs::rename(&path, &next)
        .map(|_| next)
        .map_err(|e| format!("Não foi possível renomear o arquivo: {e}"));
    log_ipc_err(&*st.log, "rename_saved", &r);
    r
}
