//! Review context, local prompt preferences, and agent launch instructions.
use crate::{Args, providers::directory};
use anyhow::{Context, Result, ensure};
pub use diffround_core::agents::{launch, with_prompts};
use diffround_core::{
    Lane, Snapshot,
    i18n::{language, tr},
};
use regex::Regex;
use serde_json::{Value, json};
#[cfg(unix)]
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt};
use std::{
    fs,
    io::{Read, Write},
    path::Path,
};

pub(crate) fn validate(mut prompts: Value) -> Result<Value> {
    ensure!(
        prompts.as_object().is_some_and(|fields| fields.len() == 2),
        "Informe apenas as instruções de Revisar e Entender."
    );
    let secret = Regex::new(
        r"(?i)\b(?:gh[pousr]_\w{18,}|github_pat_\w{18,}|glpat-[\w-]{16,}|xox[baprs]-[\w-]{16,})\b|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:password|senha|api[_ -]?key|token|secret)\s*[:=]\s*\S{8,}",
    )?;
    let controls = Regex::new(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]")?;
    for mode in ["review", "explain"] {
        let instruction = prompts[mode].as_str().context("Instrução inválida.")?;
        ensure!(
            instruction.encode_utf16().count() <= 1200 && !controls.is_match(instruction),
            "Use texto simples de até 1.200 caracteres por instrução."
        );
        ensure!(
            !secret.is_match(instruction),
            "Não inclua tokens, senhas ou chaves nas instruções."
        );
        prompts[mode] = json!(instruction.replace("\r\n", "\n").replace('\r', "\n").trim());
    }
    Ok(prompts)
}

fn read_file(path: &Path, private: bool) -> Result<String> {
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    let file = options.open(path)?;
    let metadata = file.metadata()?;
    #[cfg(unix)]
    ensure!(
        !private || metadata.permissions().mode() & 0o077 == 0,
        "Arquivo de preferências sem permissões privadas."
    );
    let limit = if private { 16384 } else { 4800 };
    ensure!(
        metadata.is_file() && metadata.len() <= limit,
        "Arquivo inválido ou grande demais."
    );
    let mut contents = String::new();
    file.take(limit + 1).read_to_string(&mut contents)?;
    ensure!(contents.len() <= limit as usize, "Arquivo grande demais.");
    Ok(contents)
}

pub fn read_prompts() -> Result<Value> {
    let path = directory()?.join("prompts.json");
    match read_file(&path, true) {
        Ok(contents) => validate(serde_json::from_str(&contents)?),
        Err(e)
            if e.downcast_ref::<std::io::Error>()
                .is_some_and(|e| e.kind() == std::io::ErrorKind::NotFound) =>
        {
            Ok(json!({"review":"","explain":""}))
        }
        Err(e) => Err(e),
    }
}

pub fn write_prompts(value: Value) -> Result<Value> {
    let value = validate(value)?;
    let profile = directory()?;
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    builder.mode(0o700);
    builder.recursive(true).create(&profile)?;
    let mut file = tempfile::NamedTempFile::new_in(&profile)?;
    writeln!(file, "{value:#}")?;
    file.as_file().sync_all()?;
    file.persist(profile.join("prompts.json"))?;
    Ok(value)
}

/// Empty means the reviewer already saw this head. Null means the ancestry is unknown.
fn commits_after_review(row: &Value) -> Value {
    let reviewed = &row["last"]["commit"];
    let head = &row["head"];
    if reviewed.as_str().unwrap_or_default().is_empty()
        || head.as_str().unwrap_or_default().is_empty()
    {
        return Value::Null;
    }
    if reviewed == head {
        return json!([]);
    }
    let Some(history) = row["linearCommits"].as_array() else {
        return Value::Null;
    };
    let position = |commit: &Value| history.iter().position(|entry| entry == commit);
    match (position(reviewed), position(head)) {
        (Some(start), Some(end)) if start < end => json!(&history[start + 1..=end]),
        _ => Value::Null,
    }
}

