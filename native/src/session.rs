use crate::{
    documents::{Documents, Pending, MAX},
    AppResult,
};
use serde_json::{json, Value};
use std::{
    fs::{self, File},
    io::Read,
    os::windows::fs::{MetadataExt, OpenOptionsExt},
    path::{Component, Path, PathBuf, Prefix},
};

/// One guard per editor window. Windows releases the handle even after an abnormal exit.
/// Keep the guard separate from the JSON because each commit replaces that file atomically.
struct Slot {
    _guard: File,
    path: PathBuf,
}

pub struct Session {
    directory: PathBuf,
    slot: Option<Slot>,
    state: Value,
    synced: bool,
}

fn saved_path(field: &Value) -> Option<PathBuf> {
    let path = PathBuf::from(field.as_str()?);
    // Do not follow a UNC or device path from an edited session file at startup.
    match path.components().next()? {
        Component::Prefix(p) if matches!(p.kind(), Prefix::Disk(_)) && path.is_absolute() => {
            Some(path)
        }
        _ => None,
    }
}

fn read_state(path: &Path) -> AppResult<Value> {
    let meta = path.symlink_metadata()?;
    let limit = (6 * MAX + 1024 * 1024) as u64;
    if !meta.is_file() || meta.file_attributes() & 0x400 != 0 || meta.len() > limit {
        return Err("Arquivo de sessão inválido.".into());
    }
    let mut bytes = Vec::new();
    File::open(path)?.take(limit + 1).read_to_end(&mut bytes)?;
    let state: Value = serde_json::from_slice(&bytes)?;
    if state["version"] != 1
        || state["draft"]
            .as_str()
            .is_some_and(|v| v.len() > MAX || v.contains('\0'))
    {
        return Err("Sessão incompatível.".into());
    }
    Ok(state)
}

fn has_draft(state: &Value) -> bool {
    state["draft"].as_str().is_some_and(|s| !s.is_empty())
}

fn lock(path: &Path, create: bool) -> std::io::Result<File> {
    File::options()
        .read(true)
        .write(true)
        .create(create)
        .truncate(false)
        .share_mode(0)
        .custom_flags(0x00200000)
        .open(path.with_extension("lock"))
}
fn busy(e: &std::io::Error) -> bool {
    matches!(e.raw_os_error(), Some(32 | 33))
}

impl Session {
    pub fn new(directory: PathBuf) -> Self {
        Self {
            directory,
            slot: None,
            state: json!({"version":1}),
            synced: false,
        }
    }

    fn acquire(&mut self, explicit: bool, warnings: &mut Vec<String>) -> AppResult<()> {
        fs::create_dir_all(&self.directory)?;
        if self.directory.symlink_metadata()?.file_attributes() & 0x400 != 0 {
            return Err("Pasta de sessões vinculada.".into());
        }
        // A command-line file must never displace an unsaved draft. Without one,
        // slot 0 comes first, then any draft left by a closed window.
        let mut spare = None;
        for n in 0..256 {
            let path = self.slot_path(n);
            let exists = path.try_exists()?;
            if spare.is_some() && !exists {
                continue;
            }
            let guard = match lock(&path, true) {
                Ok(f) => f,
                Err(e) if spare.is_some() || busy(&e) => continue,
                Err(e) => return Err(e.into()),
            };
            let mut state = None;
            if exists {
                state = read_state(&path).ok();
                if state.is_none() {
                    if spare.is_none() {
                        warnings.push(format!(
                            "A sessão {} está danificada e foi preservada.",
                            n + 1
                        ));
                    }
                    continue;
                }
            }
            let draft = state.as_ref().is_some_and(has_draft);
            if explicit && draft {
                if self.state["folder"].is_null() {
                    self.state["folder"] = state.unwrap()["folder"].take();
                }
                continue;
            }
            let slot = Slot {
                _guard: guard,
                path,
            };
            if explicit || draft || n == 0 {
                spare = Some((slot, state));
                break;
            }
            spare.get_or_insert((slot, state));
        }
        let (slot, state) = spare.ok_or("Todas as sessões estão ocupadas.")?;
        if let Some(state) = state {
            self.state = state;
            self.synced = true;
        }
        self.slot = Some(slot);
        Ok(())
    }

    fn slot_path(&self, n: usize) -> PathBuf {
        self.directory.join(format!("session-{n}.json"))
    }

    /// Whether a closed window left a draft that this one is not showing.
    fn other_drafts(&self) -> bool {
        (0..256).map(|n| self.slot_path(n)).any(|path| {
            path.exists()
                && self.slot.as_ref().is_none_or(|own| own.path != path)
                && !lock(&path, false).is_err_and(|e| busy(&e))
                && read_state(&path).is_ok_and(|state| has_draft(&state))
        })
    }

