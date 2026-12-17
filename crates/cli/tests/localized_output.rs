use std::process::Command;

fn run(language: &str, args: &[&str]) -> (String, String) {
    let profile = tempfile::tempdir().unwrap();
    let output = Command::new(env!("CARGO_BIN_EXE_diffround"))
        .env("DIFFROUND_CONFIG_DIR", profile.path())
        .args(["--lang", language])
        .args(args)
        .output()
        .unwrap();
    let stderr = String::from_utf8(output.stderr).unwrap();
    assert!(output.status.success(), "{args:?}: {stderr}");
    (String::from_utf8(output.stdout).unwrap(), stderr)
}

#[test]
fn human_output_translates_demo_but_preserves_snapshot_titles() {
    let title = "Reprocessar eventos com idempotência";
    let (demo, _) = run("en", &["inbox", "now", "--demo"]);
    assert!(demo.contains("Your PR · rui requested changes on the current commit."));
    assert!(!demo.contains(title));
    // The identical title is user data when imported.
    let (import, _) = run("en", &["inbox", "now", "--input", "demo.json"]);
    assert!(import.contains(title));
    assert!(import.contains("Your PR"));
}

#[test]
fn language_does_not_affect_structured_queue_output() {
    for args in [
        &["inbox", "now", "--demo", "--json"][..],
        &["list", "--demo", "--json"],
        &["metrics", "--demo", "--json"],
        &["trophies", "--json"],
    ] {
        assert_eq!(run("en", args).0, run("pt-BR", args).0);
    }
}

#[test]
fn localized_watch_and_trophies() {
    let args = ["watch", "--once", "--demo"];
    let (round, status) = run("en", &args);
    assert!(round.contains("Back to you"));
    assert!(status.contains("Checking every 2 min."));
    let (round, status) = run("pt-BR", &args);
    assert!(round.contains("Voltou pra você"));
    assert!(status.contains("Confere a cada 2 min."));
    assert!(run("en", &["trophies"]).0.contains("First round"));
    assert!(run("pt-BR", &["trophies"]).0.contains("Primeira rodada"));
}

#[test]
fn language_precedence_and_help() {
    let help = |system: &str, preference: Option<&str>, args: &[&str]| {
        let mut command = Command::new(env!("CARGO_BIN_EXE_diffround"));
        command.env("LC_ALL", system).env_remove("DIFFROUND_LANG");
        if let Some(value) = preference {
            command.env("DIFFROUND_LANG", value);
        }
        let output = command.arg("--help").args(args).output().unwrap();
        assert!(output.status.success());
        String::from_utf8(output.stdout).unwrap()
    };
    assert!(help("fr_FR", None, &[]).contains("Your review queue"));
    assert!(help("pt_BR.UTF-8", None, &[]).contains("Sua fila de revisão"));
    assert!(help("pt_BR", Some("en"), &[]).contains("Your review queue"));
    assert!(help("en_US", Some("en"), &["--lang=pt-BR"]).contains("Sua fila de revisão"));
}
