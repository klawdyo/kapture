//! Adaptador `Fs`: pasta Vídeos do usuário e criação de diretórios.
//!
//! Quando o Acesso a Pastas Controlado (Windows Defender) bloqueia a escrita
//! em `Videos` para executáveis sem assinatura (erro 0x80070002 no MF),
//! cai automaticamente para uma pasta gravável (`videos` local em `--dev`,
//! `%LOCALAPPDATA%\kapture\videos` ou temp).

use super::com::{init, log_err, take_pwstr};
use cap_core::media::join_win;
use cap_core::ports::Fs;
use cap_core::{CapErr, Res};
use std::path::Path;
use windows::Win32::UI::Shell::{FOLDERID_Videos, SHGetKnownFolderPath, KF_FLAG_DEFAULT};

/// Sistema de arquivos real.
pub struct WinFs;

/// Verifica se o processo consegue criar arquivos em `dir` (detecta bloqueio do Defender).
fn writable(dir: &str) -> bool {
    if std::fs::create_dir_all(dir).is_err() {
        return false;
    }
    let probe = Path::new(dir).join(".kapture-probe");
    match std::fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .open(&probe)
    {
        Ok(f) => {
            drop(f);
            let _ = std::fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

/// Pastas alternativas de vídeo quando `Videos` está bloqueada pelo Windows.
fn fallback_dirs() -> Vec<String> {
    let mut dirs = Vec::new();
    let args: Vec<String> = std::env::args().skip(1).collect();
    if cap_core::log::is_dev(&args) {
        if let Ok(cwd) = std::env::current_dir() {
            dirs.push(join_win(&cwd.to_string_lossy(), "videos"));
        }
    }
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        if !local.is_empty() {
            dirs.push(join_win(&join_win(&local, "kapture"), "videos"));
        }
    }
    let tmp = std::env::temp_dir();
    dirs.push(join_win(
        &join_win(&tmp.to_string_lossy(), "kapture"),
        "videos",
    ));
    dirs
}

impl Fs for WinFs {
    fn ensure_dir(&self, dir: &str) -> Res<()> {
        std::fs::create_dir_all(dir)
            .map_err(|e| CapErr::from(format!("Não foi possível criar a pasta de vídeos: {e}")))
    }

    fn videos_dir(&self) -> Res<String> {
        init();
        // SAFETY: devolve string alocada pelo COM, liberada em `take_pwstr`.
        let p = unsafe { SHGetKnownFolderPath(&FOLDERID_Videos, KF_FLAG_DEFAULT, None) }.map_err(
            |e| {
                log_err("SHGetKnownFolderPath(Videos)", &e);
                CapErr::from("Não foi possível localizar a pasta Vídeos.")
            },
        )?;
        let dir = take_pwstr(p);
        if writable(&dir) {
            return Ok(dir);
        }
        for alt in fallback_dirs() {
            if writable(&alt) {
                crate::logging::get().warn(&format!(
                    "pasta Vídeos '{dir}' bloqueada para escrita (Acesso a Pastas Controlado); salvando em '{alt}'"
                ));
                return Ok(alt);
            }
        }
        Ok(dir)
    }

    fn join(&self, dir: &str, name: &str) -> String {
        join_win(dir, name)
    }
}
