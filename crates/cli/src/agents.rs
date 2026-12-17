use crate::{Args, providers::directory};
use anyhow::{Context, Result, ensure};
pub use diffround_core::agents::{launch, with_prompts};
use diffround_core::{
    Snapshot,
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

pub(crate) fn validate(mut v: Value) -> Result<Value> {
    ensure!(
        v.as_object().is_some_and(|m| m.len() == 2),
        "Informe apenas as instruções de Revisar e Entender."
    );
    let secret = Regex::new(
        r"(?i)\b(?:gh[pousr]_\w{18,}|github_pat_\w{18,}|glpat-[\w-]{16,}|xox[baprs]-[\w-]{16,})\b|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:password|senha|api[_ -]?key|token|secret)\s*[:=]\s*\S{8,}",
    )?;
    let controls = Regex::new(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]")?;
    for k in ["review", "explain"] {
        let s = v[k].as_str().context("Instrução inválida.")?;
        ensure!(
            s.encode_utf16().count() <= 1200 && !controls.is_match(s),
            "Use texto simples de até 1.200 caracteres por instrução."
        );
        ensure!(
            !secret.is_match(s),
            "Não inclua tokens, senhas ou chaves nas instruções."
        );
        v[k] = json!(s.replace("\r\n", "\n").replace('\r', "\n").trim());
    }
    Ok(v)
}
fn read_file(path: &Path, private: bool) -> Result<String> {
    let mut opts = fs::OpenOptions::new();
    opts.read(true);
    #[cfg(unix)]
    opts.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    let f = opts.open(path)?;
    let stat = f.metadata()?;
    #[cfg(unix)]
    ensure!(
        !private || stat.permissions().mode() & 0o077 == 0,
        "Arquivo de preferências sem permissões privadas."
    );
    let limit = if private { 16384 } else { 4800 };
    ensure!(
        stat.is_file() && stat.len() <= limit,
        "Arquivo inválido ou grande demais."
    );
    let mut s = String::new();
    f.take(limit + 1).read_to_string(&mut s)?;
    ensure!(s.len() <= limit as usize, "Arquivo grande demais.");
    Ok(s)
}
pub fn read_prompts() -> Result<Value> {
    let p = directory()?.join("prompts.json");
    match read_file(&p, true) {
        Ok(s) => validate(serde_json::from_str(&s)?),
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
    let dir = directory()?;
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    builder.mode(0o700);
    builder.recursive(true).create(&dir)?;
    let mut f = tempfile::NamedTempFile::new_in(&dir)?;
    writeln!(f, "{value:#}")?;
    f.as_file().sync_all()?;
    f.persist(dir.join("prompts.json"))?;
    Ok(value)
}

pub fn context(data: &Snapshot, r: &Value, source: &str) -> Value {
    let last = &r["last"];
    let head = &r["head"];
    let commit = &last["commit"];
    let chain = r["linearCommits"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    let pos = |v: &Value| chain.iter().position(|x| x == v);
    let delta =
        if commit.as_str().unwrap_or("").is_empty() || head.as_str().unwrap_or("").is_empty() {
            Value::Null
        } else if commit == head {
            json!([])
        } else {
            match (pos(commit), pos(head)) {
                (Some(i), Some(j)) if i < j => json!(&chain[i + 1..=j]),
                _ => Value::Null,
            }
        };
    let label = match r["lane"].as_str() {
        Some("again") => "Voltou pra mim",
        Some("first") => "Sem primeira revisão",
        Some("author") => "Esperando o autor",
        _ => "Fora da fila",
    };
    let latest = if last.is_object() {
        json!({"state":last["state"],"commit":commit,"submittedAt":last["at"]})
    } else {
        Value::Null
    };
    json!({"schemaVersion":1,"kind":"pull-request-review-context","source":source,"generatedFor":r["viewer"].as_str().unwrap_or(&data.viewer),"asOf":data.as_of,
 "policy":{"readOnly":true,"allowRemoteWrites":false,"invokesAgent":false},
 "pullRequest":{"identity":r["identity"],"repository":r["repo"],"number":r["number"],"title":r["title"],"stack":r["stack"],"state":r["state"],"draft":r["draft"],"head":head,"ci":r["ci"]},
 "queue":{"state":r["lane"],"label":label,"explanation":r["reason"]},
 "latestUserReview":latest,"release":r["release"],"commitsAfterReview":delta})
}
pub fn brief(r: &Value, explain: bool) -> Result<String> {
    with_prompts(r, explain, &read_prompts()?, language())
}
fn prompt(a: &Args) -> Result<()> {
    ensure!(a.params.len() == 2, "Informe ação e modo.");
    let action = a.params[0].as_str();
    let mode = a.params[1].as_str();
    ensure!(
        matches!(mode, "review" | "explain")
            && matches!(action, "show" | "reset" | "set")
            && (action == "set") == a.file.is_some(),
        "Informe show, set ou reset e review ou explain."
    );
    let mut p = read_prompts()?;
    if action == "show" {
        println!("{}", p[mode].as_str().unwrap_or(""));
        return Ok(());
    }
    let text = if let Some(path) = &a.file {
        read_file(Path::new(path), false)?
    } else {
        String::new()
    };
    p[mode] = json!(text.trim());
    write_prompts(p)?;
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

pub fn run(a: &Args, data: Option<&Snapshot>, rows: &[Value]) -> Result<()> {
    if a.command == "prompt" {
        return prompt(a);
    }
    ensure!(
        a.params.len() == 1,
        "Informe projeto#123, origem@host/projeto#id ou next."
    );
    let data = data.context("Sem dados.")?;
    let target = &a.params[0];
    let r = if target == "next" {
        rows.iter()
            .filter(|p| p["section"] == "now" && p["yours"] != true)
            .min_by_key(|p| p["lane"] != "again")
    } else {
        let mut found = rows.iter().filter(|p| {
            p["key"] == target.as_str()
                || format!("{}#{}", p["repo"].as_str().unwrap_or(""), p["number"])
                    .eq_ignore_ascii_case(target)
        });
        let first = found.next();
        ensure!(
            found.next().is_none(),
            "Seleção ambígua. Informe origem@host/projeto#id."
        );
        first
    }
    .context("Nenhum PR encontrado para esse contexto.")?;
    let context = || context(data, r, a.source());
    if a.command == "context" {
        println!("{:#}", context());
        return Ok(());
    }
    let explain = a.command == "explain" || a.explain;
    let b = brief(r, explain)?;
    if a.command != "open" {
        if a.json {
            println!("{:#}", json!({"brief":b,"context":context()}))
        } else {
            println!("{b}")
        }
        return Ok(());
    }
    let targets = if let Some(agent) = &a.agent {
        vec![agent.as_str()]
    } else {
        vec!["claude-code", "claude-desktop", "codex", "opencode"]
    };
    let folder = a.dir.as_deref().unwrap_or("");
    ensure!(
        a.dir.is_none() || !folder.trim().is_empty(),
        "Pasta inválida."
    );
    let launches = targets
        .into_iter()
        .map(|t| {
            launch(
                t,
                &b,
                folder,
                r["repo"].as_str().unwrap_or(""),
                r["identity"]["provider"].as_str().unwrap_or(""),
                language(),
            )
        })
        .collect::<Result<Vec<_>>>()?;
    if a.json {
        println!(
            "{:#}",
            json!({"id":r["key"],"mode":if explain{"explain"}else{"review"},"agents":launches})
        );
    } else {
        println!(
            "{} · {}",
            r["key"].as_str().unwrap_or(""),
            tr(if explain { "entender" } else { "revisar" })
        );
        for l in launches {
            println!("\n{}", l["name"].as_str().unwrap());
            for (k, prefix) in [("link", "Link"), ("command", "Comando"), ("note", "")] {
                if let Some(s) = l[k].as_str().filter(|s| !s.is_empty()) {
                    if prefix.is_empty() {
                        println!("  {s}");
                    } else {
                        println!("  {}: {s}", tr(prefix));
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
