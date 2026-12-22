//! Read-only MCP over bounded newline-delimited JSON-RPC.
use crate::{Args, agents, load, rows, watch};
use anyhow::{Result, ensure};
use serde_json::{Value, json};
use std::io::{self, BufRead, Read, Write};
use tokio::{runtime::Runtime, task::JoinHandle};

const VERSIONS: [&str; 4] = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const LINE: u64 = 64 * 1024;
const RESPONSE: usize = 256 * 1024;
const UNAVAILABLE: &str = "Não foi possível ler a fonte de revisão local.";

fn error(message: &str) -> Value {
    json!({
        "isError": true,
        "content": [{"type": "text", "text": diffround_core::i18n::tr(message)}]
    })
}

fn payload(data: Value) -> Value {
    json!({
        "content": [{"type": "text", "text": data.to_string()}],
        "structuredContent": data
    })
}

fn send(id: &Value, mut fields: Value) -> Result<()> {
    fields["id"] = id.clone();
    fields["jsonrpc"] = json!("2.0");
    let mut encoded = serde_json::to_vec(&fields)?;
    if encoded.len() > RESPONSE {
        encoded = serde_json::to_vec(&json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": error("Resposta acima do limite. Solicite uma página menor.")
        }))?;
    }
    encoded.push(b'\n');
    let mut out = io::stdout().lock();
    out.write_all(&encoded)?;
    out.flush()?;
    Ok(())
}

fn result(id: &Value, data: Value) -> Result<()> {
    send(id, json!({"result":data}))
}

fn fail(id: &Value, code: i32, message: &str) -> Result<()> {
    send(id, json!({"error":{"code":code,"message":message}}))
}

fn allowed(v: &Value, keys: &[&str]) -> bool {
    v.as_object()
        .is_some_and(|o| o.keys().all(|k| keys.contains(&k.as_str())))
}

fn integer(v: &Value, key: &str, default: u64, min: u64, max: u64) -> Option<u64> {
    let n = match v.get(key) {
        None => default,
        Some(x) => x.as_u64()?,
    };
    (min..=max).contains(&n).then_some(n)
}

fn review_queue(args: &Args, input: &Value) -> Result<Value> {
    let section = input
        .get("section")
        .map_or("now", |value| value.as_str().unwrap_or_default());
    let limit = integer(input, "limit", 20, 1, 50);
    let offset = integer(input, "offset", 0, 0, 10000);
    let valid = allowed(input, &["section", "limit", "offset"])
        && matches!(section, "now" | "watch" | "archive");
    let (true, Some(limit), Some(offset)) = (valid, limit, offset) else {
        return Ok(error(
            "Informe uma seção válida, limite de 1 a 50 e deslocamento de 0 a 10000.",
        ));
    };

    let offset = offset as usize;
    let queue = rows(args, &load(args)?)?;
    let matching: Vec<_> = queue
        .iter()
        .filter(|row| row["section"] == section)
        .collect();
    let items: Vec<_> = matching
        .iter()
        .skip(offset)
        .take(limit as usize)
        .map(|row| {
            json!({
                "id": row["key"],
                "identity": row["identity"],
                "section": section,
                "title": row["title"],
                "stack": row["stack"],
                "ageDays": row["age"],
                "ci": row["ci"],
                "state": row["lane"],
                "reason": row["reason"]
            })
        })
        .collect();
    let next = offset + items.len();
    Ok(payload(json!({
        "schemaVersion": 1,
        "section": section,
        "total": matching.len(),
        "items": items,
        "nextOffset": (next < matching.len() && next <= 10000).then_some(next)
    })))
}

