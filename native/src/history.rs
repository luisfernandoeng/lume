use crate::{
    context,
    documents::{read, Pending, MAX, REPARSE},
    AppError, AppResult, Transient,
};
use serde_json::{json, Value};
use std::{
    fs::{self, File},
    io::Read,
    os::windows::fs::{MetadataExt, OpenOptionsExt},
    path::{Path, PathBuf},
};
use windows::Win32::Foundation::SYSTEMTIME;

#[link(name = "kernel32")]
extern "system" {
    fn GetLocalTime(time: *mut SYSTEMTIME);
}

fn local_time() -> SYSTEMTIME {
    let mut time = SYSTEMTIME::default();
    // One local calendar reading, including the user's current DST offset.
    unsafe { GetLocalTime(&mut time) };
    time
}

// FNV-1a names a short directory. The full canonical path is always checked
// against its immutable identity file, even if two paths hash to the same key.
fn key(identity: &[u8]) -> String {
    let mut hash = 0xcbf29ce484222325u64;
    for byte in identity {
        hash = (hash ^ u64::from(*byte)).wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}")
}

fn directory(path: &Path, create: bool) -> AppResult<bool> {
    if create {
        fs::create_dir_all(path)?;
    }
    match path.symlink_metadata() {
        Ok(m) if m.is_dir() && m.file_attributes() & REPARSE == 0 => Ok(true),
        Ok(_) => Err("Pasta de histórico inválida ou vinculada.".into()),
        Err(e) if !create && e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e.into()),
    }
}

// Daily: YYYY-MM-DD. Before restoration: YYYY-MM-DD-HHMMSS-NNNN.
// Accept exactly the generated ASCII names, never a path from the WebView.
fn valid(stem: &str) -> bool {
    matches!(stem.len(), 10 | 22)
        && stem.bytes().enumerate().all(|(i, c)| match i {
            4 | 7 | 10 | 17 => c == b'-',
            _ => c.is_ascii_digit(),
        })
}

fn check_revision(path: &Path) -> AppResult<fs::Metadata> {
    let meta = path.symlink_metadata()?;
    if !meta.is_file() || meta.file_attributes() & REPARSE != 0 || meta.len() > MAX as u64 {
        return Err("Cópia de histórico inválida.".into());
    }
    Ok(meta)
}

pub struct History {
    folder: PathBuf,
    key: String,
    // A writer denies other writers, even while the note's file is replaced.
    // Readers can still browse fully published snapshots.
    _guard: File,
}

impl History {
    pub fn reader(root: &Path, note: &Path) -> AppResult<Option<Self>> {
        Self::open(root, note, false)
    }

    pub fn writer(root: &Path, note: &Path) -> AppResult<Self> {
        Self::open(root, note, true)
            .map_err(|e| context("Não foi possível proteger a versão anterior.", e))?
            .ok_or_else(|| "Histórico indisponível.".into())
    }

    fn open(root: &Path, note: &Path, write: bool) -> AppResult<Option<Self>> {
        let meta = note.symlink_metadata()?;
        if !meta.is_file() || meta.file_attributes() & REPARSE != 0 {
            return Err("Escolha o arquivo original.".into());
        }
        let canonical = fs::canonicalize(note)?;
        let identity = canonical
            .to_str()
            .ok_or("Caminho de nota inválido.")?
            .as_bytes();
        let key = key(identity);
        let folder = root.join(&key);
        if !directory(root, write)? || !directory(&folder, write)? {
            return Ok(None);
        }
        let source = folder.join("source");
        if !source.try_exists()? {
            if !write {
                return Ok(None);
            }
            Pending::write_new(&source, identity)?;
        }
        let mut options = File::options();
        options.read(true).custom_flags(0x00200000); // FILE_FLAG_OPEN_REPARSE_POINT
        if write {
            options.write(true).share_mode(1); // FILE_SHARE_READ
        }
        let guard = options.open(source).map_err(|e| -> AppError {
            if matches!(e.raw_os_error(), Some(32 | 33)) {
                Transient("O arquivo está em uso por outra janela.".into()).into()
            } else {
                e.into()
            }
        })?;
        let meta = guard.metadata()?;
        if !meta.is_file() || meta.file_attributes() & REPARSE != 0 {
            return Err("Identificação de histórico inválida.".into());
        }
        let mut stored = Vec::new();
        (&guard)
            .take(identity.len() as u64 + 1)
            .read_to_end(&mut stored)?;
        if stored != identity {
            return Err("O histórico pertence a outra nota.".into());
        }
        Ok(Some(Self {
            folder,
            key,
            _guard: guard,
        }))
    }

