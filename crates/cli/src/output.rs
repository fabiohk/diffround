use super::*;
use diffround_core::workspace;
use serde_json::Value as V;
fn text(v: &V) -> &str {
    v.as_str().unwrap_or_default()
}
fn print_json(v: impl Into<V>) -> Result<()> {
    println!("{}", serde_json::to_string_pretty(&v.into())?);
    Ok(())
}
fn lines(lines: Vec<String>, empty: &str) {
    if lines.is_empty() {
        println!("{empty}")
    } else {
        println!("{}", lines.join("\n"))
    }
}

pub fn list(a: &Args, data: &Snapshot) -> Result<()> {
    let lanes = ["again", "first", "author", "other"];
    let labels = [
        "Voltou pra mim",
        "Sem primeira revisão",
        "Esperando o autor",
        "Fora da fila",
    ];
    let priority = |lane: &str| lanes.iter().position(|l| *l == lane).unwrap();
    let mut rows = diffround_core::queue(data, &a.filters()).map_err(anyhow::Error::msg)?;
    rows.retain(|p| {
        !a.lane.is_empty() || priority(p.lane) < if a.command == "next" { 2 } else { 3 }
    });
    rows.sort_by_key(|r| priority(r.lane));
    if a.command == "next" {
        rows.truncate(1)
    }
    if a.json {
        return print_json(
            rows.iter()
                .map(|r| {
                    let mut p = json!(r.change);
                    let o = p.as_object_mut().unwrap();
                    o.remove("reviews");
                    o.remove("linearCommits");
                    p["lane"] = json!(r.lane);
                    p["reason"] = json!(r.reason);
                    p
                })
                .collect::<Vec<_>>(),
        );
    }
    lines(
        rows.iter()
            .map(|r| {
                let p = r.change;
                format!(
                    "{} #{}  {}\n  {} · {}",
                    p.repo,
                    p.number,
                    p.title,
                    labels[priority(r.lane)],
                    r.reason
                )
            })
            .collect(),
        "Nenhuma mudança nesta seleção.",
    );
    Ok(())
}