fn review_context(args: &Args, input: &Value) -> Result<Value> {
    let target = input["id"].as_str().unwrap_or("");
    if !allowed(input, &["id", "mode"])
        || target.len() > 600
        || target != "next"
            && !regex::Regex::new(
                r"(?i)^(?:[a-z0-9-]+@[a-z0-9.:-]+/)?[a-z0-9_.-]+(?:/[a-z0-9_.-]+)+#[a-z0-9_-]+$",
            )?
            .is_match(target)
        || input
            .get("mode")
            .is_some_and(|v| v != "review" && v != "explain")
    {
        return Ok(error(
            "Use um ID válido da fila, projeto#123 ou next, e opcionalmente review ou explain como modo.",
        ));
    }
    let snapshot = load(args)?;
    let queue = rows(args, &snapshot)?;
    let review = match agents::select_review(&queue, target) {
        Ok(row) => row,
        Err(agents::LookupError::Ambiguous) => {
            return Ok(error("ID ambíguo. Use o ID completo da origem."));
        }
        Err(agents::LookupError::Missing) => {
            return Ok(error("Nenhuma mudança corresponde a esse ID."));
        }
    };
    let mut context = agents::context(&snapshot, review, args.source());
    if let Some(mode) = input.get("mode") {
        context["suggestedPrompt"] = json!(agents::brief(review, mode == "explain")?);
    }
    Ok(payload(context))
}

