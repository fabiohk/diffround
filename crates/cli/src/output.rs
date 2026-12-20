//! CLI views share the same rows but expose different JSON contracts.
//! Translate only the display path so JSON remains stable across languages.
use crate::{Args, agents, marks};
use anyhow::{Context, Result, ensure};
use diffround_core::{
    Lane, Row, Snapshot,
    i18n::{language, tr},
    queue, workspace,
};
use serde_json::{Value, json};

fn text(value: &Value) -> &str {
    value.as_str().unwrap_or_default()
}

pub(crate) fn title(args: &Args, raw: &str) -> String {
    // Only bundled demo titles are translatable.
    if args.demo { tr(raw) } else { raw.to_owned() }
}

fn print_json(value: impl Into<Value>) -> Result<()> {
    println!("{}", serde_json::to_string_pretty(&value.into())?);
    Ok(())
}

fn print_lines(lines: Vec<String>, empty_message: &str) {
    if lines.is_empty() {
        println!("{}", tr(empty_message));
    } else {
        println!("{}", lines.join("\n"));
    }
}

fn lane_priority(lane: Lane) -> u8 {
    match lane {
        Lane::Again => 0,
        Lane::First => 1,
        Lane::Author => 2,
        Lane::Other => 3,
    }
}

fn lane_label(lane: Lane) -> String {
    tr(match lane {
        Lane::Again => "Voltou pra mim",
        Lane::First => "Sem primeira revisão",
        Lane::Author => "Esperando o autor",
        Lane::Other => "Fora da fila",
    })
}

pub fn list(args: &Args, snapshot: &Snapshot) -> Result<()> {
    let mut rows = queue(snapshot, &args.filters()).map_err(anyhow::Error::msg)?;
    let next_only = args.command == "next";
    // An explicit --lane takes precedence over both commands' default lanes.
    if args.lane.is_empty() {
        rows.retain(|row| match row.lane {
            Lane::Again | Lane::First => true,
            Lane::Author => !next_only,
            Lane::Other => false,
        });
    }
    rows.sort_by_key(|row| lane_priority(row.lane));
    if next_only {
        rows.truncate(1);
    }
    if args.json {
        return print_json(rows.iter().map(list_json).collect::<Vec<_>>());
    }

    let lines = rows.iter().map(|row| {
        let change = row.change;
        format!(
            "{} #{}  {}\n  {} · {}",
            change.repo,
            change.number,
            title(args, &change.title),
            lane_label(row.lane),
            tr(row.reason)
        )
    });
    print_lines(lines.collect(), "Nenhuma mudança nesta seleção.");
    Ok(())
}

fn list_json(row: &Row<'_>) -> Value {
    let mut change = json!(row.change);
    let fields = change
        .as_object_mut()
        .expect("a change serializes as an object");
    fields.remove("reviews");
    fields.remove("linearCommits");
    change["lane"] = json!(row.lane);
    change["reason"] = json!(row.reason);
    change
}

fn with_author_step(mut output: Value, row: &Value) -> Value {
    if let Some(step) = row["step"].as_object() {
        let mut fields = step.clone();
        fields.remove("label");
        output["authorStep"] = Value::Object(fields);
    }
    output
}

pub fn inbox(args: &Args, snapshot: &Snapshot, items: &[Value]) -> Result<()> {
    let section = args.params.first().map(String::as_str).unwrap_or("now");
    if matches!(section, "take" | "return" | "hide" | "restore") {
        return apply_mark(args, items, section);
    }
    ensure!(
        args.params.len() <= 1 && matches!(section, "next" | "now" | "archive" | "watch"),
        "Seção inválida."
    );
    if args.connected() {
        let _ = marks::trophies(items, None);
    }
    if section == "next" {
        return show_next(args, snapshot, items);
    }

    let selected = items.iter().filter(|row| row["section"] == section);
    if args.json {
        return print_json(selected.map(inbox_json).collect::<Vec<_>>());
    }

    let lines = selected.map(|row| {
        let mut line = row_title(args, row);
        if !row["step"].is_null() {
            line += &format!("\n  {} · {}", tr("Seu PR"), tr(text(&row["step"]["text"])));
        }
        line
    });
    print_lines(lines.collect(), "Nenhuma mudança nesta visão.");
    Ok(())
}

fn row_title(args: &Args, row: &Value) -> String {
    format!(
        "{}  {}",
        text(&row["key"]),
        title(args, text(&row["title"]))
    )
}

fn inbox_json(row: &Value) -> Value {
    let summary = json!({
        "identity": row["identity"],
        "title": row["title"],
        "section": row["section"],
        "ci": row["ci"],
    });
    with_author_step(summary, row)
}

