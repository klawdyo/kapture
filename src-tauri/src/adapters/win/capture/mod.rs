//! Adaptador `Capture`: vídeo por WGC e áudio por WASAPI, cada um em
//! sua thread, alimentando o `Encoder` com carimbos de tempo coerentes
//! (relógio da gravação sem as pausas).

mod audio;
mod video;

use super::targets::monitors;
use super::worker::Worker;
use crate::adapters::cam::CAM_HWND;
use crate::lk;
use crate::logging;
use audio::Reader;
use cap_core::domain::{Frame, RecCfg};
use cap_core::media::{
    audio_ts_ms, audio_warn, frames_due, has_audio, overlay_circle_bgra, plan, Mixer, Source,
    Timeline, SRC_MIC, SRC_SYS,
};
use cap_core::ports::{Capture, Encoder, MicSink};
use cap_core::{CapErr, Res};
use std::ffi::c_void;
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use video::{Grab, Img};
use windows::Win32::Foundation::{HWND, RECT};
use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_EXTENDED_FRAME_BOUNDS};
use windows::Win32::Graphics::Gdi::{
    BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC, GetDIBits,
    ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, SRCCOPY,
};
use windows::Win32::UI::WindowsAndMessaging::{GetWindowRect, IsWindowVisible};

/// Linha do tempo compartilhada entre as threads de captura.
#[derive(Clone)]
struct Clk {
    t0: Instant,
    tl: Arc<Mutex<Timeline>>,
}

impl Clk {
    fn new() -> Self {
        Clk {
            t0: Instant::now(),
            tl: Arc::new(Mutex::new(Timeline::new(0))),
        }
    }
    fn now(&self) -> u64 {
        self.t0.elapsed().as_millis() as u64
    }
    /// Tempo gravado (ms) e se está pausado.
    fn rec(&self) -> (u64, bool) {
        let t = lk(&self.tl);
        (t.rec_ms(self.now()), t.is_paused())
    }
}

/// Sessão de gravação em andamento.
struct Sess {
    clk: Clk,
    vid: Worker,
    aud: Option<Worker>,
}

/// Estado do laço de áudio.
struct Aud {
    mic: Option<Reader>,
    sys: Option<Reader>,
    mix: Mixer,
    emitted: u64,
    buf: Vec<i16>,
}

/// Captura real de tela e áudio.
pub struct WinCapture {
    sess: Mutex<Option<Sess>>,
    meter: Mutex<Option<Worker>>,
}

impl WinCapture {
    pub fn new() -> Self {
        Self {
            sess: Mutex::new(None),
            meter: Mutex::new(None),
        }
    }
}

/// Lê o retângulo visível de uma janela (DWM sem bordas invisíveis, ou GetWindowRect).
fn win_rect(h: HWND) -> Option<RECT> {
    let mut r = RECT::default();
    // SAFETY: ponteiro válido para RECT; fallback para GetWindowRect.
    unsafe {
        if DwmGetWindowAttribute(
            h,
            DWMWA_EXTENDED_FRAME_BOUNDS,
            &mut r as *mut _ as *mut c_void,
            std::mem::size_of::<RECT>() as u32,
        )
        .is_ok()
        {
            return Some(r);
        }
        GetWindowRect(h, &mut r).ok().map(|_| r)
    }
}

