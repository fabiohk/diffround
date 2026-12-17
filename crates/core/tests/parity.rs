use diffround_core::{Filters, Snapshot, queue};
use serde::Deserialize;
use std::process::Command;

#[derive(Deserialize)]
struct Case {
    input: Snapshot,
    filters: Filters,
    expected: Vec<(String, String, u64, String, String)>,
}

#[test]
fn matches_node_queue() {
    let mut cmd = Command::new("node");
    cmd.arg("tests/contracts.mjs");
    let public = std::env::var_os("DIFFROUND_PUBLIC_SNAPSHOT");
    if let Some(path) = &public {
        cmd.arg(path);
    }
    let out = cmd.output().unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let cases: Vec<Case> = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(cases.len(), if public.is_some() { 28 } else { 21 });
    for (i, case) in cases.iter().enumerate() {
        let actual: Vec<_> = queue(&case.input, &case.filters)
            .unwrap()
            .iter()
            .map(|r| {
                let p = r.change;
                (
                    p.instance.clone(),
                    p.repo.clone(),
                    p.number,
                    r.lane.to_owned(),
                    r.reason.to_owned(),
                )
            })
            .collect();
        assert_eq!(actual, case.expected, "contract {i}");
    }
}
