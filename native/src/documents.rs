use crate::{history::History, AppError, AppResult, Transient};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::{
    collections::BTreeSet,
    fs::{self, File},
    io::{Read, Write},
    os::windows::fs::MetadataExt,
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
};
use windows::{
    core::{HSTRING, PCWSTR},
    Win32::Storage::FileSystem::{MoveFileW, ReplaceFileW, REPLACE_FILE_FLAGS},
};

pub const MAX: usize = 16 * 1024 * 1024;
pub(crate) const REPARSE: u32 = 0x400;
fn extension(path: &Path) -> String {
    path.extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
}
fn supported(path: &Path) -> bool {
    matches!(
        extension(path).as_str(),
        "md" | "mdown" | "markdown" | "mkd" | "txt"
    )
}
pub(crate) fn read(path: &Path, max: usize) -> AppResult<Vec<u8>> {
    let meta = path.symlink_metadata()?;
    if !meta.is_file() || meta.file_attributes() & REPARSE != 0 {
        return Err("Escolha um arquivo local sem atalhos.".into());
    }
    if meta.len() > max as u64 {
        return Err(format!("O arquivo excede {} MiB.", max / 1048576).into());
    }
    let mut bytes = Vec::with_capacity(meta.len() as usize);
    File::open(path)?
        .take(max as u64 + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() > max {
        return Err("Arquivo grande demais.".into());
    }
    Ok(bytes)
}
fn note(path: &Path) -> AppResult<String> {
    if !supported(path) {
        return Err("Escolha um arquivo Markdown ou .txt.".into());
    }
    let text = String::from_utf8(read(path, MAX)?)
        .map_err(|_| "Converta uma cópia do arquivo para UTF-8.")?;
    if text.contains('\0') {
        return Err("Arquivo binário incompatível.".into());
    }
    Ok(text)
}

fn safe_name(s: &str) -> bool {
    let base = s
        .split('.')
        .next()
        .unwrap_or_default()
        .trim()
        .to_ascii_uppercase();
    !s.is_empty()
        && !s.ends_with(['.', ' '])
        && !s
            .chars()
            .any(|c| c.is_control() || r#"\/:*?"<>|"#.contains(c))
        && !matches!(
            base.as_str(),
            "CON" | "NUL" | "AUX" | "PRN" | "CONIN$" | "CONOUT$"
        )
        && !((base.starts_with("COM") || base.starts_with("LPT"))
            && base.chars().count() == 4
            && base.ends_with([
                '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '¹', '²', '³',
            ]))
}

// Validate each path component again on use, even for documents previously listed.
fn child(root: &Path, relative: &str, creating: bool) -> AppResult<PathBuf> {
    let mut path = root.to_owned();
    if path.symlink_metadata()?.file_attributes() & REPARSE != 0 {
        return Err("Pasta vinculada recusada.".into());
    }
    let mut parts = relative.split('/').peekable();
    while let Some(part) = parts.next() {
        if !safe_name(part) {
            return Err("Nome ou caminho inválido.".into());
        }
        path.push(part);
        if creating && parts.peek().is_none() {
            break;
        }
        if path.symlink_metadata()?.file_attributes() & REPARSE != 0 {
            return Err("Link simbólico recusado.".into());
        }
    }
    Ok(path)
}

// Directory names from root down to dir, or None if dir lies outside root.
fn inside(root: &Path, dir: &Path) -> Option<Vec<String>> {
    let fold = |p: std::path::Component| p.as_os_str().to_string_lossy().to_lowercase();
    let mut rest = dir.components();
    for part in root.components() {
        if fold(rest.next()?) != fold(part) {
            return None;
        }
    }
    rest.map(|p| p.as_os_str().to_str().map(String::from))
        .collect()
}

const CONFLICT: &str = "O arquivo foi removido ou alterado fora do Lume. Use Salvar como.";

// Keep this handle alive through ReplaceFileW or the pre-restore snapshot.
fn lock_original(path: &Path, original: &str) -> AppResult<File> {
    let mut file = File::open(path).map_err(|e| -> AppError {
        if e.kind() == std::io::ErrorKind::NotFound {
            CONFLICT.into()
        } else {
            Transient("O arquivo está em uso por outro programa.".into()).into()
        }
    })?;
    file.try_lock()
        .map_err(|_| Transient("O arquivo está em uso por outra janela.".into()))?;
    let mut previous = Vec::new();
    (&mut file)
        .take(MAX as u64 + 1)
        .read_to_end(&mut previous)?;
    if previous != original.as_bytes() {
        return Err(CONFLICT.into());
    }
    Ok(file)
}

pub struct Pending {
    pub temp: PathBuf,
    dest: PathBuf,
    exists: bool,
}
impl Pending {
    pub fn new(dest: &Path) -> AppResult<Self> {
        let tick = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)?
            .as_nanos();
        static SERIAL: AtomicU64 = AtomicU64::new(0);
        let serial = SERIAL.fetch_add(1, Ordering::Relaxed);
        let temp = dest.with_file_name(format!(".lume-{}-{tick}-{serial}.tmp", std::process::id()));
        let exists = dest.try_exists()?;
        if exists && dest.symlink_metadata()?.file_attributes() & REPARSE != 0 {
            return Err("Escolha o arquivo original.".into());
        }
        File::create_new(&temp)?;
        Ok(Self {
            temp,
            dest: dest.into(),
            exists,
        })
    }
    // Atomic same-directory publication. A concurrently created file always wins.
    fn publish_new(&self) -> AppResult<bool> {
        let result = unsafe {
            MoveFileW(
                &HSTRING::from(self.temp.as_os_str()),
                &HSTRING::from(self.dest.as_os_str()),
            )
        };
        match result {
            Ok(()) => Ok(true),
            Err(_) if self.dest.try_exists()? => Ok(false),
            Err(error) => Err(error.into()),
        }
    }
    pub(crate) fn write_new(path: &Path, bytes: &[u8]) -> AppResult<bool> {
        let pending = Self::new(path)?;
        if pending.exists {
            return Ok(false);
        }
        pending.stage(bytes)?;
        pending.publish_new()
    }
    pub fn commit(&self, protected: Option<(&str, &Path)>) -> AppResult<()> {
        if let Some((original, root)) = protected {
            if !self.exists {
                return Err(CONFLICT.into());
            }
            // Lock the stable history identity before opening the replaceable file.
            let history = History::writer(root, &self.dest)?;
            let _file = lock_original(&self.dest, original)?;
            history.snapshot(original, false)?;
            // ReplaceFileW, unlike rename, cannot recreate a file deleted during a save.
            unsafe {
                ReplaceFileW(
                    &HSTRING::from(self.dest.as_os_str()),
                    &HSTRING::from(self.temp.as_os_str()),
                    PCWSTR::null(),
                    REPLACE_FILE_FLAGS(0),
                    None,
                    None,
                )?;
            }
            return Ok(());
        }
        if self.exists {
            fs::rename(&self.temp, &self.dest)?;
        } else if !self.publish_new()? {
            return Err("Já existe um arquivo com este nome.".into());
        }
        Ok(())
    }
    fn stage(&self, bytes: &[u8]) -> AppResult<()> {
        let mut file = File::options().write(true).open(&self.temp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        Ok(())
    }
    pub fn write(&self, bytes: &[u8], protected: Option<(&str, &Path)>) -> AppResult<()> {
        self.stage(bytes)?;
        self.commit(protected)
    }
}
impl Drop for Pending {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.temp);
    }
}