async fn wait(args: &Args, input: &Value) -> Result<Value> {
    let timeout = integer(input, "timeoutSeconds", 240, 1, 600);
    let skip = input.get("skip").cloned().unwrap_or_else(|| json!([]));
    let reviews = input.get("reviewsOnly").cloned().unwrap_or(json!(true));
    if !allowed(input, &["timeoutSeconds", "reviewsOnly", "skip"])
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
    let mut selected = None;
    let mut failed = false;
    let mut response = json!({"status":"timeout","schemaVersion":1});
    let found = poll
        .wait(
            args,
            |_, _| failed = true,
            |p, key| {
                selected = Some((p.clone(), key.to_owned()));
                Ok(true)
            },
        )
        .await?;
    if let Some((row, token)) = selected {
        // Preparing the suggested prompt may read local preferences.
        response =
            tokio::task::spawn_blocking(move || watch::event(&row, &token, "suggestedPrompt"))
                .await??;
        response["schemaVersion"] = json!(1);
        response["status"] = json!("round");
    }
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

#[derive(PartialEq)]
enum Phase {
    New,
    Initializing,
    Ready,
}

fn initialize(phase: &mut Phase, id: &Value, params: &Value) -> Result<()> {
    let requested = params["protocolVersion"].as_str().unwrap_or_default();
    if *phase != Phase::New || requested.is_empty() || requested.len() > 64 {
        return fail(id, -32602, "Invalid initialize params");
    }
    let version = if VERSIONS.contains(&requested) {
        requested
    } else {
        VERSIONS[0]
    };
    *phase = Phase::Initializing;
    result(
        id,
        json!({
            "protocolVersion": version,
            "capabilities": {"tools": {"listChanged": false}},
            "serverInfo": {"name": "diffround", "version": env!("CARGO_PKG_VERSION")}
        }),
    )
}

struct PendingWait {
    id: Value,
    task: JoinHandle<()>,
}

impl Drop for PendingWait {
    fn drop(&mut self) {
        // Both notifications/cancelled and EOF remove the pending wait.
        self.task.abort();
    }
}

fn call_tool(
    args: &Args,
    runtime: &Runtime,
    waits: &mut Vec<PendingWait>,
    id: &Value,
    params: &Value,
) -> Result<()> {
    let input = params
        .get("arguments")
        .cloned()
        .unwrap_or_else(|| json!({}));
    let response = match params["name"].as_str() {
        Some("review_queue") => review_queue(args, &input),
        Some("review_context") => review_context(args, &input),
        Some("wait_for_review_round") => {
            waits.retain(|wait| !wait.task.is_finished());
            if waits.len() >= 8 {
                return result(id, error("Muitas esperas simultâneas."));
            }
            let args = args.clone();
            let request_id = id.clone();
            let task = runtime.spawn(async move {
                let response = wait(&args, &input)
                    .await
                    .unwrap_or_else(|_| error(UNAVAILABLE));
                // A host with a full stdout pipe must not stall other polls.
                let _ = tokio::task::spawn_blocking(move || result(&request_id, response)).await;
            });
            waits.push(PendingWait {
                id: id.clone(),
                task,
            });
            return Ok(());
        }
        _ => return fail(id, -32602, "Unknown or missing tool"),
    };
    result(id, response.unwrap_or_else(|_| error(UNAVAILABLE)))
}

fn valid_id(id: &Value) -> bool {
    const MAX_SAFE_INTEGER: u64 = 9_007_199_254_740_991;
    id.is_string()
        || id
            .as_i64()
            .is_some_and(|n| n.unsigned_abs() <= MAX_SAFE_INTEGER)
}

pub fn run(args: &Args) -> Result<()> {
    ensure!(
        args.params.is_empty(),
        "mcp não aceita argumentos posicionais"
    );
    let tools: Value = serde_json::from_str(include_str!("tools.json"))?;
    let mut input = io::stdin().lock();
    let mut phase = Phase::New;
    let runtime = Runtime::new()?;
    let mut waits: Vec<PendingWait> = Vec::new();
    while let Some(buf) = frame(&mut input)? {
        if buf.is_empty() {
            continue;
        }
        let Ok(msg) = serde_json::from_slice::<Value>(&buf) else {
            fail(&Value::Null, -32700, "Parse error or frame too large")?;
            continue;
        };
        let id = &msg["id"];
        let valid = valid_id(id);
        let is_response = msg.get("method").is_none()
            && (msg.get("result").is_some() || msg.get("error").is_some());
        if msg["jsonrpc"] == "2.0" && valid && is_response {
            continue;
        }
        let method = msg["method"].as_str();
        if msg["jsonrpc"] != "2.0" || method.is_none() || msg.get("id").is_some() && !valid {
            fail(
                if valid { id } else { &Value::Null },
                -32600,
                "Invalid Request",
            )?;
            continue;
        }
        let method = method.unwrap();
        if !valid {
            // Notifications have no request ID and receive no response.
            if method == "notifications/initialized" && phase == Phase::Initializing {
                phase = Phase::Ready;
            } else if method == "notifications/cancelled" {
                let cancelled = &msg["params"]["requestId"];
                waits.retain(|wait| wait.id != *cancelled);
            }
            continue;
        }
        let params = &msg["params"];
        match method {
            "ping" => result(id, json!({}))?,
            "initialize" => initialize(&mut phase, id, params)?,
            "tools/list" | "tools/call" if phase != Phase::Ready => {
                fail(id, -32002, "Server not initialized")?
            }
            "tools/list"
                if msg.get("params").is_some()
                    && (!params.is_object() || params.get("cursor").is_some()) =>
            {
                fail(id, -32602, "Invalid tools/list params")?
            }
            "tools/list" => result(id, json!({"tools": tools}))?,
            "tools/call" => call_tool(args, &runtime, &mut waits, id, params)?,
            _ => fail(id, -32601, "Method not found")?,
        }
    }
    Ok(())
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
        let first = review_queue(&args, &json!({"limit":1})).unwrap();
        let data = &first["structuredContent"];
        assert_eq!(data["nextOffset"], 1);
        assert_eq!(
            data["items"][0]["id"],
            "github@github.example.invalid/atlas/api#83"
        );
        let context = review_context(&args, &json!({"id":"next"})).unwrap();
        assert_eq!(
            context["structuredContent"]["policy"]["allowRemoteWrites"],
            false
        );
    }
    #[tokio::test]
    async fn invalid_parameters_do_not_trigger_provider_calls() {
        let args = Args::default();
        for a in [
            json!({"section":"all"}),
            json!({"limit":0}),
            json!({"offset":-1}),
            json!({"extra":true}),
        ] {
            assert_eq!(review_queue(&args, &a).unwrap()["isError"], true);
        }
        assert_eq!(
            review_context(&args, &json!({"id":"../../#"})).unwrap()["isError"],
            true
        );
        assert_eq!(
            wait(&args, &json!({"timeoutSeconds":0})).await.unwrap()["isError"],
            true
        );
    }
}