    pub fn snapshot(&self, original: &str, restore: bool) -> AppResult<()> {
        self.record(original, restore, local_time())
            .map_err(|e| context("Não foi possível guardar a versão anterior.", e))
    }

    fn record(&self, original: &str, restore: bool, time: SYSTEMTIME) -> AppResult<()> {
        let date = format!("{:04}-{:02}-{:02}", time.wYear, time.wMonth, time.wDay);
        if !restore {
            let path = self.folder.join(format!("{date}.rev"));
            if !path.try_exists()? {
                Pending::write_new(&path, original.as_bytes())?;
            }
            check_revision(&path)?;
            return Ok(());
        }
        let stamp = format!(
            "{date}-{:02}{:02}{:02}",
            time.wHour, time.wMinute, time.wSecond
        );
        for n in 0..10_000 {
            let path = self.folder.join(format!("{stamp}-{n:04}.rev"));
            if !path.try_exists()? && Pending::write_new(&path, original.as_bytes())? {
                return Ok(());
            }
        }
        Err("Não foi possível reservar um nome para a cópia de segurança.".into())
    }

    pub fn list(&self) -> AppResult<Value> {
        let mut entries = Vec::new();
        for item in self.folder.read_dir()? {
            let path = item?.path();
            let Some(stem) = path
                .file_name()
                .and_then(|s| s.to_str())
                .and_then(|s| s.strip_suffix(".rev"))
                .filter(|s| valid(s))
            else {
                continue;
            };
            let meta = check_revision(&path)?;
            entries.push((
                stem[..10].to_owned(),
                meta.modified()?,
                stem.to_owned(),
                meta.len(),
            ));
        }
        entries.sort_unstable_by(|a, b| b.cmp(a));
        Ok(Value::Array(entries.into_iter().map(|(date, _, stem, size)| {
            let time = (stem.len() > 10).then(|| format!("{}:{}:{}", &stem[11..13], &stem[13..15], &stem[15..17]));
            json!({"id":format!("{}-{stem}", self.key), "date":date, "size":size, "restore":time.is_some(), "time":time})
        }).collect()))
    }

    pub fn revision(&self, id: &str) -> AppResult<Value> {
        let stem = id
            .strip_prefix(&self.key)
            .and_then(|s| s.strip_prefix('-'))
            .filter(|s| valid(s))
            .ok_or("Identificador de versão inválido.")?;
        let path = self.folder.join(format!("{stem}.rev"));
        let text = String::from_utf8(read(&path, MAX)?)?;
        if text.contains('\0') {
            return Err("Versão incompatível.".into());
        }
        Ok(json!({"date": &stem[..10], "text": text.strip_prefix('\u{feff}').unwrap_or(&text)}))
    }
}

#[cfg(test)]
pub struct Scratch(pub PathBuf);