pub struct Documents {
    pub current: Option<PathBuf>,
    original: String,
    pub root: Option<PathBuf>,
    files: BTreeSet<String>,
    history_root: PathBuf,
    #[cfg(test)]
    _scratch: Option<crate::history::Scratch>,
}
impl Documents {
    pub fn new(history_root: PathBuf) -> Self {
        Self {
            current: None,
            original: String::new(),
            root: None,
            files: BTreeSet::new(),
            history_root,
            #[cfg(test)]
            _scratch: None,
        }
    }
    fn current_path(&self) -> AppResult<&Path> {
        self.current
            .as_deref()
            .ok_or_else(|| "Salve a nota em um arquivo primeiro.".into())
    }
    pub fn history(&self) -> AppResult<Value> {
        match History::reader(&self.history_root, self.current_path()?)? {
            Some(history) => history.list(),
            None => Ok(json!([])),
        }
    }
    pub fn revision(&self, id: &str) -> AppResult<Value> {
        History::reader(&self.history_root, self.current_path()?)?
            .ok_or("Versão indisponível.")?
            .revision(id)
    }
    pub fn backup_before_restore(&self) -> AppResult<Value> {
        let path = self.current_path()?;
        let history = History::writer(&self.history_root, path)?;
        let _file = lock_original(path, &self.original)?;
        history.snapshot(&self.original, true)?;
        Ok(json!(true))
    }
    pub fn reset(&mut self) {
        self.current = None;
        self.original.clear()
    }
    pub fn open(&mut self, path: &Path) -> AppResult<Value> {
        let filename = std::path::absolute(path)?;
        let original = note(&filename)?;
        let out = json!({"name":filename.file_name().unwrap().to_string_lossy(),"path":filename,
            "text":original.strip_prefix('\u{feff}').unwrap_or(&original)});
        self.original = original;
        self.current = Some(filename);
        Ok(out)
    }
    pub fn save(&mut self, path: &Path, text: &str) -> AppResult<Value> {
        if !supported(path) || text.contains('\0') {
            return Err("Use Markdown ou texto UTF-8.".into());
        }
        let eol = match self
            .original
            .find(['\r', '\n'])
            .map(|i| &self.original[i..])
        {
            Some(s) if s.starts_with('\n') => "\n",
            Some(s) if !s.starts_with("\r\n") => "\r",
            _ => "\r\n",
        };
        let mut next = text
            .replace("\r\n", "\n")
            .replace('\r', "\n")
            .replace('\n', eol);
        if self.original.starts_with('\u{feff}') {
            next.insert(0, '\u{feff}')
        }
        if next.len() > MAX {
            return Err("O documento excede 16 MiB.".into());
        }
        let same = self.current.as_deref().is_some_and(|p| {
            p.to_string_lossy().to_lowercase() == path.to_string_lossy().to_lowercase()
        });
        let pending = Pending::new(path)?;
        // Save As may be replacing another file. Protect that file's own bytes.
        let other;
        let protected = if same {
            Some((self.original.as_str(), self.history_root.as_path()))
        } else if pending.exists {
            other = note(path)?;
            Some((other.as_str(), self.history_root.as_path()))
        } else {
            None
        };
        pending.write(next.as_bytes(), protected)?;
        self.original = next;
        self.current = Some(path.into());
        Ok(json!({"name":path.file_name().unwrap().to_string_lossy(),"path":path}))
    }
    pub fn autosave(&mut self, text: &str) -> AppResult<Value> {
        let path = self
            .current
            .clone()
            .ok_or("O documento ainda não possui arquivo. Use Salvar como.")?;
        if !path.is_file() {
            return Err("O arquivo foi removido. Use Salvar como para guardar uma cópia.".into());
        }
        self.save(&path, text)
    }
    pub fn list(&mut self, path: &Path) -> AppResult<Value> {
        if path.symlink_metadata()?.file_attributes() & REPARSE != 0 {
            return Err("Escolha a pasta original.".into());
        }
        let mut files = BTreeSet::new();
        let mut directories = vec![(path.to_owned(), 0)];
        let mut truncated = false;
        let mut count = 0;
        'scan: while let Some((dir, depth)) = directories.pop() {
            let entries = match fs::read_dir(&dir) {
                Ok(v) => v,
                Err(e) if depth == 0 => return Err(e.into()),
                Err(_) => {
                    truncated = true;
                    continue;
                }
            };
            for file in entries.flatten() {
                count += 1;
                if count > 50000 {
                    truncated = true;
                    break 'scan;
                }
                let Ok(meta) = file.metadata() else { continue };
                if meta.file_attributes() & (REPARSE | 2 | 4) != 0 {
                    continue;
                }
                let p = file.path();
                if meta.is_dir() {
                    if depth < 8 {
                        directories.push((p, depth + 1))
                    } else {
                        truncated = true
                    }
                } else if meta.is_file() && supported(&p) {
                    if files.len() >= 2000 {
                        truncated = true;
                        break 'scan;
                    }
                    if let Some(rel) = p.strip_prefix(path)?.to_str() {
                        files.insert(rel.replace('\\', "/"));
                    }
                }
            }
        }
        let list: Vec<_> = files
            .iter()
            .map(|r| json!({"name":r.rsplit('/').next(),"relative":r}))
            .collect();
        self.files = files;
        self.root = Some(path.into());
        Ok(
            json!({"name":path.file_name().unwrap_or(path.as_os_str()).to_string_lossy(),"root":path,"files":list,"truncated":truncated}),
        )
    }
    pub fn listed(&self, relative: &str) -> AppResult<PathBuf> {
        if !self.files.contains(relative) {
            return Err("Escolha uma nota da pasta aberta.".into());
        }
        child(
            self.root.as_deref().ok_or("Abra uma pasta.")?,
            relative,
            false,
        )
    }
    pub fn read(&self, relative: &str) -> AppResult<Value> {
        Ok(Value::String(
            note(&self.listed(relative)?)?
                .trim_start_matches('\u{feff}')
                .into(),
        ))
    }
    pub fn create(&mut self, relative: &str) -> AppResult<Value> {
        let root = self.root.as_deref().ok_or("Abra uma pasta.")?;
        // Validate everything first, so a refused name never leaves folders behind.
        let parts: Vec<_> = relative.split('/').collect();
        if !parts.iter().all(|part| safe_name(part)) {
            return Err("Nome ou caminho inválido.".into());
        }
        if extension(Path::new(relative)) != "md" {
            return Err("A nova nota precisa da extensão .md.".into());
        }
        if parts.len() > 9 {
            return Err("Use no máximo 8 níveis de pastas.".into());
        }
        for depth in 1..parts.len() {
            let folder = child(root, &parts[..depth].join("/"), true)?;
            match fs::create_dir(&folder) {
                Err(e) if e.kind() != std::io::ErrorKind::AlreadyExists => return Err(e.into()),
                _ => {}
            }
        }
        let path = child(root, relative, true)?;
        let title = path
            .file_stem()
            .and_then(|s| s.to_str())
            .ok_or("O título está vazio.")?;
        let mut file = File::create_new(&path).map_err(|e| {
            if e.kind() == std::io::ErrorKind::AlreadyExists {
                "Esta nota já existe.".into()
            } else {
                e.to_string()
            }
        })?;
        file.write_all(format!("# {title}\n\n").as_bytes())?;
        drop(file);
        self.files.insert(relative.into());
        self.open(&path)
    }
    pub fn image(&self, relative: Option<&str>, src: &str) -> AppResult<Value> {
        let note = match relative {
            Some(r) => self.listed(r)?,
            None => self.current.clone().ok_or("Sem documento")?,
        };
        if src.len() > 2048 {
            return Ok(Value::Null);
        }
        let decoded = percent_encoding::percent_decode_str(src)
            .decode_utf8()?
            .replace('\\', "/");
        // A note may use images from anywhere in the open folder, but not above it.
        let folder = note.parent().ok_or("Sem pasta")?;
        let (limit, mut parts) = self
            .root
            .as_deref()
            .and_then(|root| Some((root, inside(root, folder)?)))
            .unwrap_or((folder, Vec::new()));
        for part in decoded.split('/') {
            match part {
                "." => {}
                ".." => {
                    parts.pop().ok_or("Imagem fora da pasta aberta.")?;
                }
                _ => parts.push(part.into()),
            }
        }
        let path = child(limit, &parts.join("/"), false)?;
        let mime = match extension(&path).as_str() {
            "png" => "png",
            "jpeg" | "jpg" => "jpeg",
            "gif" => "gif",
            "webp" => "webp",
            _ => return Ok(Value::Null),
        };
        let bytes = read(&path, MAX / 2)?;
        Ok(Value::String(format!(
            "data:image/{mime};base64,{}",
            STANDARD.encode(bytes)
        )))
    }
}