    pub fn restore(&mut self, docs: &mut Documents, explicit: Option<&Path>) -> Value {
        let mut warnings = Vec::new();
        if let Err(e) = self.acquire(explicit.is_some(), &mut warnings) {
            warnings.push(format!("Não foi possível acessar os rascunhos locais. {e}"));
        }
        if self.other_drafts() {
            warnings.push(
                "Há outro rascunho guardado. Abra uma nova janela do Lume para recuperá-lo.".into(),
            );
        }
        let mut folder = Value::Null;
        let mut doc = Value::Null;
        let mut cursor = self.state["cursor"].as_u64().unwrap_or(0);
        if let Some(root) = saved_path(&self.state["folder"]) {
            match docs.list(&root) {
                Ok(list) => folder = list,
                Err(_) => warnings.push("A pasta da sessão anterior não está disponível.".into()),
            }
        }
        let previous = saved_path(&self.state["file"]);
        if let Some(path) = explicit.or(previous.as_deref()) {
            match docs.open(path) {
                Ok(file) => {
                    doc = file;
                    if docs.current != previous {
                        cursor = 0
                    }
                }
                Err(e) => {
                    cursor = 0;
                    warnings.push(format!("Não foi possível abrir {}. {e}", path.display()));
                }
            }
        } else if let Some(text) = self.state["draft"].as_str().filter(|v| !v.is_empty()) {
            doc = json!({"draft":true,"name":"Sem título.md","text":text});
        } else {
            cursor = 0
        }
        let mut result = json!({"session":true,"doc":doc,"folder":folder,"cursor":cursor});
        if !warnings.is_empty() {
            result["warning"] = Value::String(warnings.join("\n"))
        }
        result
    }

    fn set(&mut self, key: &str, value: Value) {
        if self.state[key] != value {
            self.state[key] = value;
            self.synced = false;
        }
    }

    fn persist(&mut self) -> AppResult<()> {
        let slot = self
            .slot
            .as_ref()
            .ok_or("A sessão não está disponível. Use Salvar como para guardar o documento.")?;
        if !self.synced {
            Pending::new(&slot.path)?.write(&serde_json::to_vec(&self.state)?, None)?;
            self.synced = true;
        }
        Ok(())
    }

    pub fn checkpoint(&mut self, docs: &Documents, cursor: u64, guide: bool) -> AppResult<()> {
        self.set("folder", json!(docs.root));
        if !guide {
            self.set("file", json!(docs.current));
            self.set("cursor", json!(cursor));
            if docs.current.is_some() {
                self.set("draft", Value::Null)
            }
        }
        self.persist()
    }

    pub fn draft(&mut self, docs: &Documents, text: &str, cursor: u64) -> AppResult<()> {
        if docs.current.is_some() {
            return Err("O documento já possui um arquivo.".into());
        }
        if text.len() > MAX || text.contains('\0') {
            return Err("Rascunho inválido ou maior que 16 MiB.".into());
        }
        self.set(
            "draft",
            if text.is_empty() {
                Value::Null
            } else {
                Value::String(text.into())
            },
        );
        self.checkpoint(docs, if text.is_empty() { 0 } else { cursor }, false)
    }

