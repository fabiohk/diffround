//! Read, validate and atomically replace private connection and credential files.
use super::{IDS, repos, text};
use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use std::{
    env, fs,
    io::{Read, Write},
    path::PathBuf,
};

const MAX_PROFILE_BYTES: u64 = 16 * 1024;

pub(super) fn setting(key: &str) -> Option<String> {
    env::var(format!("DIFFROUND_{key}"))
        .or_else(|_| env::var(format!("REVIEWBATON_{key}")))
        .ok()
}

pub fn directory() -> Result<PathBuf> {
    if let Some(p) = setting("CONFIG_DIR") {
        let path = PathBuf::from(p);
        ensure!(path.is_absolute(), "CONFIG_DIR deve ser absoluto.");
        return Ok(path);
    }
    let (config_var, home_var, fallback) = if cfg!(windows) {
        ("APPDATA", "USERPROFILE", "AppData/Roaming")
    } else {
        ("XDG_CONFIG_HOME", "HOME", ".config")
    };
    let root = env::var_os(config_var)
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
        .or_else(|| env::var_os(home_var).map(|home| PathBuf::from(home).join(fallback)))
        .context("Perfil não encontrado.")?;

    // Keep using an existing profile from before the application was renamed.
    let current = root.join("diffround");
    let old = root.join("review-baton");
    Ok(if !current.exists() && old.exists() {
        old
    } else {
        current
    })
}
pub(super) fn load(name: &str) -> Result<Value> {
    load_at(&directory()?, name)
}

fn load_at(root: &std::path::Path, name: &str) -> Result<Value> {
    let path = root.join(name);
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    let file = match options.open(path) {
        Ok(file) => file,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            return Ok(json!({
                "version": 1
            }));
        }
        Err(e) => return Err(e.into()),
    };
    let metadata = file.metadata()?;
    ensure!(
        metadata.is_file() && metadata.len() <= MAX_PROFILE_BYTES,
        "Perfil inválido."
    );
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        ensure!(
            metadata.permissions().mode() & 0o077 == 0,
            "Perfil não privado."
        )
    }
    let mut bytes = vec![];
    file.take(MAX_PROFILE_BYTES + 1).read_to_end(&mut bytes)?;
    ensure!(bytes.len() as u64 <= MAX_PROFILE_BYTES);
    let data: Value =
        serde_json::from_slice(&bytes).map_err(|_| anyhow::anyhow!("Perfil inválido."))?;
    validate(name, &data)?;
    Ok(data)
}

fn validate(name: &str, data: &Value) -> Result<()> {
    let fields = data.as_object().context("Perfil inválido.")?;
    ensure!(
        data["version"] == 1
            && fields
                .keys()
                .all(|k| k == "version" || IDS.contains(&k.as_str())),
        "Perfil inválido."
    );
    for id in IDS {
        let Some(entry) = data.get(id) else { continue };
        if name == "connections.json" {
            let projects = entry
                .as_array()
                .context("Perfil inválido.")?
                .iter()
                .map(|s| text(s).to_owned())
                .collect::<Vec<_>>();
            repos(id, &projects)?;
        } else {
            validate_saved_credential(id, entry)?;
        }
    }
    Ok(())
}

fn validate_saved_credential(id: &str, entry: &Value) -> Result<()> {
    let fields = entry.as_object().context("Credencial inválida.")?;
    ensure!(
        fields
            .keys()
            .all(|k| matches!(k.as_str(), "login" | "token" | "email" | "savedAt")),
        "Credencial inválida."
    );
    validate_credential(id, text(&entry["token"]), text(&entry["email"]))?;
    ensure!(
        entry.get("email").is_none_or(Value::is_string)
            && entry.get("login").is_none_or(|v| {
                let s = text(v);
                !s.is_empty()
                    && s.len() <= 100
                    && !s.contains(['<', '>'])
                    && !s.chars().any(char::is_control)
            })
            && entry
                .get("savedAt")
                .is_none_or(|v| chrono::DateTime::parse_from_rfc3339(text(v)).is_ok()),
        "Credencial inválida."
    );
    Ok(())
}

pub(super) fn validate_credential(id: &str, token: &str, email: &str) -> Result<()> {
    ensure!(
        (8..=4096).contains(&token.len())
            && !token.chars().any(|c| c.is_control() || c.is_whitespace()),
        "Token inválido."
    );
    ensure!(
        email.is_empty()
            || (id == "bitbucket"
                && email.len() <= 320
                && email
                    .split_once('@')
                    .is_some_and(|(user, domain)| !user.is_empty()
                        && !domain.contains('@')
                        && domain.split('.').count() > 1
                        && domain.split('.').all(|d| !d.is_empty()))
                && !email.contains(':')
                && !email.chars().any(|c| c.is_control() || c.is_whitespace())),
        "E-mail inválido."
    );
    Ok(())
}
pub(super) fn save(name: &str, data: &Value) -> Result<()> {
    save_at(&directory()?, name, data)
}

