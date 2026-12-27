// The host never waits synchronously for JavaScript. A window timer runs while
// a close request is pending, and late callbacks are harmless after cancellation.
use windows::{
    core::{w, HSTRING},
    Win32::{Foundation::HWND, UI::WindowsAndMessaging::*},
};

pub const CLOSE_TIMER: usize = 0x4c43;
pub const TIMEOUT_MS: u32 = 10_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Failure {
    Exited,
    Unresponsive,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Action {
    Notify,
    Exit,
    Ignore,
}

#[derive(Default)]
pub struct Shutdown {
    waiting: bool,
    exited: bool,
    warning: Option<Failure>,
}

impl Shutdown {
    pub fn request(&mut self, loaded: bool) -> Action {
        if self.waiting || self.warning.is_some() {
            return Action::Ignore;
        }
        if self.exited {
            self.warning = Some(Failure::Exited);
            return Action::Ignore;
        }
        if !loaded {
            return Action::Exit;
        }
        self.waiting = true;
        Action::Notify
    }
    pub fn cancel(&mut self) {
        self.waiting = false;
        self.warning = None;
    }
    pub fn failed(&mut self, failure: Failure) {
        match failure {
            Failure::Exited if !self.exited => {
                self.exited = true;
                self.warning = Some(failure)
            }
            Failure::Unresponsive if self.waiting && !self.exited => self.warning = Some(failure),
            _ => {}
        }
    }
    pub fn take_warning(&mut self) -> Option<Failure> {
        let warning = self.warning.take()?;
        self.waiting = false;
        Some(warning)
    }
}

// Called only after returning from WebView2 callbacks and native pickers.
// The default response is "Não", so Enter or Escape never discards edits.
pub unsafe fn confirm_force(hwnd: HWND, reason: Failure) -> bool {
    let cause = match reason {
        Failure::Exited => "O processo da interface foi encerrado.",
        Failure::Unresponsive => "A interface do editor não respondeu ao pedido de fechamento.",
    };
    let text=format!("{cause}\n\nDeseja forçar o fechamento do Lume? Alterações recentes ainda não salvas podem ser perdidas.\n\nEscolha Não para aguardar e manter a janela aberta.");
    MessageBoxW(
        Some(hwnd),
        &HSTRING::from(text),
        w!("Lume — Fechamento"),
        MB_YESNO | MB_ICONWARNING | MB_DEFBUTTON2,
    ) == IDYES
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn timeout_and_duplicates_do_not_discard_changes() {
        let mut s = Shutdown::default();
        assert_eq!(s.request(true), Action::Notify);
        assert_eq!(s.request(true), Action::Ignore);
        s.failed(Failure::Unresponsive);
        assert_eq!(s.take_warning(), Some(Failure::Unresponsive));
        s.failed(Failure::Unresponsive);
        assert_eq!(s.take_warning(), None);
        assert_eq!(s.request(true), Action::Notify);
        s.cancel();
        s.failed(Failure::Unresponsive);
        assert_eq!(s.take_warning(), None);
    }
    #[test]
    fn renderer_exit_prompts_once_until_the_next_close() {
        let mut s = Shutdown::default();
        assert_eq!(s.request(false), Action::Exit);
        s.failed(Failure::Exited);
        assert_eq!(s.take_warning(), Some(Failure::Exited));
        s.failed(Failure::Exited);
        assert_eq!(s.take_warning(), None);
        assert_eq!(s.request(true), Action::Ignore);
        assert_eq!(s.take_warning(), Some(Failure::Exited));
    }
    #[test]
    fn cancel_received_in_the_same_batch_wins_over_timeout() {
        let mut s = Shutdown::default();
        assert_eq!(s.request(true), Action::Notify);
        s.failed(Failure::Unresponsive);
        s.cancel();
        assert_eq!(s.take_warning(), None);
        assert_eq!(s.request(true), Action::Notify);
    }
}