    // File operations have already succeeded. A session failure must not make
    // the editor retry them. Keep the state dirty so the next checkpoint reports
    // any persistent error and can retry the same atomic write.
    pub fn switched(&mut self, docs: &Documents) {
        self.set("draft", Value::Null);
        let _ = self.checkpoint(docs, 0, false);
    }
    pub fn new_document(&mut self, docs: &mut Documents, guide: bool) {
        docs.reset();
        // A discarded draft must not return when the guide closes. Only a saved
        // file may remain the previous document behind an unedited guide.
        if !guide || self.state["draft"].is_string() {
            self.switched(docs)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            let id = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let path =
                std::env::temp_dir().join(format!("lume-session-{}-{id}", std::process::id()));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
        fn restore(&self, entry: Option<&Path>) -> (Session, Documents, Value) {
            let mut docs = Documents::default();
            let mut session = Session::new(self.0.clone());
            let initial = session.restore(&mut docs, entry);
            (session, docs, initial)
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            for file in fs::read_dir(&self.0).unwrap().flatten() {
                let _ = fs::remove_file(file.path());
            }
            let _ = fs::remove_dir(&self.0);
        }
    }

    #[test]
    fn restore_file_and_folder_and_cursor() -> AppResult<()> {
        let dir = Fixture::new();
        let file = dir.0.join("ação.md");
        fs::write(&file, "Atenção")?;
        {
            let (mut s, mut d, initial) = dir.restore(Some(&file));
            assert_eq!(initial["doc"]["text"], "Atenção");
            d.list(&dir.0)?;
            assert!(s.draft(&d, "não permitido", 0).is_err());
            s.checkpoint(&d, 4, false)?;
            s.new_document(&mut d, true);
            s.checkpoint(&d, 90, true)?;
        }
        let (s, _, initial) = dir.restore(None);
        assert_eq!(initial["cursor"], 4);
        assert_eq!(initial["folder"]["root"], json!(dir.0));
        assert_eq!(initial["doc"]["path"], json!(file));
        drop(s);
        fs::remove_file(file)?;
        let (_, _, missing) = dir.restore(None);
        assert!(missing["warning"].is_string());
        assert!(missing["doc"].is_null());
        assert!(missing["folder"].is_object());
        Ok(())
    }

    #[test]
    fn simultaneous_windows_keep_separate_drafts() -> AppResult<()> {
        let dir = Fixture::new();
        let (mut s1, d1, _) = dir.restore(None);
        s1.draft(&d1, "Janela 1", 5)?;
        let (mut s2, d2, empty) = dir.restore(None);
        assert!(empty["doc"].is_null());
        s2.draft(&d2, "Janela 2", 2)?;
        drop((s1, s2));
        let (a, _, one) = dir.restore(None);
        let (_b, _, two) = dir.restore(None);
        assert_eq!(one["doc"]["text"], "Janela 1");
        assert_eq!(one["cursor"], 5);
        assert_eq!(two["doc"]["text"], "Janela 2");
        drop(a);
        Ok(())
    }

    #[test]
    fn hidden_draft_is_announced_and_opens_in_the_next_window() -> AppResult<()> {
        let dir = Fixture::new();
        let file = dir.0.join("nota.md");
        fs::write(&file, "Arquivo")?;
        // Slot 0 keeps a draft, slot 1 a file and slot 2 another draft.
        let (mut s0, d0, first) = dir.restore(None);
        assert!(first["warning"].is_null());
        let (mut s1, mut d1, _) = dir.restore(None);
        let (mut s2, d2, _) = dir.restore(None);
        s0.draft(&d0, "Primeiro", 1)?;
        d1.open(&file)?;
        s1.switched(&d1);
        s2.draft(&d2, "Escondido", 1)?;
        drop((s0, s1, s2));
        let (a, _, one) = dir.restore(None);
        assert_eq!(one["doc"]["text"], "Primeiro");
        assert!(one["warning"].as_str().unwrap().contains("outro rascunho"));
        let (b, _, two) = dir.restore(None);
        assert_eq!(two["doc"]["text"], "Escondido");
        // Every remaining draft is already open in a window.
        assert!(two["warning"].is_null());
        let (c, _, three) = dir.restore(None);
        assert_eq!(three["doc"]["text"], "Arquivo");
        assert!(three["warning"].is_null());
        drop((a, b, c));
        let (_d, _, explicit) = dir.restore(Some(&file));
        assert_eq!(explicit["doc"]["text"], "Arquivo");
        let warning = explicit["warning"].as_str().unwrap();
        assert_eq!(warning.matches("rascunho").count(), 1);
        Ok(())
    }

    #[test]
    fn explicit_file_wins_without_erasing_recovery() -> AppResult<()> {
        let dir = Fixture::new();
        let file = dir.0.join("externo.md");
        fs::write(&file, "Aberto")?;
        let (mut s, d, _) = dir.restore(None);
        s.draft(&d, "Minha anotação", 8)?;
        drop(s);
        let (_other, _, opened) = dir.restore(Some(&file));
        assert_eq!(opened["doc"]["text"], "Aberto");
        let (_, _, original) = dir.restore(None);
        assert_eq!(original["doc"]["text"], "Minha anotação");
        Ok(())
    }

    #[test]
    fn clearing_or_replacing_draft_never_revives_it() -> AppResult<()> {
        let dir = Fixture::new();
        for mode in 0..4 {
            let (mut s, mut d, _) = dir.restore(None);
            s.draft(&d, "Descartar", 3)?;
            match mode {
                0 => s.draft(&d, "", 0)?,
                1 => s.new_document(&mut d, false),
                2 => s.new_document(&mut d, true),
                _ => {
                    d.save(&dir.0.join("nova.md"), "Salvo")?;
                    s.switched(&d)
                }
            }
            drop(s);
            let (_, _, next) = dir.restore(None);
            if mode < 3 {
                assert!(next["doc"].is_null())
            } else {
                assert_eq!(next["doc"]["text"], "Salvo")
            }
        }
        Ok(())
    }

    #[test]
    fn autosave_never_recreates_missing_file_or_clobbers_other_window() -> AppResult<()> {
        let dir = Fixture::new();
        let path = dir.0.join("texto.md");
        fs::write(&path, "Versão 1")?;
        let mut d = Documents::default();
        assert!(d.autosave("não salvar").is_err());
        let mut other = Documents::default();
        d.open(&path)?;
        other.open(&path)?;
        d.autosave("Versão 2")?;
        assert!(other.autosave("Versão antiga").is_err());
        assert_eq!(fs::read_to_string(&path)?, "Versão 2");
        fs::remove_file(&path)?;
        assert!(d.autosave("Texto órfão").is_err());
        assert!(!path.exists());
        Ok(())
    }

    #[test]
    fn malformed_session_is_preserved() -> AppResult<()> {
        let dir = Fixture::new();
        let path = dir.0.join("session-0.json");
        fs::write(&path, "incompleto")?;
        let (mut s, d, next) = dir.restore(None);
        assert!(next["warning"].is_string());
        s.draft(&d, "Texto recuperável", 4)?;
        assert_eq!(fs::read_to_string(path)?, "incompleto");
        Ok(())
    }
}
