//! Private local queue flags, compatible with the existing SHA-256 mark filenames.
use crate::providers::directory;
use anyhow::{Result, bail, ensure};
use diffround_core::Snapshot;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
#[cfg(unix)]
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt};
use std::{
    fs::{self, OpenOptions},
    io::{ErrorKind, Read, Write},
    path::{Path, PathBuf},
};

mod rewards;
pub use rewards::{show, trophies};
#[cfg(feature = "dashboard")]
pub use rewards::{simulate, status};

/// Read one extra byte so callers can distinguish an oversized file from
/// a valid record with exactly the maximum length.
fn private_read(path: &Path, limit: u64) -> Result<Option<Vec<u8>>> {
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    let file = match options.open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.into()),
    };
    let info = file.metadata()?;
    ensure!(info.is_file(), "Arquivo local inválido.");
    #[cfg(unix)]
    ensure!(
        info.permissions().mode() & 0o077 == 0,
        "Arquivo local com permissões inseguras."
    );
    let mut data = Vec::new();
    file.take(limit + 1).read_to_end(&mut data)?;
    Ok(Some(data))
}

fn private_write(path: &Path, data: &[u8]) -> Result<()> {
    let folder = path.parent().unwrap();
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    builder.mode(0o700);
    builder.recursive(true).create(folder)?;
    ensure!(folder.symlink_metadata()?.is_dir(), "Pasta local inválida.");
    let mut temporary = tempfile::NamedTempFile::new_in(folder)?;
    temporary.write_all(data)?;
    temporary.as_file().sync_all()?;
    temporary.persist(path)?;
    Ok(())
}

/// Hash the JSON pair exactly as the original client did so old marks remain
/// readable and different viewers never share a mark.
fn mark_path(folder: &Path, viewer: &str, key: &str) -> PathBuf {
    let identity = serde_json::to_vec(&[viewer, key]).unwrap();
    let hash = Sha256::digest(identity);
    folder.join(format!("{hash:x}"))
}

pub fn read(snapshot: &Snapshot) -> Result<Value> {
    read_at(&directory()?.join("queue"), snapshot)
}

fn read_at(folder: &Path, snapshot: &Snapshot) -> Result<Value> {
    let mut marks = json!({});
    for change in &snapshot.prs {
        let id = change
            .extra
            .get("identity")
            .and_then(|id| id["id"].as_str())
            .ok_or_else(|| anyhow::anyhow!("Identidade inválida."))?;
        let key = format!("{}/{}#{}", change.instance, change.repo, id);
        let viewer = change.viewer.as_deref().unwrap_or(&snapshot.viewer);
        let path = mark_path(folder, viewer, &key);
        for kind in ["taken", "hidden"] {
            if let Some(bytes) = private_read(&path.with_extension(kind), 1)? {
                ensure!(bytes == b"1", "Marca local inválida.");
                marks[&key][kind] = json!(true);
            }
        }
    }
    Ok(marks)
}

pub fn set(row: &Value, action: &str) -> Result<()> {
    set_at(&directory()?.join("queue"), row, action)
}

fn set_at(folder: &Path, row: &Value, action: &str) -> Result<()> {
    let (kind, enabled) = match action {
        "take" => ("taken", true),
        "return" => ("taken", false),
        "hide" => ("hidden", true),
        "restore" => ("hidden", false),
        _ => bail!("Marca local inválida."),
    };
    let viewer = row["viewer"].as_str().unwrap_or_default();
    let key = row["key"].as_str().unwrap_or_default();
    ensure!(
        !viewer.is_empty() && !key.is_empty(),
        "Marca local inválida."
    );
    let path = mark_path(folder, viewer, key).with_extension(kind);
    if enabled {
        return private_write(&path, b"1");
    }

    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn flags_are_private_per_viewer_and_compatible_with_node() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path().join("queue");
        let mut data = diffround_core::snapshot::normalize(
            &serde_json::from_str(include_str!("../demo.json")).unwrap(),
        )
        .unwrap();
        let key = "github@github.example.invalid/atlas/api#84";
        let row = json!({"viewer": "dev-demo", "key": key});
        for action in ["take", "hide"] {
            set_at(&dir, &row, action).unwrap();
        }
        let file =
            dir.join("c353a07488b112e5ad81a18a165888012ee7ac066134c4512357ae24e82fdfbb.taken");
        assert_eq!(fs::read(&file).unwrap(), b"1");
        assert_eq!(
            read_at(&dir, &data).unwrap()[key],
            json!({"taken": true, "hidden": true})
        );
        set_at(&dir, &row, "restore").unwrap();
        assert_eq!(read_at(&dir, &data).unwrap()[key], json!({"taken": true}));
        data.prs[0].viewer = Some("another".into());
        assert_eq!(read_at(&dir, &data).unwrap(), json!({}));
        data.prs[0].viewer = Some("dev-demo".into());
        fs::write(file, b"11").unwrap();
        assert!(read_at(&dir, &data).is_err());
        set_at(&dir, &row, "return").unwrap();
        assert_eq!(read_at(&dir, &data).unwrap(), json!({}));
    }
    #[cfg(unix)]
    #[test]
    fn reject_public_and_symlink_files() {
        let temp = tempfile::tempdir().unwrap();
        let p = temp.path().join("data");
        private_write(&p, b"1").unwrap();
        fs::set_permissions(&p, fs::Permissions::from_mode(0o644)).unwrap();
        assert!(private_read(&p, 1).is_err());
        let link = temp.path().join("link");
        std::os::unix::fs::symlink(&p, &link).unwrap();
        assert!(private_read(&link, 1).is_err());
    }
}
