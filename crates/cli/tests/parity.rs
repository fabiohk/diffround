// These tests only use the embedded demo or an explicitly provided local capture.
// Each CLI gets a fresh profile, independent of the developer's account.
use serde_json::Value;
use std::{path::Path, process::Command};

fn compare(args: &[&str], input: Option<&Path>) {
    let home = tempfile::tempdir().unwrap();
    for json in [false, true] {
        let run = |native: bool| {
            let mut cmd = if native {
                Command::new(env!("CARGO_BIN_EXE_diffround"))
            } else {
                let mut node = Command::new("node");
                node.arg("../../cli.mjs");
                node
            };
            cmd.args(args).env(
                "DIFFROUND_CONFIG_DIR",
                home.path().join(if native { "rust" } else { "node" }),
            );
            if let Some(file) = input {
                cmd.arg("--input").arg(file);
            } else {
                cmd.arg("--demo");
            }
            if json {
                cmd.arg("--json");
            }
            let out = cmd.output().unwrap();
            assert!(
                out.status.success(),
                "{cmd:?}: {}",
                String::from_utf8_lossy(&out.stderr)
            );
            if json || args[0] == "context" {
                serde_json::from_slice::<Value>(&out.stdout).unwrap()
            } else {
                Value::String(String::from_utf8(out.stdout).unwrap())
            }
        };
        let expected = run(false);
        let actual = run(true);
        assert_eq!(
            actual, expected,
            "{args:?}, json={json}, snapshot={input:?}"
        );
    }
}

fn views(file: Option<&Path>) {
    for command in [
        "list", "next", "review", "active", "approved", "mine", "releases", "metrics",
    ] {
        compare(&[command], file);
    }
    for section in ["now", "watch", "archive", "next"] {
        compare(&["inbox", section], file);
    }
}
fn agents(target: &str, file: Option<&Path>) {
    for command in ["context", "brief", "explain", "open"] {
        compare(&[command, target], file);
    }
    compare(
        &[
            "open",
            target,
            "--agent",
            "codex",
            "--dir",
            "/tmp/Alice's project",
            "--explain",
        ],
        file,
    );
}

#[test]
fn demo_views() {
    views(None)
}

#[test]
fn demo_filters() {
    for args in [
        ["list", "--lane", "again"],
        ["list", "--lane", "other"],
        ["list", "--stack", "TypeScript"],
        ["list", "--repo", "atlas/api"],
        ["list", "--origin", "gitlab@gitlab.example.invalid"],
        ["next", "--query", "#84"],
        ["review", "--query", "no such title"],
    ] {
        compare(&args, None);
    }
    compare(&["inbox", "now", "--query", "ATLAS/api"], None);
}

#[test]
fn demo_agents() {
    agents("next", None);
    compare(&["context", "atlas/api#90"], None);
    compare(
        &["brief", "github@github.example.invalid/atlas/api#84"],
        None,
    );
}

#[test]
fn captured_public_repository() {
    let Some(path) = std::env::var_os("DIFFROUND_PUBLIC_SNAPSHOT") else {
        eprintln!("Set DIFFROUND_PUBLIC_SNAPSHOT to exercise captured provider data.");
        return;
    };
    let input = Some(Path::new(&path));
    let raw: Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
    let id = &raw["prs"][0]["identity"];
    let field = |name: &str| id[name].as_str().unwrap();
    let target = format!(
        "{}@{}/{}#{}",
        field("provider"),
        field("host").to_ascii_lowercase(),
        field("project"),
        field("id")
    );
    views(input);
    compare(&["list", "--repo", field("project")], input);
    agents(&target, input);
}

#[test]
fn prompt_profile_is_shared_across_versions() {
    let profile = tempfile::tempdir().unwrap();
    let file = profile.path().join("guidance");
    std::fs::write(&file, "Use exemplos.\n").unwrap();
    for native in [true, false] {
        let invoke = |rust: bool, action: &str| {
            let mut cmd = if rust {
                Command::new(env!("CARGO_BIN_EXE_diffround"))
            } else {
                let mut node = Command::new("node");
                node.arg("../../cli.mjs");
                node
            };
            cmd.env("DIFFROUND_CONFIG_DIR", profile.path())
                .args(["prompt", action, "review"]);
            if action == "set" {
                cmd.arg("--file").arg(&file);
            }
            let out = cmd.output().unwrap();
            assert!(
                out.status.success(),
                "{cmd:?}: {}",
                String::from_utf8_lossy(&out.stderr)
            );
            String::from_utf8(out.stdout).unwrap()
        };
        invoke(native, "set");
        assert_eq!(invoke(!native, "show").trim(), "Use exemplos.");
        invoke(!native, "reset");
        assert!(invoke(native, "show").trim().is_empty());
    }
}