fn show_next(args: &Args, snapshot: &Snapshot, items: &[Value]) -> Result<()> {
    let next = workspace::next(items);
    if args.json {
        let context = next.map(|row| agents::context(snapshot, row, args.source()));
        return print_json(context.unwrap_or(Value::Null));
    }
    match next {
        Some(row) => println!("{}", row_title(args, row)),
        None => println!("{}", tr("Nada para revisar.")),
    }
    Ok(())
}

fn mark_target<'a>(items: &'a [Value], action: &str, target: &str) -> Result<&'a Value> {
    let selected = if action == "take" && target == "next" {
        workspace::next(items)
    } else {
        let mut matches = items.iter().filter(|row| {
            row["key"] == target
                || format!("{}#{}", text(&row["repo"]), row["number"]).eq_ignore_ascii_case(target)
        });
        let first = matches.next();
        ensure!(
            matches.next().is_none(),
            "Seleção ambígua. Informe origem@host/projeto#id."
        );
        first
    };
    selected.context("Nenhuma mudança corresponde a esse ID.")
}

fn apply_mark(args: &Args, items: &[Value], action: &str) -> Result<()> {
    ensure!(
        args.connected(),
        "Conecte um provedor antes de marcar a fila local."
    );
    ensure!(args.params.len() == 2, "Informe o ID da mudança.");
    let row = mark_target(items, action, &args.params[1])?;
    let starting_review = action == "take" && row["taken"] != true;
    if starting_review {
        ensure!(
            row["pending"] == true && row["hidden"] == false,
            "A revisão não está disponível na fila Agora."
        );
    }

    marks::set(row, action)?;
    if starting_review {
        let _ = marks::trophies(items, Some(row));
    }
    if args.json {
        return print_json(json!({ "id": row["key"], "action": action }));
    }
    let confirmation = match action {
        "take" => "Em acompanhamento",
        "return" => "Devolvida",
        "hide" => "Ocultada",
        _ => "Restaurada",
    };
    println!("{} · {}", text(&row["key"]), tr(confirmation));
    Ok(())
}

// Metrics keep DD/MM in JSON. Spell out the month in English to avoid ambiguity.
fn metric_label(label: &str) -> String {
    if language() == "en"
        && let Some((day, month)) = label.split_once('/')
        && let Ok(month) = month.parse::<u8>()
        && let Ok(month) = chrono::Month::try_from(month)
    {
        return format!("{} {day}", month.name());
    }
    tr(label)
}

pub fn metrics(args: &Args, snapshot: &Snapshot, items: &[Value]) -> Result<()> {
    let report = workspace::metrics(snapshot, items);
    if args.json {
        return print_json(report);
    }
    let weeks = report["weeks"]
        .as_array()
        .expect("metrics include a weekly breakdown");
    for period in std::iter::once(&report["recent"]).chain(weeks) {
        println!(
            "{} · {} {} · {} {}",
            metric_label(text(&period["label"])),
            period["opened"],
            tr("abertos"),
            period["reviewed"],
            tr("revisados")
        );
    }
    Ok(())
}

pub fn view(args: &Args, items: &[Value]) -> Result<()> {
    let selected = items.iter().filter(|row| in_view(&args.command, row));
    if args.json {
        return print_json(selected.map(view_json).collect::<Vec<_>>());
    }
    let lines = selected.map(|row| view_line(args, row));
    print_lines(lines.collect(), "Nenhuma mudança nesta seleção.");
    Ok(())
}

fn in_view(command: &str, row: &Value) -> bool {
    if row["hidden"] != false {
        return false;
    }
    match command {
        "review" => row["pending"] == true,
        "active" => row["active"] == true && row["release"].is_null(),
        "mine" => row["own"] == true && row["open"] == true,
        "releases" => !row["release"].is_null() && row["open"] == true,
        "approved" => row["approved"] == true,
        _ => unreachable!("unknown view {command}"),
    }
}

fn view_json(row: &Value) -> Value {
    let summary = json!({
        "identity": row["identity"],
        "number": row["number"],
        "title": row["title"],
        "state": row["lane"],
        "ci": row["ci"],
        "approvals": row["approvals"].as_array().map(Vec::len),
        "size": row["size"],
        "release": workspace::checklist(row),
    });
    with_author_step(summary, row)
}

fn view_line(args: &Args, row: &Value) -> String {
    let mut line = format!("{} · CI: {}", row_title(args, row), text(&row["ci"]));
    let release = workspace::checklist(row);
    if let Some(covered) = release["covered"].as_array() {
        line += &format!(
            " · {}/{} {}",
            covered.len(),
            release["total"],
            tr("cobertas")
        );
    }
    if !row["step"].is_null() {
        line += &format!(" · {}", tr(text(&row["step"]["text"])));
    }
    line
}
