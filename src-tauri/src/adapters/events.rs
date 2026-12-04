//! Adaptador `Events`: publica eventos para as janelas via Tauri.

use cap_core::domain::{protected, RecState, UpdState};
use cap_core::ports::Events;
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager};

/// Carga do evento `mic-level`.
#[derive(Serialize, Clone)]
struct Level {
    level: f32,
}

/// Emite `mic-level`, `rec-state` e `update-state` para todas as janelas.
pub struct TauriEvents {
    app: AppHandle,
    /// Última proteção aplicada à barra (evita reaplicar a cada tique de 1 s).
    on: AtomicBool,
    /// Preferência do usuário: ocultar a barra durante a gravação (padrão: sim).
    enabled: AtomicBool,
    /// Se há gravação ativa ou pausada no momento.
    active: AtomicBool,
}

impl TauriEvents {
    /// Cria o emissor de eventos com a proteção de captura habilitada por padrão.
    pub fn new(app: AppHandle) -> Self {
        Self {
            app,
            on: AtomicBool::new(false),
            enabled: AtomicBool::new(true),
            active: AtomicBool::new(false),
        }
    }

    /// Aplica na janela `toolbar` a combinação de preferência do usuário e estado da gravação.
    fn sync(&self) {
        let want = self.enabled.load(Ordering::SeqCst) && self.active.load(Ordering::SeqCst);
        if self.on.swap(want, Ordering::SeqCst) != want {
            if let Some(w) = self.app.get_webview_window("toolbar") {
                let _ = w.set_content_protected(want);
            }
        }
    }

    /// Atualiza a preferência de ocultar a barra durante a gravação e sincroniza a janela.
    pub fn set_shield(&self, enabled: bool) {
        self.enabled.store(enabled, Ordering::SeqCst);
        self.sync();
    }

    /// Liga ou desliga a exclusão da barra da captura conforme a regra pura `protected`.
    fn shield(&self, st: &RecState) {
        self.active.store(protected(st.state), Ordering::SeqCst);
        self.sync();
    }
}

impl Events for TauriEvents {
    fn mic_level(&self, level: f32) {
        // Falha de emissão não deve interromper a gravação.
        let _ = self.app.emit("mic-level", Level { level });
    }

    fn rec_state(&self, st: &RecState) {
        self.shield(st);
        let _ = self.app.emit("rec-state", *st);
    }

    fn update_state(&self, st: &UpdState) {
        let _ = self.app.emit("update-state", st);
    }
}