fn step(v: &mut V, p: &V) {
    if !p["step"].is_null() {
        let mut s = p["step"].clone();
        s.as_object_mut().unwrap().remove("label");
        v["authorStep"] = s
    }
}
pub fn inbox(a: &Args, data: &Snapshot, items: &[V]) -> Result<()> {
    let section = a.params.first().map(String::as_str).unwrap_or("now");
    if matches!(section, "take" | "return" | "hide" | "restore") {
        ensure!(
            a.connected(),
            "Conecte um provedor antes de marcar a fila local."
        );
        ensure!(a.params.len() == 2, "Informe o ID da mudança.");
        let target = &a.params[1];
        let p = if target == "next" && section == "take" {
            workspace::next(items)
        } else {
            let mut matches = items.iter().filter(|p| {
                p["key"] == *target
                    || format!("{}#{}", text(&p["repo"]), p["number"]).eq_ignore_ascii_case(target)
            });
            let first = matches.next();
            ensure!(
                matches.next().is_none(),
                "Seleção ambígua. Informe origem@host/projeto#id."
            );
            first
        }
        .ok_or_else(|| anyhow::anyhow!("Nenhuma mudança corresponde a esse ID."))?;
        ensure!(
            section != "take"
                || p["taken"] == true
                || (p["pending"] == true && p["hidden"] == false),
            "A revisão não está disponível na fila Agora."
        );
        marks::set(p, section)?;
        if section == "take" && p["taken"] != true {
            let _ = marks::trophies(items, Some(p));
        }
        if a.json {
            return print_json(json!({"id":p["key"],"action":section}));
        }
        println!(
            "{} · {}",
            text(&p["key"]),
            match section {
                "take" => "Em acompanhamento",
                "return" => "Devolvida",
                "hide" => "Ocultada",
                _ => "Restaurada",
            }
        );
        return Ok(());
    }
    ensure!(
        a.params.len() <= 1 && matches!(section, "next" | "now" | "archive" | "watch"),
        "Seção inválida."
    );
    if a.connected() {
        let _ = marks::trophies(items, None);
    }
    if section == "next" {
        let next = workspace::next(items);
        if a.json {
            return print_json(
                next.map(|p| agents::context(data, p, a.source()))
                    .unwrap_or(V::Null),
            );
        }
        if let Some(p) = next {
            println!("{}  {}", text(&p["key"]), text(&p["title"]))
        } else {
            println!("Nada para revisar.")
        }
        return Ok(());
    }
    let selected = items.iter().filter(|p| p["section"] == section);
    if a.json {
        return print_json(selected.map(|p|{let mut v=json!({"identity":p["identity"],"title":p["title"],"section":section,"ci":p["ci"]});step(&mut v,p);v}).collect::<Vec<_>>());
    }
    lines(
        selected
            .map(|p| {
                let mut line = format!("{}  {}", text(&p["key"]), text(&p["title"]));
                if !p["step"].is_null() {
                    line += &format!("\n  Seu PR · {}", text(&p["step"]["text"]))
                }
                line
            })
            .collect(),
        "Nenhuma mudança nesta visão.",
    );
    Ok(())
}
fn checklist(p: &V) -> V {
    let r = &p["release"];
    let Some(changes) = r["changes"].as_array() else {
        return V::Null;
    };
    let mut warnings = Vec::new();
    if r["complete"] != true || changes.is_empty() {
        warnings.push(
            "Cobertura incompleta: não foi possível verificar todos os PRs da release.".to_string(),
        )
    }
    for c in changes.iter().filter(|c| c["covered"] != true) {
        warnings.push(format!(
            "#{} {} · {}",
            c["number"],
            text(&c["title"]),
            if c["covered"].is_null() {
                "cobertura não informada"
            } else {
                "você não aprovou"
            }
        ))
    }
    for c in r["outside"].as_array().unwrap() {
        warnings.push(format!("Commit fora dos PRs: {}", text(c)))
    }
    if p["ci"] != "passed" {
        warnings.push(
            if p["ci"] == "failed" {
                "O CI da release está falhando."
            } else {
                "CI da release não confirmado como verde."
            }
            .to_string(),
        )
    }
    json!({"warnings":warnings,"covered":changes.iter().filter(|c|c["covered"]==true).collect::<Vec<_>>(),"total":changes.len()})
}
pub fn view(a: &Args, data: &Snapshot, items: &[V]) -> Result<()> {
    if a.command == "metrics" {
        let m = workspace::metrics(data, items);
        if a.json {
            return print_json(m);
        }
        for r in std::iter::once(&m["recent"]).chain(m["weeks"].as_array().unwrap()) {
            println!(
                "{} · {} abertos · {} revisados",
                text(&r["label"]),
                r["opened"],
                r["reviewed"]
            )
        }
        return Ok(());
    }
    let selected = items.iter().filter(|p| {
        p["hidden"] == false
            && match a.command.as_str() {
                "review" => p["pending"] == true,
                "active" => p["active"] == true && p["release"].is_null(),
                "mine" => p["own"] == true && p["open"] == true,
                "releases" => !p["release"].is_null() && p["open"] == true,
                _ => p["approved"] == true,
            }
    });
    if a.json {
        return print_json(selected.map(|p|{let mut v=json!({"identity":p["identity"],"number":p["number"],"title":p["title"],"state":p["lane"],"ci":p["ci"],"approvals":p["approvals"].as_array().map(Vec::len),"size":p["size"],"release":checklist(p)});step(&mut v,p);v}).collect::<Vec<_>>());
    }
    lines(
        selected
            .map(|p| {
                let mut line = format!(
                    "{}  {} · CI: {}",
                    text(&p["key"]),
                    text(&p["title"]),
                    text(&p["ci"])
                );
                let release = checklist(p);
                if let Some(covered) = release["covered"].as_array() {
                    line += &format!(" · {}/{} cobertas", covered.len(), release["total"])
                }
                if !p["step"].is_null() {
                    line += &format!(" · {}", text(&p["step"]["text"]))
                }
                line
            })
            .collect(),
        "Nenhuma mudança nesta seleção.",
    );
    Ok(())
}
