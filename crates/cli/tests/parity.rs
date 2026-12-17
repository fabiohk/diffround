use serde_json::{Value, json};
use std::{path::Path, process::Command};

fn invoke(args: &[&str], profile: &Path) -> String {
    let output = Command::new(env!("CARGO_BIN_EXE_diffround"))
        .args(args)
        .env("DIFFROUND_LANG", "pt-BR")
        .env("DIFFROUND_CONFIG_DIR", profile)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{args:?}: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8(output.stdout).unwrap()
}

// Expected output from the original CLI. For list views compare ordering
// independently from text formatting using the provider identities.
#[test]
fn demo_contracts() {
    let profile = tempfile::tempdir().unwrap();
    let cases: Vec<Value> = serde_json::from_str(include_str!("contracts.json")).unwrap();
    assert_eq!(cases.len(), 24);
    for case in cases {
        let mut args: Vec<&str> = case["args"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_str().unwrap())
            .collect();
        args.push("--demo");
        if !case["text"].is_null() {
            assert_eq!(invoke(&args, profile.path()), case["text"], "{args:?}");
        }
        args.push("--json");
        let actual: Value = serde_json::from_str(&invoke(&args, profile.path())).unwrap();
        if let Some(rows) = actual.as_array() {
            let keys: Vec<_> = rows
                .iter()
                .map(|p| {
                    let id = &p["identity"];
                    format!(
                        "{}#{}",
                        id["project"].as_str().unwrap(),
                        id["id"].as_str().unwrap()
                    )
                })
                .collect();
            assert_eq!(json!(keys), case["summary"], "{args:?}");
        } else {
            assert_eq!(actual, case["summary"], "{args:?}");
        }
    }
}

#[test]
fn agent_launches() {
    let profile = tempfile::tempdir().unwrap();
    let args = ["open", "next", "--demo", "--json"];
    let result: Value = serde_json::from_str(&invoke(&args, profile.path())).unwrap();
    assert_eq!(result["agents"].as_array().unwrap().len(), 4);
    let output = invoke(
        &[
            "open",
            "next",
            "--demo",
            "--agent",
            "codex",
            "--dir",
            "/tmp/Alice's project",
            "--explain",
        ],
        profile.path(),
    );
    assert!(
        output
            .contains("codex -C '/tmp/Alice'\"'\"'s project' -s read-only -a on-request 'Explique")
    );
}

#[test]
fn snapshot_context() {
    let profile = tempfile::tempdir().unwrap();
    let file = std::env::var_os("DIFFROUND_PUBLIC_SNAPSHOT")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| "demo.json".into());
    let raw: Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
    let id = &raw["prs"][0]["identity"];
    let field = |name: &str| id[name].as_str().unwrap();
    let target = format!(
        "{}@{}/{}#{}",
        field("provider"),
        field("host").to_ascii_lowercase(),
        field("project"),
        field("id")
    );
    let context: Value = serde_json::from_str(&invoke(
        &["context", &target, "--input", file.to_str().unwrap()],
        profile.path(),
    ))
    .unwrap();
    assert_eq!(context["source"], "local-json");
    assert_eq!(context["pullRequest"]["title"], raw["prs"][0]["title"]);
    assert_eq!(context["policy"]["allowRemoteWrites"], false);
}

#[test]
fn prompt_profile_round_trip() {
    let profile = tempfile::tempdir().unwrap();
    let file = profile.path().join("guidance");
    std::fs::write(&file, "Use exemplos.\n").unwrap();
    invoke(
        &["prompt", "set", "review", "--file", file.to_str().unwrap()],
        profile.path(),
    );
    assert_eq!(
        invoke(&["prompt", "show", "review"], profile.path()).trim(),
        "Use exemplos."
    );
    invoke(&["prompt", "reset", "review"], profile.path());
    assert!(
        invoke(&["prompt", "show", "review"], profile.path())
            .trim()
            .is_empty()
    );
}
