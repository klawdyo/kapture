//! Adaptador `Cam`: cria/fecha a janela da webcam (a câmera é aberta
//! pela própria página via getUserMedia; aqui só passamos `?dev=`).

use crate::logging;
use cap_core::media::cam_page;
use cap_core::ports::Cam;
use cap_core::{CapErr, Res};
use std::sync::atomic::{AtomicUsize, Ordering};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

const LABEL: &str = "webcam";
const ERR: &str = "Não foi possível abrir a janela da webcam.";

/// HWND da janela da webcam enquanto estiver visível (0 quando fechada).
/// Usado pela captura de janela única para compor a webcam sobre o vídeo.
pub static CAM_HWND: AtomicUsize = AtomicUsize::new(0);

/// Guarda o HWND atual da janela da webcam (no Windows).
fn set_cam_hwnd(w: &tauri::WebviewWindow) {
    #[cfg(windows)]
    if let Ok(h) = w.hwnd() {
        CAM_HWND.store(h.0 as usize, Ordering::Relaxed);
    }
    #[cfg(not(windows))]
    let _ = w;
}

/// Registra o erro do Tauri e devolve a mensagem para o usuário.
fn bad<E: std::fmt::Display>(ctx: &'static str) -> impl FnOnce(E) -> CapErr {
    move |e| {
        logging::get().error(&format!("janela da webcam: {ctx}: {e}"));
        CapErr::from(ERR)
    }
}

/// Controla a janela `webcam`.
pub struct TauriCam {
    app: AppHandle,
}

impl TauriCam {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }

    /// Cria a janela a partir da configuração (`create: false` no conf),
    /// apontando direto para a página com o `?dev=` desejado.
    fn build(&self, dev_id: Option<&str>) -> Res<()> {
        let mut cfg = self
            .app
            .config()
            .app
            .windows
            .iter()
            .find(|w| w.label == LABEL)
            .cloned()
            .ok_or_else(|| {
                logging::get().error("janela da webcam: configuração não encontrada");
                ERR
            })?;
        cfg.url = WebviewUrl::App(cam_page(dev_id).into());
        cfg.visible = true;
        let w = WebviewWindowBuilder::from_config(&self.app, &cfg)
            .and_then(|b| b.build())
            .map_err(bad("criar"))?;
        set_cam_hwnd(&w);
        logging::get().info("janela da webcam: criada");
        Ok(())
    }
}

impl Cam for TauriCam {
    fn show(&self, dev_id: Option<&str>) -> Res<()> {
        // Recria sempre limpa (evita o bug de navegar a partir de `about:blank`).
        if let Some(old) = self.app.get_webview_window(LABEL) {
            CAM_HWND.store(0, Ordering::Relaxed);
            let _ = old.destroy();
        }
        self.build(dev_id)
    }

    fn hide(&self) -> Res<()> {
        CAM_HWND.store(0, Ordering::Relaxed);
        if let Some(w) = self.app.get_webview_window(LABEL) {
            // Destruir a janela libera o hardware da câmera imediatamente e evita travar ao reabrir.
            w.destroy().map_err(bad("fechar"))?;
            logging::get().info("janela da webcam: fechada");
        }
        Ok(())
    }
}