#[cfg(test)]
impl Scratch {
    pub fn new() -> Self {
        use std::sync::atomic::{AtomicU64, Ordering};
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let path = std::env::temp_dir().join(format!(
            "lume-history-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&path).unwrap();
        Self(path)
    }
}

#[cfg(test)]
impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::documents::Documents;

    #[test]
    fn daily_boundary_and_distinct_restores() -> AppResult<()> {
        let tmp = Scratch::new();
        let note = tmp.0.join("Ação.md");
        fs::write(&note, "agora")?;
        let store = History::writer(&tmp.0.join("History"), &note)?;
        let end = SYSTEMTIME {
            wYear: 2026,
            wMonth: 12,
            wDay: 31,
            wHour: 23,
            wMinute: 59,
            wSecond: 59,
            ..Default::default()
        };
        let start = SYSTEMTIME {
            wYear: 2027,
            wMonth: 1,
            wDay: 1,
            ..Default::default()
        };
        let source = "\u{feff}pão\r\n";
        store.record(source, false, end)?;
        store.record("segunda edição", false, end)?;
        store.record("extra", true, end)?;
        store.record("outra extra", true, end)?;
        store.record("dia seguinte", false, start)?;
        let entries = store.list()?;
        let entries = entries.as_array().unwrap();
        assert_eq!(entries.len(), 4);
        assert_eq!(entries[0]["date"], "2027-01-01");
        let mut previous = Vec::new();
        for entry in &entries[1..] {
            assert_eq!(entry["date"], "2026-12-31");
            let revision = store.revision(entry["id"].as_str().unwrap())?;
            if entry["restore"] == true {
                assert_eq!(entry["time"], "23:59:59");
                previous.push(revision["text"].as_str().unwrap().to_owned());
            } else {
                assert_eq!(entry["size"], source.len());
                assert_eq!(revision["text"], "pão\r\n");
            }
        }
        previous.sort();
        assert_eq!(previous, ["extra", "outra extra"]);
        Ok(())
    }

    #[test]
    fn autosave_restore_and_conflict() -> AppResult<()> {
        let tmp = Scratch::new();
        let root = tmp.0.join("History");
        let path = tmp.0.join("nota.md");
        let mut first = Documents::new(root.clone());
        let mut second = Documents::new(root.clone());
        assert!(first.backup_before_restore().is_err());
        first.save(&path, "antes")?;
        second.open(&path)?;
        assert_eq!(first.history()?, json!([]));
        let guard = History::writer(&root, &path)?;
        let busy = second.autosave("concorrente").unwrap_err();
        assert!(crate::is_transient(&busy), "{busy}");
        assert_eq!(fs::read_to_string(&path)?, "antes");
        drop(guard);
        first.autosave("durante")?;
        first.save(&path, "depois")?;
        assert!(second.autosave("conflito").is_err());
        assert!(second.backup_before_restore().is_err());
        let list = first.history()?;
        assert_eq!(list.as_array().unwrap().len(), 1);
        let id = list[0]["id"].as_str().unwrap();
        let before = first.revision(id)?;
        assert_eq!(before["text"], "antes");
        first.backup_before_restore()?;
        first.autosave(before["text"].as_str().unwrap())?;
        assert_eq!(fs::read_to_string(&path)?, "antes");
        let list = first.history()?;
        assert_eq!(list.as_array().unwrap().len(), 2);
        let extra = list
            .as_array()
            .unwrap()
            .iter()
            .find(|v| v["restore"] == true)
            .unwrap();
        assert_eq!(
            first.revision(extra["id"].as_str().unwrap())?["text"],
            "depois"
        );
        assert!(first.revision(&format!("{id}/../source")).is_err());
        assert!(first
            .revision(&format!("{}-../../x.md", &id[..16]))
            .is_err());
        let other = tmp.0.join("outra.md");
        fs::write(&other, "destino")?;
        first.save(&other, "Salvo como")?;
        assert!(first.revision(id).is_err());
        let list = first.history()?;
        assert_eq!(
            first.revision(list[0]["id"].as_str().unwrap())?["text"],
            "destino"
        );
        Ok(())
    }

    #[test]
    fn failed_backup_preserves_original() -> AppResult<()> {
        let tmp = Scratch::new();
        let path = tmp.0.join("nota.md");
        let root = tmp.0.join("History");
        fs::write(&path, "antes")?;
        fs::write(&root, "indisponível")?;
        let mut docs = Documents::new(root);
        docs.open(&path)?;
        assert!(docs.autosave("depois").is_err());
        assert!(docs.backup_before_restore().is_err());
        assert_eq!(fs::read_to_string(path)?, "antes");
        Ok(())
    }
}