fn save_at(root: &std::path::Path, name: &str, data: &Value) -> Result<()> {
    validate(name, data)?;
    let mut directory_builder = fs::DirBuilder::new();
    directory_builder.recursive(true);
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
        options.mode(0o600);
        directory_builder.mode(0o700);
    }
    directory_builder.create(root)?;
    let bytes = serde_json::to_vec_pretty(data)?;
    ensure!(bytes.len() as u64 <= MAX_PROFILE_BYTES);
    let temp = root.join(format!(".{name}-{}.tmp", std::process::id()));
    let mut file = options.open(&temp)?;
    let result = (|| {
        file.write_all(&bytes)?;
        file.sync_all()?;
        drop(file);
        fs::rename(&temp, root.join(name))
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    Ok(result?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::providers::project;
    #[test]
    fn provider_project_limits_and_canonicalization() {
        for id in IDS {
            let pair = ["Owner/Repo".into(), "owner/repo".into()];
            assert_eq!(repos(id, &pair).unwrap(), ["owner/repo"]);
            assert!(repos(id, &vec!["a/b".to_owned(); 6]).is_err());
            for s in [
                "a/..",
                "/group/repo",
                "a/b?key=value",
                "a//b",
                "https://example.invalid",
                "a/b%2Fc",
            ] {
                assert!(project(id, s).is_err(), "{id} {s}")
            }
        }
        assert!(project("gitlab", "org/team/repo").is_ok());
        assert!(project("github", "org/team/repo").is_err());
        assert!(project("github", "invalid.owner/project").is_err());
        assert!(project("bitbucket", "-bad/project").is_err());
    }

    #[test]
    fn private_profiles_roundtrip_and_isolate_repository_choices() {
        let dir = tempfile::tempdir().unwrap();
        let conn = json!({"version": 1, "github": ["org/repo"], "gitlab": ["org/team/repo"]});
        let credentials = json!({
            "version": 1,
            "github": {
                "token": "fixture_token",
                "login": "reviewer",
                "savedAt": "2026-01-01T00:00:00Z"
            }
        });
        save_at(dir.path(), "connections.json", &conn).unwrap();
        save_at(dir.path(), "credentials.json", &credentials).unwrap();
        assert_eq!(
            load_at(dir.path(), "credentials.json").unwrap(),
            credentials
        );
        save_at(dir.path(), "credentials.json", &json!({"version": 1})).unwrap();
        assert!(
            load_at(dir.path(), "credentials.json")
                .unwrap()
                .get("github")
                .is_none()
        );
        assert_eq!(load_at(dir.path(), "connections.json").unwrap(), conn);
    }

    #[test]
    fn reject_partial_or_unexpected_profiles() {
        let dir = tempfile::tempdir().unwrap();
        for entry in [
            json!({"token": "short"}),
            json!({"token": "with\nnewline"}),
            json!({"token": "fixture_token", "extra": 1}),
            json!({"token": "fixture_token", "login": "<html>"}),
            json!({"token": "fixture_token", "savedAt": "yesterday"}),
        ] {
            assert!(
                save_at(
                    dir.path(),
                    "credentials.json",
                    &json!({"version": 1, "github": entry})
                )
                .is_err()
            );
        }
        assert!(validate_credential("bitbucket", "fixture_token", "no-domain@localhost").is_err());
        assert!(validate_credential("bitbucket", "fixture_token", "alice@example.invalid").is_ok());
        assert!(validate_credential("github", "fixture_token", "alice@example.invalid").is_err());
        for v in [
            json!({"version": 1, "svn": ["org/repo"]}),
            json!({"version": 2}),
            json!({"version": 1, "github": ["../outside"]}),
            json!({"version": 1, "github": {"token": "fixture_token"}}),
        ] {
            assert!(save_at(dir.path(), "connections.json", &v).is_err())
        }
    }

    #[cfg(unix)]
    #[test]
    fn refuse_exposed_profiles_and_symlinks() {
        use std::os::unix::fs::{PermissionsExt, symlink};
        let dir = tempfile::tempdir().unwrap();
        save_at(dir.path(), "credentials.json", &json!({"version": 1})).unwrap();
        let path = dir.path().join("credentials.json");
        assert_eq!(path.metadata().unwrap().permissions().mode() & 0o777, 0o600);
        symlink(&path, dir.path().join("connections.json")).unwrap();
        assert!(load_at(dir.path(), "connections.json").is_err());
        fs::set_permissions(path, fs::Permissions::from_mode(0o644)).unwrap();
        assert!(load_at(dir.path(), "credentials.json").is_err());
    }
}
