//! Only an explicit user click may open a terminal. The shell script is fixed
//! for each agent. Neither the directory nor the prompt is part of its source.
#[cfg(unix)]
use anyhow::{Result, ensure};
#[cfg(unix)]
use std::{
    fs,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

#[cfg(unix)]
fn prepare(target: &str, folder: &str, prompt: &str) -> Result<(tempfile::TempDir, PathBuf)> {
    let line = match target {
        "codex" => r#"exec codex -s read-only -a on-request -- "$prompt""#,
        "opencode" => r#"exec opencode --agent plan --prompt "$prompt""#,
        _ => anyhow::bail!("Agente sem suporte a terminal."),
    };
    ensure!(prompt.len() <= 20000 && !prompt.contains('\0'));
    ensure!(Path::new(folder).is_absolute() && Path::new(folder).is_dir());
    let dir = tempfile::Builder::new()
        .prefix("diffround-")
        .permissions(fs::Permissions::from_mode(0o700))
        .tempdir()?;
    let script = dir.path().join("run.command");
    ensure!(script.to_str().is_some_and(|path| {
        path.starts_with('/')
            && path
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"/._-".contains(&c))
    }));
    fs::write(dir.path().join("folder"), folder)?;
    fs::write(dir.path().join("prompt"), prompt)?;
    let body = r#"#!/bin/sh
set -e
here=$(dirname "$0")
folder=$(cat "$here/folder")
prompt=$(cat "$here/prompt")
rm -f "$here/folder" "$here/prompt" "$0"
rmdir "$here"
cd "$folder"
"#;
    fs::write(&script, format!("{body}{line}\n"))?;
    fs::set_permissions(&script, fs::Permissions::from_mode(0o700))?;
    Ok((dir, script))
}
#[cfg(unix)]
pub fn open(target: &str, folder: &str, prompt: &str) -> Result<()> {
    let (dir, script) = prepare(target, folder, prompt)?;
    let mut apps: &[(&str, &[&str])] = &[
        ("x-terminal-emulator", &["-e"]),
        ("gnome-terminal", &["--"]),
        ("konsole", &["-e"]),
        ("xfce4-terminal", &["-x"]),
        ("kgx", &["-e"]),
        ("kitty", &[]),
        ("wezterm", &["start", "--"]),
        ("alacritty", &["-e"]),
        ("xterm", &["-e"]),
    ];
    if cfg!(target_os = "macos") {
        apps = &[("/usr/bin/open", &["-a", "Terminal"])]
    }
    let preferred = std::env::var("TERMINAL").unwrap_or_default();
    let mut ordered = apps.to_vec();
    ordered.sort_by_key(|(app, _)| *app != preferred);
    for (program, flags) in ordered {
        let child = Command::new(program)
            .args(flags)
            .arg(&script)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn();
        if let Ok(mut child) = child {
            std::thread::spawn(move || {
                let _ = child.wait();
            });
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(90));
                drop(dir);
            });
            return Ok(());
        }
    }
    anyhow::bail!("Terminal indisponível.")
}
#[cfg(not(unix))]
pub fn open(_: &str, _: &str, _: &str) -> anyhow::Result<()> {
    anyhow::bail!("Use Copiar comando.")
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    #[test]
    fn untrusted_text_is_only_one_argument() -> Result<()> {
        let root = tempfile::tempdir()?;
        let folder = root.path().join("apostrophe ' and spaces");
        fs::create_dir(&folder)?;
        let fake = root.path().join("codex");
        fs::write(&fake, "#!/bin/sh\nprintf '%s' \"$6\" > received\n")?;
        fs::set_permissions(&fake, fs::Permissions::from_mode(0o700))?;
        let prompt = "test $(touch unwanted) ' \" ;\nsecond line";
        let (dir, script) = prepare("codex", folder.to_str().unwrap(), prompt)?;
        let result = Command::new(script)
            .env("PATH", format!("{}:/usr/bin:/bin", root.path().display()))
            .status()?;
        assert!(result.success());
        assert_eq!(fs::read_to_string(folder.join("received"))?, prompt);
        assert!(!folder.join("unwanted").exists() && !dir.path().exists());
        Ok(())
    }
}
