//! Synchronous JSON bridge for the standalone Svelte page. The native dashboard
//! receives the same projections over HTTP and never loads this module.
use anyhow::{Result, bail};
use diffround_core::{Filters, agents, snapshot, trophies, workspace};
use serde_json::{Value, json};

pub fn evaluate(input: Value) -> Result<Value> {
    match input["op"].as_str() {
        Some("rows") => review_queue(&input),
        Some("launch") => agent_launch(&input),
        _ => bail!("Operação inválida."),
    }
}

fn review_queue(input: &Value) -> Result<Value> {
    let data = snapshot::normalize(&input["snapshot"]).map_err(anyhow::Error::msg)?;
    let mut rows =
        workspace::rows(&data, &Filters::default(), &input["marks"]).map_err(anyhow::Error::msg)?;
    for row in &mut rows {
        row["releaseChecklist"] = workspace::checklist(row);
    }
    let mut result = trophies::offline(
        &input["history"],
        &rows,
        input.get("took").filter(|v| v.is_object()),
        input["now"].as_i64().unwrap_or_default(),
        input["offset"].as_i64().unwrap_or_default() as i32,
    );
    result["rows"] = Value::Array(rows);
    Ok(result)
}

fn agent_launch(input: &Value) -> Result<Value> {
    let row = &input["row"];
    let lang = input["lang"].as_str().unwrap_or("en");
    let prompt = agents::with_prompts(row, input["explain"] == true, &input["prompts"], lang)?;
    let mut result = agents::launch(
        input["target"].as_str().unwrap_or_default(),
        &prompt,
        input["folder"].as_str().unwrap_or_default(),
        row["repo"].as_str().unwrap_or_default(),
        row["identity"]["provider"].as_str().unwrap_or_default(),
        lang,
    )?;
    result["prompt"] = json!(prompt);
    Ok(result)
}

// The host writes into a Rust-owned buffer. Each pointer is valid only until
// the next call. Never reconstruct ownership from a browser-provided pointer.
#[cfg(target_arch = "wasm32")]
mod bridge {
    use super::*;
    use std::cell::RefCell;

    thread_local! {
        static BUFFER: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn reserve_input(len: usize) -> *mut u8 {
        BUFFER.with_borrow_mut(|buffer| {
            buffer.resize(len, 0);
            buffer.as_mut_ptr()
        })
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn run() -> usize {
        BUFFER.with_borrow_mut(|buffer| {
            let result = serde_json::from_slice(buffer)
                .map_err(anyhow::Error::from)
                .and_then(evaluate)
                .unwrap_or_else(|e| json!({ "error": e.to_string() }));
            buffer.clear();
            serde_json::to_writer(&mut *buffer, &result).unwrap();
            buffer.len()
        })
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn output() -> *const u8 {
        BUFFER.with_borrow(|buffer| buffer.as_ptr())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn demo_and_mark() {
        let demo: Value = serde_json::from_str(include_str!("../../cli/demo.json")).unwrap();
        let mut input = json!({
            "op": "rows",
            "snapshot": demo,
            "now": 1_796_688_000_000_i64,
        });
        let rows = evaluate(input.clone()).unwrap();
        let first = &rows["rows"][0];
        assert_eq!(first["section"], "now");
        input["marks"][first["key"].as_str().unwrap()] = json!({"taken":true});
        let updated = evaluate(input).unwrap();
        assert_eq!(updated["rows"][0]["section"], "watch");
    }
    #[test]
    fn invalid_import() {
        assert!(evaluate(json!({"op":"rows","snapshot":null})).is_err());
    }
}
