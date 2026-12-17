use super::*;
use diffround_core::i18n::tr;
use diffround_core::workspace;
use diffround_core::workspace::checklist;
use serde_json::Value as V;
fn text(v: &V) -> &str {
    v.as_str().unwrap_or_default()
}
// Only bundled demo titles are translatable. Preserve titles from providers and snapshots.
pub(crate) fn title(args: &Args, raw: &str) -> String {
    if args.demo { tr(raw) } else { raw.to_owned() }
}
fn print_json(v: impl Into<V>) -> Result<()> {
    println!("{}", serde_json::to_string_pretty(&v.into())?);
    Ok(())
}
fn lines(lines: Vec<String>, empty: &str) {
    if lines.is_empty() {
        println!("{}", tr(empty))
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
                    title(a, &p.title),
                    tr(labels[priority(r.lane)]),
                    tr(r.reason)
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
            tr(match section {
                "take" => "Em acompanhamento",
                "return" => "Devolvida",
                "hide" => "Ocultada",
                _ => "Restaurada",
            })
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
            println!("{}  {}", text(&p["key"]), title(a, text(&p["title"])))
        } else {
            println!("{}", tr("Nada para revisar."))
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
                let mut line = format!("{}  {}", text(&p["key"]), title(a, text(&p["title"])));
                if !p["step"].is_null() {
                    line += &format!("\n  {} · {}", tr("Seu PR"), tr(text(&p["step"]["text"])))
                }
                line
            })
            .collect(),
        "Nenhuma mudança nesta visão.",
    );
    Ok(())
}
// Metrics keep DD/MM in JSON. Spell out the month in English to avoid ambiguity.
fn metric_label(label: &str) -> String {
    if diffround_core::i18n::language() == "en"
        && let Some((day, month)) = label.split_once('/')
        && let Ok(month) = month.parse::<u8>()
        && let Ok(month) = chrono::Month::try_from(month)
    {
        return format!("{} {day}", month.name());
    }
    tr(label)
}

pub fn view(a: &Args, data: &Snapshot, items: &[V]) -> Result<()> {
    if a.command == "metrics" {
        let m = workspace::metrics(data, items);
        if a.json {
            return print_json(m);
        }
        for r in std::iter::once(&m["recent"]).chain(m["weeks"].as_array().unwrap()) {
            println!(
                "{} · {} {} · {} {}",
                metric_label(text(&r["label"])),
                r["opened"],
                tr("abertos"),
                r["reviewed"],
                tr("revisados")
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
                    title(a, text(&p["title"])),
                    text(&p["ci"])
                );
                let release = checklist(p);
                if let Some(covered) = release["covered"].as_array() {
                    line += &format!(
                        " · {}/{} {}",
                        covered.len(),
                        release["total"],
                        tr("cobertas")
                    )
                }
                if !p["step"].is_null() {
                    line += &format!(" · {}", tr(text(&p["step"]["text"])))
                }
                line
            })
            .collect(),
        "Nenhuma mudança nesta seleção.",
    );
    Ok(())
}