pub fn context(snapshot: &Snapshot, row: &Value, source: &str) -> Value {
    let label = match Lane::from_json(&row["lane"]) {
        Some(Lane::Again) => "Voltou pra mim",
        Some(Lane::First) => "Sem primeira revisão",
        Some(Lane::Author) => "Esperando o autor",
        _ => "Fora da fila",
    };
    let last = &row["last"];
    let latest_review = last.is_object().then(|| {
        json!({
            "state": last["state"],
            "commit": last["commit"],
            "submittedAt": last["at"]
        })
    });
    json!({
        "schemaVersion": 1,
        "kind": "pull-request-review-context",
        "source": source,
        "generatedFor": row["viewer"].as_str().unwrap_or(&snapshot.viewer),
        "asOf": snapshot.as_of,
        "policy": {
            "readOnly": true,
            "allowRemoteWrites": false,
            "invokesAgent": false
        },
        "pullRequest": {
            "identity": row["identity"],
            "repository": row["repo"],
            "number": row["number"],
            "title": row["title"],
            "stack": row["stack"],
            "state": row["state"],
            "draft": row["draft"],
            "head": row["head"],
            "ci": row["ci"]
        },
        "queue": {
            "state": row["lane"],
            "label": label,
            "explanation": row["reason"]
        },
        "latestUserReview": latest_review,
        "release": row["release"],
        "commitsAfterReview": commits_after_review(row)
    })
}

pub fn brief(row: &Value, explain: bool) -> Result<String> {
    with_prompts(row, explain, &read_prompts()?, language())
}

fn prompt(args: &Args) -> Result<()> {
    ensure!(args.params.len() == 2, "Informe ação e modo.");
    let action = args.params[0].as_str();
    let mode = args.params[1].as_str();
    ensure!(
        matches!(mode, "review" | "explain")
            && matches!(action, "show" | "reset" | "set")
            && (action == "set") == args.file.is_some(),
        "Informe show, set ou reset e review ou explain."
    );
    let mut preferences = read_prompts()?;
    if action == "show" {
        println!("{}", preferences[mode].as_str().unwrap_or(""));
        return Ok(());
    }
    let text = if let Some(path) = &args.file {
        read_file(Path::new(path), false)?
    } else {
        String::new()
    };
    preferences[mode] = json!(text.trim());
    write_prompts(preferences)?;
    println!(
        "{}",
        tr(if text.trim().is_empty() {
            "Orientações restauradas no perfil local."
        } else {
            "Orientações salvas no perfil local."
        })
    );
    Ok(())
}

#[derive(Debug, PartialEq)]
pub enum LookupError {
    Missing,
    Ambiguous,
}

/// The CLI and MCP use identical rules for "next" and short repository IDs.
pub fn select_review<'a>(rows: &'a [Value], target: &str) -> Result<&'a Value, LookupError> {
    if target == "next" {
        return rows
            .iter()
            .filter(|row| row["section"] == "now" && row["yours"] != true)
            .min_by_key(|row| Lane::from_json(&row["lane"]) != Some(Lane::Again))
            .ok_or(LookupError::Missing);
    }

    let mut matches = rows.iter().filter(|row| {
        let repository = row["repo"].as_str().unwrap_or_default();
        row["key"] == target
            || format!("{repository}#{}", row["number"]).eq_ignore_ascii_case(target)
    });
    let review = matches.next().ok_or(LookupError::Missing)?;
    if matches.next().is_some() {
        return Err(LookupError::Ambiguous);
    }
    Ok(review)
}

pub fn run(args: &Args, data: Option<&Snapshot>, rows: &[Value]) -> Result<()> {
    if args.command == "prompt" {
        return prompt(args);
    }
    ensure!(
        args.params.len() == 1,
        "Informe projeto#123, origem@host/projeto#id ou next."
    );
    let snapshot = data.context("Sem dados.")?;
    let row = select_review(rows, &args.params[0]).map_err(|error| match error {
        LookupError::Missing => anyhow::anyhow!("Nenhum PR encontrado para esse contexto."),
        LookupError::Ambiguous => {
            anyhow::anyhow!("Seleção ambígua. Informe origem@host/projeto#id.")
        }
    })?;
    let review_context = || context(snapshot, row, args.source());
    if args.command == "context" {
        println!("{:#}", review_context());
        return Ok(());
    }
    let explain = args.command == "explain" || args.explain;
    let instruction = brief(row, explain)?;
    if args.command == "open" {
        return show_launches(args, row, &instruction, explain);
    }
    if args.json {
        println!(
            "{:#}",
            json!({"brief": instruction, "context": review_context()})
        );
    } else {
        println!("{instruction}");
    }
    Ok(())
}

