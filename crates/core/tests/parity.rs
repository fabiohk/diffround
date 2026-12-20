// Frozen pre-port decisions. Each query references input positions, so identical
// project names and numbers on different hosts still exercise the tie breakers.
use diffround_core::{Filters, Snapshot, queue};
use serde::Deserialize;
use serde_json::{Map, Value};

#[derive(Deserialize)]
struct Case {
    name: String,
    patches: Vec<Map<String, Value>>,
    decisions: Vec<(String, String)>,
    queries: Vec<Query>,
}

#[derive(Deserialize)]
struct Query {
    filters: Filters,
    order: Vec<usize>,
}

#[test]
fn queue_contracts() {
    let demo: Value = serde_json::from_str(include_str!("fixtures/normalized.json")).unwrap();
    let cases: Vec<Case> = serde_json::from_str(include_str!("fixtures/queue.json")).unwrap();
    assert_eq!(cases.len(), 3);
    for case in cases {
        let mut raw = demo.clone();
        if !case.patches.is_empty() {
            raw["prs"] = Value::Array(
                case.patches
                    .into_iter()
                    .map(|patch| {
                        let mut row = demo["prs"][0].clone();
                        row.as_object_mut().unwrap().extend(patch);
                        row
                    })
                    .collect(),
            );
        }
        let data: Snapshot = serde_json::from_value(raw).unwrap();
        assert_eq!(data.prs.len(), case.decisions.len());
        assert_eq!(case.queries.len(), 7);
        for (n, q) in case.queries.into_iter().enumerate() {
            let rows = queue(&data, &q.filters).unwrap();
            assert_eq!(rows.len(), q.order.len(), "{} query {n}", case.name);
            for (row, i) in rows.iter().zip(q.order) {
                assert!(
                    std::ptr::eq(row.change, &data.prs[i]),
                    "{} query {n} expected input {i}",
                    case.name
                );
                let (lane, reason) = &case.decisions[i];
                assert_eq!(row.lane.as_str(), lane);
                assert_eq!(row.reason, reason);
            }
        }
    }
}
