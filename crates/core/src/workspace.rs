use super::*;
use serde_json::{Value as V, json};
use std::cmp::Reverse;
use std::collections::HashSet;

fn names(list: &[&Review]) -> String {
    let mut parts = list.iter().map(|r| r.by.as_str()).collect::<Vec<_>>();
    let last = parts.pop().unwrap_or_default();
    if parts.is_empty() {
        last.to_string()
    } else {
        format!("{} e {last}", parts.join(", "))
    }
}
fn author_step(p: &Change, decisions: &[&Review], have: usize) -> V {
    let step = |kind: &str, label: &str, text: &str| json!({"kind":kind,"label":label,"text":text,"yours":kind!="waiting"});
    let wait = |s: &str| step("waiting", "Esperando revisão", s);
    let changes = |s: &str| step("changes", "Pediram mudanças", s);
    let merge = &p.extra["merge"];
    let ci = &p.extra["ci"];
    if merge == "conflict" {
        return step(
            "conflict",
            "Conflito com a base",
            "Tem conflito com a base. Atualize o branch para seguir.",
        );
    }
    if ci == "failed" {
        return step("ci", "CI falhou", "O CI falhou no commit atual.");
    }
    let asked = decisions
        .iter()
        .copied()
        .filter(|r| r.state == "CHANGES_REQUESTED")
        .collect::<Vec<_>>();
    let head = asked
        .iter()
        .copied()
        .filter(|r| r.commit.as_ref() == Some(&p.head))
        .collect::<Vec<_>>();
    if !head.is_empty() {
        return changes(&format!(
            "{} {} mudanças no commit atual.",
            names(&head),
            if head.len() > 1 { "pediram" } else { "pediu" }
        ));
    }
    if !asked.is_empty() {
        return wait(&format!(
            "Você enviou commits depois do pedido de mudanças de {}. Falta nova revisão.",
            names(&asked)
        ));
    }
    if merge == "changes" {
        return changes("A origem diz que há pedido de mudanças.");
    }
    if ci == "pending" {
        return wait("Esperando o CI terminar.");
    }
    let need = p.extra["approvalsRequired"].as_u64().unwrap_or(1);
    if merge != "approvals" && p.reviews_complete && have as u64 >= need {
        return step(
            "ready",
            "Pronto pra merge",
            if ci == "passed" {
                "Aprovado e com CI verde: pronto pra merge."
            } else {
                "Aprovado. Confira o CI antes do merge."
            },
        );
    }
    if have > 0 {
        return wait(&format!("Esperando aprovação: {have} de {need}."));
    }
    let earlier = decisions
        .iter()
        .copied()
        .filter(|r| r.state == "APPROVED")
        .collect::<Vec<_>>();
    if !earlier.is_empty() {
        return wait(&format!(
            "A aprovação de {} foi num commit anterior.",
            names(&earlier)
        ));
    }
    if !p.reviews_complete {
        return wait("Esperando revisão. Não consegui ler o histórico de revisões.");
    }
    if merge == "approvals"
        || p.reviews
            .iter()
            .any(|r| r.actor_type == "human" && actor(&r.by) != actor(&p.author))
    {
        wait("Esperando aprovação.")
    } else {
        wait("Esperando a primeira revisão.")
    }
}
pub fn key(p: &Change) -> String {
    format!(
        "{}/{}#{}",
        p.instance,
        p.repo,
        p.extra["identity"]["id"].as_str().unwrap_or_default()
    )
}

