//! Read-only MCP over bounded newline-delimited JSON-RPC.
use crate::{Args, agents, load, rows, watch};
use anyhow::{Result, ensure};
use serde_json::{Value as V, json};
use std::{
    io::{self, BufRead, Read, Write},
    sync::mpsc,
    thread,
};

const VERSIONS: [&str; 4] = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const LINE: u64 = 64 * 1024;
const RESPONSE: usize = 256 * 1024;
const UNAVAILABLE: &str = "Não foi possível ler a fonte de revisão local.";

fn error(message: &str) -> V {
    json!({"isError":true,"content":[{"type":"text","text":diffround_core::i18n::tr(message)}]})
}
fn payload(data: V) -> V {
    json!({"content":[{"type":"text","text":data.to_string()}],"structuredContent":data})
}

fn send(id: &V, mut fields: V) -> Result<()> {
    fields["id"] = id.clone();
    fields["jsonrpc"] = json!("2.0");
    let mut encoded = serde_json::to_vec(&fields)?;
    if encoded.len() > RESPONSE {
        encoded = serde_json::to_vec(
            &json!({"jsonrpc":"2.0","id":id,"result":error("Resposta acima do limite. Solicite uma página menor.")}),
        )?;
    }
    encoded.push(b'\n');
    let mut out = io::stdout().lock();
    out.write_all(&encoded)?;
    out.flush()?;
    Ok(())
}
fn result(id: &V, data: V) -> Result<()> {
    send(id, json!({"result":data}))
}
fn fail(id: &V, code: i32, message: &str) -> Result<()> {
    send(id, json!({"error":{"code":code,"message":message}}))
}

fn allowed(v: &V, keys: &[&str]) -> bool {
    v.as_object()
        .is_some_and(|o| o.keys().all(|k| keys.contains(&k.as_str())))
}
fn integer(v: &V, key: &str, default: u64, min: u64, max: u64) -> Option<u64> {
    let n = match v.get(key) {
        None => default,
        Some(x) => x.as_u64()?,
    };
    (min..=max).contains(&n).then_some(n)
}

fn tool(args: &Args, name: &str, a: &V) -> Result<V> {
    if name == "review_queue" {
        let section = a
            .get("section")
            .map_or("now", |s| s.as_str().unwrap_or_default());
        let limit = integer(a, "limit", 20, 1, 50);
        let offset = integer(a, "offset", 0, 0, 10000);
        if !allowed(a, &["section", "limit", "offset"])
            || !matches!(section, "now" | "watch" | "archive")
            || limit.is_none()
            || offset.is_none()
        {
            return Ok(error(
                "Informe uma seção válida, limite de 1 a 50 e deslocamento de 0 a 10000.",
            ));
        }
        let offset = offset.unwrap() as usize;
        let all = rows(args, &load(args)?)?;
        let page: Vec<_> = all.iter().filter(|r| r["section"] == section).collect();
        let items:Vec<_>=page.iter().skip(offset).take(limit.unwrap() as usize).map(|p|json!({
 "id":p["key"],"identity":p["identity"],"section":section,"title":p["title"],"stack":p["stack"],"ageDays":p["age"],"ci":p["ci"],"state":p["lane"],"reason":p["reason"]
 })).collect();
        let next = offset + items.len();
        return Ok(payload(
            json!({"schemaVersion":1,"section":section,"total":page.len(),"items":items,"nextOffset":(next<page.len()&&next<=10000).then_some(next)}),
        ));
    }
    let target = a["id"].as_str().unwrap_or("");
    if !allowed(a, &["id", "mode"])
        || target.len() > 600
        || target != "next"
            && !regex::Regex::new(
                r"(?i)^(?:[a-z0-9-]+@[a-z0-9.:-]+/)?[a-z0-9_.-]+(?:/[a-z0-9_.-]+)+#[a-z0-9_-]+$",
            )?
            .is_match(target)
        || a.get("mode")
            .is_some_and(|v| v != "review" && v != "explain")
    {
        return Ok(error(
            "Use um ID válido da fila, projeto#123 ou next, e opcionalmente review ou explain como modo.",
        ));
    }
    let data = load(args)?;
    let all = rows(args, &data)?;
    let row = if target == "next" {
        all.iter()
            .filter(|r| r["section"] == "now" && r["yours"] != true)
            .min_by_key(|r| r["lane"] != "again")
    } else {
        let mut found = all.iter().filter(|r| {
            r["key"] == target
                || format!("{}#{}", r["repo"].as_str().unwrap_or_default(), r["number"])
                    .eq_ignore_ascii_case(target)
        });
        let first = found.next();
        if found.next().is_some() {
            return Ok(error("ID ambíguo. Use o ID completo da origem."));
        }
        first
    };
    let Some(p) = row else {
        return Ok(error("Nenhuma mudança corresponde a esse ID."));
    };
    let mut data = agents::context(&data, p, args.source());
    if a.get("mode").is_some() {
        data["suggestedPrompt"] = json!(agents::brief(p, a["mode"] == "explain")?)
    }
    Ok(payload(data))
}