#[cfg(test)]
impl Default for Documents {
    fn default() -> Self {
        let scratch = crate::history::Scratch::new();
        let mut docs = Self::new(scratch.0.join("History"));
        docs._scratch = Some(scratch);
        docs
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn path_validation() {
        for invalid in [
            "..",
            ".",
            "D:",
            "a/b",
            "a\\b",
            "COM1.png",
            "AUX.txt",
            "x.md:stream",
            "final.",
        ] {
            assert!(!safe_name(invalid), "{invalid}");
        }
        assert!(safe_name("Relatório final.md"));
    }

    #[test]
    fn round_trip_and_conflict() -> AppResult<()> {
        let path = std::env::temp_dir().join(format!("lume-note-{}.md", std::process::id()));
        let mut doc = Documents::default();
        let mut file = File::create_new(&path)?;
        file.write_all("\u{feff}pão\r\n".as_bytes())?;
        drop(file);
        assert_eq!(doc.open(&path)?["text"], "pão\r\n");
        doc.save(&path, "pão\nágua")?;
        assert_eq!(fs::read_to_string(&path)?, "\u{feff}pão\r\nágua");
        fs::write(&path, "alterado")?;
        assert!(doc.save(&path, "outro").is_err());
        assert_eq!(fs::read_to_string(&path)?, "alterado");
        fs::remove_file(&path)?;
        Ok(())
    }

    #[test]
    fn busy_file_can_be_retried_but_conflict_cannot() -> AppResult<()> {
        use crate::is_transient;
        use std::os::windows::fs::OpenOptionsExt;
        let tmp = crate::history::Scratch::new();
        let path = tmp.0.join("nota.md");
        fs::write(&path, "antes")?;
        let mut doc = Documents::default();
        doc.open(&path)?;
        // FILE_SHARE_NONE blocks reading. FILE_SHARE_READ only blocks the replacement.
        for share in [0, 1] {
            let busy = File::options().read(true).share_mode(share).open(&path)?;
            let error = doc.autosave("depois").unwrap_err();
            assert!(is_transient(&error), "{share}: {error}");
            drop(busy);
            assert_eq!(fs::read_to_string(&path)?, "antes");
        }
        doc.autosave("depois")?;
        assert_eq!(fs::read_to_string(&path)?, "depois");
        fs::write(&path, "alterado fora")?;
        assert!(!is_transient(&doc.autosave("outro").unwrap_err()));
        fs::remove_file(&path)?;
        assert!(!is_transient(&doc.autosave("outro").unwrap_err()));
        Ok(())
    }

    #[test]
    fn folder_permissions() -> AppResult<()> {
        let dir = std::env::temp_dir().join(format!("lume-folder-{}", std::process::id()));
        fs::create_dir(&dir)?;
        let mut docs = Documents::default();
        assert!(docs.create("nota.md").is_err());
        docs.list(&dir)?;
        for invalid in [
            "../fora.md",
            "/fora.md",
            "C:/fora.md",
            "nota.txt",
            "CON.md",
            "..\\fora.md",
        ] {
            assert!(docs.create(invalid).is_err());
        }
        docs.create("café.md")?;
        assert!(docs.create("café.md").is_err());
        docs.create("outra.md")?;
        assert_eq!(docs.read("café.md")?, "# café\n\n");
        assert_eq!(docs.current, Some(dir.join("outra.md")));
        assert!(docs.listed("../fora.md").is_err());
        fs::write(dir.join("mapa.png"), [0x89, 0x50, 0x4E, 0x47])?;
        assert_eq!(
            docs.image(None, "./mapa.png")?,
            "data:image/png;base64,iVBORw=="
        );
        assert!(docs.image(None, "%2e%2e%2fmapa.png").is_err());
        for name in ["café.md", "outra.md", "mapa.png"] {
            fs::remove_file(dir.join(name))?
        }
        fs::remove_dir(dir)?;
        Ok(())
    }

    #[test]
    fn images_may_climb_only_within_the_open_folder() -> AppResult<()> {
        let scratch = crate::history::Scratch::new();
        let root = scratch.0.join("Caderno");
        fs::create_dir_all(root.join("a/b"))?;
        for file in [scratch.0.join("fora.png"), root.join("foto.png")] {
            fs::write(file, [0x89, 0x50, 0x4E, 0x47])?;
        }
        let note = root.join("a/b/nota.md");
        fs::write(&note, "nota")?;
        let mut docs = Documents::default();
        docs.open(&note)?;
        assert!(docs.image(None, "../../foto.png").is_err());
        docs.list(&root)?;
        for src in ["../../foto.png", "%2e%2e/..\\foto.png", "./.././../a/../foto.png"] {
            assert_eq!(docs.image(None, src)?, "data:image/png;base64,iVBORw==");
        }
        assert_eq!(
            docs.image(Some("a/b/nota.md"), "../../foto.png")?,
            "data:image/png;base64,iVBORw=="
        );
        for src in ["../../../fora.png", "../../../Caderno/foto.png", "/foto.png", "C:/foto.png"] {
            assert!(docs.image(None, src).is_err());
        }
        Ok(())
    }

    #[test]
    fn new_notes_create_missing_folders_after_validation() -> AppResult<()> {
        let scratch = crate::history::Scratch::new();
        let root = scratch.0.join("Caderno");
        fs::create_dir_all(&root)?;
        let mut docs = Documents::default();
        docs.list(&root)?;
        for invalid in ["nova/CON.md", "nova/../x.md", "nova/x.txt", "nova/a//x.md", "1/2/3/4/5/6/7/8/9/x.md"] {
            assert!(docs.create(invalid).is_err());
        }
        assert_eq!(fs::read_dir(&root)?.count(), 0);
        docs.create("um/dois/nota.md")?;
        docs.create("um/outra.md")?;
        docs.create("1/2/3/4/5/6/7/8/x.md")?;
        assert_eq!(docs.read("um/dois/nota.md")?, "# nota\n\n");
        docs.list(&root)?;
        assert!(docs.listed("1/2/3/4/5/6/7/8/x.md").is_ok());
        Ok(())
    }
}