pub fn rows(data: &Snapshot, f: &Filters, local: &V) -> Result<Vec<V>, &'static str> {
    let mut out = Vec::new();
    for row in queue(data, f)? {
        let p = row.change;
        let key = key(p);
        let mark = &local[&key];
        let viewer = actor(p.viewer.as_deref().unwrap_or(&data.viewer));
        let own = actor(&p.author) == viewer;
        let open = p.state == "OPEN";
        let mut reviews = p
            .reviews
            .iter()
            .filter(|r| {
                p.reviews_complete && r.actor_type == "human" && actor(&r.by) != actor(&p.author)
            })
            .collect::<Vec<_>>();
        reviews.sort_by_cached_key(|r| Reverse(stamp(&r.at)));
        let last = reviews
            .iter()
            .copied()
            .find(|r| actor(&r.by) == viewer && r.state != "PENDING")
            .filter(|r| r.state != "DISMISSED");
        let watching = reviews
            .iter()
            .any(|r| r.state == "PENDING" && actor(&r.by) == viewer);
        let mut seen = HashSet::new();
        reviews.retain(|r| {
            matches!(
                r.state.as_str(),
                "APPROVED" | "CHANGES_REQUESTED" | "DISMISSED"
            ) && seen.insert(actor(&r.by))
        });
        let approvals = reviews
            .iter()
            .copied()
            .filter(|r| r.state == "APPROVED" && r.commit.as_ref() == Some(&p.head))
            .collect::<Vec<_>>();
        let age = (p.ready_since() != i64::MAX)
            .then(|| (stamp(&data.as_of) - p.ready_since()).max(0) / 86400000);
        let size = &p.extra["size"];
        let files = size["files"].as_u64().unwrap_or(0);
        let churn = size["additions"]
            .as_u64()
            .map(|n| n + size["deletions"].as_u64().unwrap_or(0));
        let effort = if p.extra["ci"] == "failed" || churn.is_some_and(|n| n >= 280 || files >= 8) {
            "attention"
        } else if churn.is_none() {
            "unknown"
        } else if churn.unwrap() <= 90 && files <= 4 {
            "quick"
        } else {
            "normal"
        };
        let requested = p.reviewers.iter().any(|s| actor(s) == viewer);
        let taken = mark["taken"] == true;
        let hidden = mark["hidden"] == true;
        let release = !p.extra["release"].is_null();
        let decision = release && !p.head.is_empty() && mark["approved"]["head"] == p.head;
        let approved = decision || approvals.iter().any(|r| actor(&r.by) == viewer);
        let active = !approved
            && open
            && p.draft != Some(true)
            && !own
            && (taken || last.is_some() || watching);
        let pending = open
            && p.draft == Some(false)
            && !p.author.is_empty()
            && !own
            && !release
            && !approved
            && ((row.lane == "again" && !taken) || (!active && (row.lane == "first" || requested)));
        let step = if own && open && p.draft == Some(false) {
            author_step(p, &reviews, approvals.len())
        } else {
            V::Null
        };
        let yours = step["yours"] == true;
        let (section, group) = if hidden {
            ("archive", "hidden")
        } else if pending || yours {
            (
                "now",
                if yours {
                    "mine"
                } else if row.lane == "again" {
                    "returning"
                } else {
                    "first"
                },
            )
        } else if active || (open && (own || (release && !approved))) {
            (
                "watch",
                if taken {
                    "owned"
                } else if row.lane == "author" {
                    "waiting"
                } else if own {
                    "authored"
                } else if release {
                    "release"
                } else {
                    "reviewing"
                },
            )
        } else {
            ("archive", if approved { "approved" } else { "outside" })
        };
        let mut value = json!(p);
        let fields = json!({"key":key,"lane":row.lane,"reason":step["text"].as_str().unwrap_or(row.reason),"step":step,"own":own,"yours":yours,"hidden":hidden,"taken":taken,"approved":approved,"active":active,"pending":pending,"decision":decision,"section":section,"group":group,"requested":requested,"watching":watching,"age":age,"churn":churn,"effort":effort,"open":open,"approvals":p.reviews_complete.then_some(approvals)});
        value
            .as_object_mut()
            .unwrap()
            .extend(fields.as_object().unwrap().clone());
        if let Some(r) = last {
            value["last"] = json!(r);
            value["seenHead"] = json!(r.commit.as_ref() == Some(&p.head))
        } else if !p.reviews_complete {
            value["last"] = V::Null;
            value["seenHead"] = V::Null
        }
        let priority = if row.lane == "again" {
            0
        } else if yours {
            1
        } else if requested {
            2
        } else if effort == "quick" {
            3
        } else {
            4
        };
        out.push(((priority, Reverse(age)), value));
    }
    out.sort_by_key(|r| r.0);
    Ok(out.into_iter().map(|(_, v)| v).collect())
}
pub fn next(rows: &[V]) -> Option<&V> {
    rows.iter()
        .find(|p| p["section"] == "now" && p["yours"] == false)
}

pub fn metrics(data: &Snapshot, rows: &[V]) -> V {
    let end = stamp(&data.as_of);
    let day = 86400000;
    let range = |from, to, label: &str| {
        let inside = |v: &V| {
            let t = stamp(v.as_str().unwrap_or_default());
            t > from && t <= to
        };
        let opened = rows
            .iter()
            .filter(|p| p["own"] == true && inside(&p["createdAt"]))
            .count();
        let reviewed = rows
            .iter()
            .filter(|p| {
                p["own"] == false
                    && p["reviews"].as_array().unwrap().iter().any(|r| {
                        r["actorType"] == "human"
                            && actor(r["by"].as_str().unwrap())
                                == actor(p["viewer"].as_str().unwrap())
                            && matches!(
                                r["state"].as_str(),
                                Some("APPROVED" | "COMMENTED" | "CHANGES_REQUESTED")
                            )
                            && inside(&r["at"])
                    })
            })
            .count();
        json!({"label":label,"opened":opened,"reviewed":reviewed})
    };
    let weeks = (0..4)
        .map(|i| {
            let to = end - (3 - i) * 7 * day;
            range(
                to - 7 * day,
                to,
                &DateTime::from_timestamp_millis(to)
                    .unwrap()
                    .format("%d/%m")
                    .to_string(),
            )
        })
        .collect::<Vec<_>>();
    json!({"recent":range(end-30*day,end,"Últimos 30 dias"),"weeks":weeks})
}

fn text(v: &V) -> &str {
    v.as_str().unwrap_or_default()
}
pub fn checklist(p: &V) -> V {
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