fn wait(args: &Args, a: &V, stop: &mpsc::Receiver<()>) -> Result<V> {
    let timeout = integer(a, "timeoutSeconds", 240, 1, 600);
    let skip = a.get("skip").cloned().unwrap_or_else(|| json!([]));
    let reviews = a.get("reviewsOnly").cloned().unwrap_or(json!(true));
    if !allowed(a, &["timeoutSeconds", "reviewsOnly", "skip"])
        || timeout.is_none()
        || !reviews.is_boolean()
        || !skip.as_array().is_some_and(|xs| {
            xs.len() <= 100
                && xs
                    .iter()
                    .all(|s| s.as_str().is_some_and(|s| s.len() <= 700))
        })
    {
        return Ok(error(
            "Use timeoutSeconds de 1 a 600, reviewsOnly verdadeiro ou falso e até 100 tokens em skip.",
        ));
    }
    let poll = watch::Poll {
        interval: 60,
        timeout,
        reviews: reviews == true,
        fresh: false,
        seen: serde_json::from_value(skip)?,
    };
    let mut failed = false;
    let mut response = json!({"status":"timeout","schemaVersion":1});
    let found = poll.wait(
        args,
        |d| matches!(stop.recv_timeout(d), Err(mpsc::RecvTimeoutError::Timeout)),
        |_, _| failed = true,
        |p, key| {
            response = watch::event(p, key, "suggestedPrompt")?;
            response["schemaVersion"] = json!(1);
            response["status"] = json!("round");
            Ok(true)
        },
    )?;
    if !found && failed {
        response["note"] = json!("Uma ou mais leituras da fonte falharam enquanto esperava.")
    }
    Ok(payload(response))
}

fn frame(reader: &mut impl BufRead) -> io::Result<Option<Vec<u8>>> {
    let mut buf = Vec::new();
    let n = reader.take(LINE + 1).read_until(b'\n', &mut buf)?;
    if n == 0 {
        return Ok(None);
    }
    if buf.pop() != Some(b'\n') {
        reader.skip_until(b'\n')?;
        buf = vec![0]
    }
    Ok(Some(buf))
}