fn show_launches(args: &Args, row: &Value, instruction: &str, explain: bool) -> Result<()> {
    let targets = if let Some(agent) = &args.agent {
        vec![agent.as_str()]
    } else {
        vec!["claude-code", "claude-desktop", "codex", "opencode"]
    };
    let folder = args.dir.as_deref().unwrap_or("");
    ensure!(
        args.dir.is_none() || !folder.trim().is_empty(),
        "Pasta inválida."
    );
    let launches = targets
        .into_iter()
        .map(|target| {
            launch(
                target,
                instruction,
                folder,
                row["repo"].as_str().unwrap_or(""),
                row["identity"]["provider"].as_str().unwrap_or(""),
                language(),
            )
        })
        .collect::<Result<Vec<_>>>()?;
    if args.json {
        println!(
            "{:#}",
            json!({
                "id": row["key"],
                "mode": if explain { "explain" } else { "review" },
                "agents": launches
            })
        );
    } else {
        println!(
            "{} · {}",
            row["key"].as_str().unwrap_or(""),
            tr(if explain { "entender" } else { "revisar" })
        );
        for launch_info in launches {
            println!("\n{}", launch_info["name"].as_str().unwrap());
            for (field, prefix) in [("link", "Link"), ("command", "Comando"), ("note", "")] {
                if let Some(value) = launch_info[field]
                    .as_str()
                    .filter(|value| !value.is_empty())
                {
                    if prefix.is_empty() {
                        println!("  {value}");
                    } else {
                        println!("  {}: {value}", tr(prefix));
                    }
                }
            }
        }
        println!(
            "\n{}",
            tr(
                "Nada foi executado. Os links só preenchem a instrução; os comandos abrem o agente em modo de leitura ou de plano."
            )
        );
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn review_lookup_prefers_returning_reviews_and_rejects_ambiguous_ids() {
        let rows = [
            json!({"repo": "a/b", "number": 1, "section": "now", "lane": "first"}),
            json!({"repo": "a/b", "number": 1, "section": "now", "lane": "again"}),
        ];
        assert_eq!(select_review(&rows, "next"), Ok(&rows[1]));
        assert_eq!(select_review(&rows, "A/B#1"), Err(LookupError::Ambiguous));
        assert_eq!(select_review(&rows, "A/B#2"), Err(LookupError::Missing));
    }

    #[test]
    fn commits_distinguish_unchanged_and_unknown_history() {
        let mut row = json!({"last": {"commit": "a"}, "head": "b"});
        assert_eq!(commits_after_review(&row), Value::Null);
        row["linearCommits"] = json!(["a", "b", "c"]);
        assert_eq!(commits_after_review(&row), json!(["b"]));
        row["head"] = json!("a");
        assert_eq!(commits_after_review(&row), json!([]));
    }

    #[test]
    fn prompts_are_private_plain_text() {
        assert!(validate(json!({"review":"token=0123456789","explain":""})).is_err());
        assert!(validate(json!({"review":"a".repeat(1201),"explain":""})).is_err());
        assert_eq!(
            validate(json!({"review":" Teste\r\na ","explain":""})).unwrap()["review"],
            "Teste\na"
        );
    }
    #[test]
    fn folder_and_quote_handling() {
        for dir in ["../outside", "/ok/../x", "/tmp/\nx", "//host/path"] {
            assert!(launch("codex", "read", dir, "", "", "en").is_err());
        }
        let result = launch("codex", "don't", "/tmp/code", "", "", "en").unwrap();
        assert_eq!(
            result["command"],
            "codex -C '/tmp/code' -s read-only -a on-request 'don'\"'\"'t'"
        );
        assert_eq!(
            result["app"],
            "codex://new?prompt=don%27t&path=%2Ftmp%2Fcode"
        );
    }
    #[test]
    fn deep_links_encode_untrusted_text_and_respect_limits() {
        let make = |agent, prompt| launch(agent, prompt, "", "atlas/web", "github", "en").unwrap();
        assert_eq!(
            make("claude-code", "não +")["link"],
            "claude-cli://open?repo=atlas%2Fweb&q=n%C3%A3o%20%2B"
        );
        assert_eq!(
            make("claude-desktop", "não +")["link"],
            "claude://code/new?q=n%C3%A3o%20%2B"
        );
        assert_eq!(
            make("opencode", "oi")["command"],
            "opencode --agent plan --prompt 'oi'"
        );
        let long = make("claude-code", &"x".repeat(5001));
        assert!(long["link"].is_null());
        assert!(
            long["command"]
                .as_str()
                .unwrap()
                .starts_with("claude --permission-mode plan ")
        );
    }
}