/// Compõe o círculo da webcam sobre o quadro de uma captura de janela única.
/// O WGC de janela captura só o HWND alvo e ignora janelas flutuantes por cima.
fn composite_cam(win_id: u32, img: &mut Img) {
    let raw = CAM_HWND.load(Ordering::Relaxed);
    if raw == 0 {
        return;
    }
    let cam = HWND(raw as *mut c_void);
    let target = HWND(win_id as usize as *mut c_void);
    // SAFETY: consulta simples de visibilidade e leitura GDI com liberação garantida.
    unsafe {
        if !IsWindowVisible(cam).as_bool() {
            return;
        }
        let (Some(wr), Some(cr)) = (
            win_rect(target),
            GetWindowRect(cam, &mut RECT::default()).ok().map(|_| {
                let mut r = RECT::default();
                let _ = GetWindowRect(cam, &mut r);
                r
            }),
        ) else {
            return;
        };
        let side = (cr.right - cr.left).min(cr.bottom - cr.top);
        if side < 16 {
            return;
        }
        let ox = cr.left - wr.left;
        let oy = cr.top - wr.top;
        // Se a webcam estiver totalmente fora da janela gravada, não há o que compor.
        if ox + side <= 0 || oy + side <= 0 || ox >= img.w as i32 || oy >= img.h as i32 {
            return;
        }
        let sdc = GetDC(None);
        if sdc.is_invalid() {
            return;
        }
        let mdc = CreateCompatibleDC(Some(sdc));
        if mdc.is_invalid() {
            ReleaseDC(None, sdc);
            return;
        }
        let bmp = CreateCompatibleBitmap(sdc, side, side);
        if bmp.is_invalid() {
            let _ = DeleteDC(mdc);
            ReleaseDC(None, sdc);
            return;
        }
        let old = SelectObject(mdc, bmp.into());
        let ok = BitBlt(mdc, 0, 0, side, side, Some(sdc), cr.left, cr.top, SRCCOPY).is_ok();
        if ok {
            let mut bi = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: side,
                    biHeight: -side,
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };
            let mut buf = vec![0u8; (side * side * 4) as usize];
            if GetDIBits(
                mdc,
                bmp,
                0,
                side as u32,
                Some(buf.as_mut_ptr() as *mut _),
                &mut bi,
                DIB_RGB_COLORS,
            ) > 0
            {
                overlay_circle_bgra(&mut img.data, img.w, img.h, &buf, side as u32, ox, oy);
            }
        }
        let _ = SelectObject(mdc, old);
        let _ = DeleteObject(bmp.into());
        let _ = DeleteDC(mdc);
        ReleaseDC(None, sdc);
    }
}

/// Inicia a thread de vídeo: um quadro por período, repetindo o último
/// quando a tela não muda (FPS constante).
fn start_video(cfg: &RecCfg, clk: Clk, sink: Arc<dyn Encoder>) -> Res<Worker> {
    let mons = monitors();
    let pl = plan(cfg, &mons).inspect_err(|e| {
        logging::get().error(&format!(
            "captura: plano inválido: {e} (monitores: {mons:?})"
        ));
    })?;
    logging::get().info(&format!("captura: plano {pl:?}, {} fps", cfg.fps));
    let period = Duration::from_micros(1_000_000 / cfg.fps.max(1) as u64);
    let win_id = match pl.src {
        Source::Window(id) => Some(id),
        Source::Monitor(_) => None,
    };
    Worker::start(
        period,
        move || Grab::new(pl.src, pl.crop),
        move |g: &mut Grab| {
            let (ts, paused) = clk.rec();
            if paused {
                return;
            }
            let img = lk(&g.latest).clone();
            if let Some(mut i) = img {
                if let Some(id) = win_id {
                    composite_cam(id, &mut i);
                }
                // Erros de escrita são reportados no `finish` do encoder.
                let _ = sink.write_video(&Frame {
                    w: i.w,
                    h: i.h,
                    ts_ms: ts,
                    data: i.data,
                });
            }
        },
    )
}