pub fn run(args: &Args) -> Result<()> {
    ensure!(
        args.params.is_empty(),
        "mcp não aceita argumentos posicionais"
    );
    let tools: V = serde_json::from_str(include_str!("tools.json"))?;
    let mut input = io::stdin().lock();
    let mut phase = "new";
    thread::scope(|scope| -> Result<()> {
        let mut waits: Vec<(mpsc::Sender<()>, thread::ScopedJoinHandle<'_, ()>)> = vec![];
        while let Some(buf) = frame(&mut input)? {
            if buf.is_empty() {
                continue;
            }
            let Ok(msg) = serde_json::from_slice::<V>(&buf) else {
                fail(&V::Null, -32700, "Parse error or frame too large")?;
                continue;
            };
            let id = &msg["id"];
            let valid = id.is_string()
                || id
                    .as_i64()
                    .is_some_and(|n| n.unsigned_abs() <= 9007199254740991);
            let method = msg["method"].as_str();
            if msg["jsonrpc"] != "2.0" || method.is_none() || msg.get("id").is_some() && !valid {
                if msg["jsonrpc"] == "2.0"
                    && valid
                    && msg.get("method").is_none()
                    && (msg.get("result").is_some() || msg.get("error").is_some())
                {
                    continue;
                }
                fail(if valid { id } else { &V::Null }, -32600, "Invalid Request")?;
                continue;
            }
            let method = method.unwrap();
            if !valid {
                if method == "notifications/initialized" && phase == "initializing" {
                    phase = "ready"
                }
                continue;
            }
            let p = &msg["params"];
            match method {
                "ping" => result(id, json!({}))?,
                "initialize" => {
                    let v = p["protocolVersion"].as_str().unwrap_or("");
                    if phase != "new" || v.is_empty() || v.len() > 64 {
                        fail(id, -32602, "Invalid initialize params")?;
                        continue;
                    }
                    phase = "initializing";
                    result(
                        id,
                        json!({"protocolVersion":if VERSIONS.contains(&v){v}else{VERSIONS[0]},"capabilities":{"tools":{"listChanged":false}},"serverInfo":{"name":"diffround","version":env!("CARGO_PKG_VERSION")}}),
                    )?;
                }
                "tools/list" | "tools/call" if phase != "ready" => {
                    fail(id, -32002, "Server not initialized")?
                }
                "tools/list" => {
                    if msg.get("params").is_some() && (!p.is_object() || p.get("cursor").is_some())
                    {
                        fail(id, -32602, "Invalid tools/list params")?
                    } else {
                        result(id, json!({"tools":tools}))?
                    }
                }
                "tools/call" => {
                    let a = p.get("arguments").cloned().unwrap_or_else(|| json!({}));
                    match p["name"].as_str() {
                        Some("wait_for_review_round") => {
                            waits.retain(|(_, h)| !h.is_finished());
                            if waits.len() >= 8 {
                                result(id, error("Muitas esperas simultâneas."))?;
                                continue;
                            }
                            let (tx, rx) = mpsc::channel();
                            let id = id.clone();
                            waits.push((
                                tx,
                                scope.spawn(move || {
                                    let out =
                                        wait(args, &a, &rx).unwrap_or_else(|_| error(UNAVAILABLE));
                                    if rx.try_recv() == Err(mpsc::TryRecvError::Empty) {
                                        let _ = result(&id, out);
                                    }
                                }),
                            ));
                        }
                        Some(name @ ("review_context" | "review_queue")) => result(
                            id,
                            tool(args, name, &a).unwrap_or_else(|_| error(UNAVAILABLE)),
                        )?,
                        _ => fail(id, -32602, "Unknown or missing tool")?,
                    }
                }
                _ => fail(id, -32601, "Method not found")?,
            }
        }
        // Dropping all senders wakes concurrent waits on EOF.
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn oversized_frame_does_not_consume_next_request() {
        let mut data = vec![b'x'; LINE as usize + 1];
        data.extend_from_slice(b"\n{}\n{");
        let mut input = &data[..];
        assert_eq!(frame(&mut input).unwrap(), Some(vec![0]));
        assert_eq!(frame(&mut input).unwrap(), Some(b"{}".to_vec()));
        assert_eq!(frame(&mut input).unwrap(), Some(vec![0]));
        assert_eq!(frame(&mut input).unwrap(), None);
    }
    #[test]
    fn queue_and_context_are_read_only() {
        let args = Args {
            demo: true,
            ..Default::default()
        };
        let first = tool(&args, "review_queue", &json!({"limit":1})).unwrap();
        let data = &first["structuredContent"];
        assert_eq!(data["nextOffset"], 1);
        assert_eq!(
            data["items"][0]["id"],
            "github@github.example.invalid/atlas/api#83"
        );
        let context = tool(&args, "review_context", &json!({"id":"next"})).unwrap();
        assert_eq!(
            context["structuredContent"]["policy"]["allowRemoteWrites"],
            false
        );
    }
    #[test]
    fn invalid_parameters_do_not_trigger_provider_calls() {
        let args = Args::default();
        for a in [
            json!({"section":"all"}),
            json!({"limit":0}),
            json!({"offset":-1}),
            json!({"extra":true}),
        ] {
            assert_eq!(tool(&args, "review_queue", &a).unwrap()["isError"], true);
        }
        assert_eq!(
            tool(&args, "review_context", &json!({"id":"../../#"})).unwrap()["isError"],
            true
        );
        let (_, rx) = mpsc::channel();
        assert_eq!(
            wait(&args, &json!({"timeoutSeconds":0}), &rx).unwrap()["isError"],
            true
        );
    }
}