/// Inicia a thread de áudio: lê microfone e/ou loopback a cada 10 ms,
/// mistura e entrega ao encoder o que o relógio da gravação pede.
///
/// Uma fonte que não abre é dispensada (erro no log, aviso ao usuário) e a
/// gravação segue com as outras; sem nenhuma fonte, não há thread de áudio.
fn start_audio(cfg: &RecCfg, clk: Clk, sink: Arc<dyn Encoder>) -> (Option<Worker>, Vec<String>) {
    let (mic_id, sys) = (cfg.mic_id.clone().filter(|m| !m.is_empty()), cfg.sys);
    let warns = Arc::new(Mutex::new(Vec::<String>::new()));
    let w = warns.clone();
    let r = Worker::start(
        Duration::from_millis(10),
        move || {
            let open = |src: usize, r: Res<Reader>| match r {
                Ok(r) => Some(r),
                Err(e) => {
                    let nome = if src == SRC_MIC {
                        "microfone"
                    } else {
                        "som do sistema"
                    };
                    logging::get().warn(&format!("áudio: {nome} dispensado: {e}"));
                    lk(&w).push(audio_warn(src));
                    None
                }
            };
            let mic = mic_id
                .as_deref()
                .and_then(|id| open(SRC_MIC, Reader::mic(id)));
            let sys = if sys {
                open(SRC_SYS, Reader::system())
            } else {
                None
            };
            if mic.is_none() && sys.is_none() {
                return Err(CapErr::from("Nenhuma fonte de áudio disponível."));
            }
            Ok(Aud {
                mic,
                sys,
                mix: Mixer::new(),
                emitted: 0,
                buf: Vec::new(),
            })
        },
        move |a: &mut Aud| {
            // Sempre drena as fontes (para não estourar o buffer do WASAPI).
            for (src, r) in [(SRC_MIC, &mut a.mic), (SRC_SYS, &mut a.sys)] {
                if let Some(r) = r {
                    a.buf.clear();
                    r.read(&mut a.buf);
                    a.mix.push(src, &a.buf);
                }
            }
            let (ms, paused) = clk.rec();
            if paused {
                a.mix.clear();
                return;
            }
            let due = frames_due(ms, a.emitted);
            if due > 0 {
                let pcm = a.mix.pull(due as usize);
                let _ = sink.write_audio(&pcm, audio_ts_ms(a.emitted));
                a.emitted += due;
            }
        },
    );
    let warns = std::mem::take(&mut *lk(&warns));
    match r {
        Ok(w) => (Some(w), warns),
        Err(e) => {
            logging::get().warn(&format!("áudio: gravação segue sem áudio: {e}"));
            (None, warns)
        }
    }
}

impl Capture for WinCapture {
    fn start(&self, cfg: &RecCfg, sink: Arc<dyn Encoder>) -> Res<Vec<String>> {
        let mut g = lk(&self.sess);
        if g.is_some() {
            return Err("Já existe uma captura em andamento.".into());
        }
        let clk = Clk::new();
        let vid = start_video(cfg, clk.clone(), sink.clone())?;
        logging::get().info("captura: vídeo iniciado");
        // Falha de áudio não derruba o vídeo: vira aviso.
        let (aud, warns) = if has_audio(cfg) {
            start_audio(cfg, clk.clone(), sink)
        } else {
            (None, Vec::new())
        };
        logging::get().info(&format!(
            "captura: áudio {}",
            if aud.is_some() {
                "iniciado"
            } else {
                "desligado"
            }
        ));
        *g = Some(Sess { clk, vid, aud });
        Ok(warns)
    }

    fn pause(&self) -> Res<()> {
        let g = lk(&self.sess);
        let s = g.as_ref().ok_or("Não há captura em andamento.")?;
        lk(&s.clk.tl).pause(s.clk.now());
        Ok(())
    }

    fn resume(&self) -> Res<()> {
        let g = lk(&self.sess);
        let s = g.as_ref().ok_or("Não há captura em andamento.")?;
        lk(&s.clk.tl).resume(s.clk.now());
        Ok(())
    }

    fn stop(&self) -> Res<()> {
        // Para o vídeo e o áudio e espera as threads (sem mais escritas).
        if let Some(mut s) = lk(&self.sess).take() {
            s.vid.stop();
            if let Some(a) = s.aud.as_mut() {
                a.stop();
            }
        }
        Ok(())
    }

    fn mic_start(&self, mic_id: &str, sink: MicSink) -> Res<()> {
        let id = mic_id.to_string();
        let w = Worker::start(
            Duration::from_millis(30),
            move || Reader::mic(&id).map(|r| (r, Vec::<i16>::new())),
            move |(r, buf): &mut (Reader, Vec<i16>)| {
                buf.clear();
                r.read(buf);
                if !buf.is_empty() {
                    sink(buf);
                }
            },
        )?;
        // Substitui (e para) um medidor anterior, se houver.
        *lk(&self.meter) = Some(w);
        Ok(())
    }

    fn mic_stop(&self) -> Res<()> {
        lk(&self.meter).take();
        Ok(())
    }
}
