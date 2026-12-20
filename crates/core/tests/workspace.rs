use diffround_core::{Filters, Snapshot, workspace};
use serde_json::{Value, json};

#[test]
fn workspace_contract_before_and_after_local_marks() {
    let data: Snapshot = serde_json::from_str(include_str!("fixtures/normalized.json")).unwrap();
    let fixture: Value = serde_json::from_str(include_str!("fixtures/workspace.json")).unwrap();
    // The fixture stores only the fields added by the workspace and subsequent
    // local mark changes. Reconstruct full rows to catch unexpected fields too.
    let mut expected: Vec<_> = fixture["rows"]
        .as_array()
        .unwrap()
        .iter()
        .map(|fields| {
            let change = data
                .prs
                .iter()
                .find(|p| workspace::key(p) == fields["key"])
                .unwrap();
            let mut row = json!(change);
            row.as_object_mut()
                .unwrap()
                .extend(fields.as_object().unwrap().clone());
            row
        })
        .collect();
    assert_eq!(expected.len(), data.prs.len());
    for local in [json!({}), fixture["local"].clone()] {
        if local != json!({}) {
            let updates = fixture["marked"].as_array().unwrap();
            assert_eq!(expected.len(), updates.len());
            for (row, update) in expected.iter_mut().zip(updates) {
                row.as_object_mut()
                    .unwrap()
                    .extend(update.as_object().unwrap().clone());
            }
        }
        let rows = workspace::rows(&data, &Filters::default(), &local).unwrap();
        assert_eq!(rows.len(), expected.len());
        for (i, row) in rows.iter().enumerate() {
            assert_eq!(row, &expected[i], "row {i}")
        }
        assert_eq!(json!(workspace::metrics(&data, &rows)), fixture["metrics"]);
    }
}

#[test]
fn incomplete_review_history_is_distinct_from_no_reviews() {
    let mut raw: Value = serde_json::from_str(include_str!("../../cli/demo.json")).unwrap();
    raw["prs"].as_array_mut().unwrap().truncate(1);
    raw["prs"][0]["capabilities"]["reviews"] = json!(true);
    raw["prs"][0]["reviewsComplete"] = json!(true);

    for reviews in [
        json!([]),
        Value::Null,
        json!([{
            "by":"alice", "actorType":"human", "state":"UNRECOGNIZED", "at":"2026-12-01T12:00:00Z"
        }]),
    ] {
        raw["prs"][0]["reviews"] = reviews.clone();
        let snapshot = diffround_core::snapshot::normalize(&raw).unwrap();
        let rows = workspace::rows(&snapshot, &Filters::default(), &json!({})).unwrap();
        let row = &rows[0];
        if reviews == json!([]) {
            assert_eq!(row["approvals"], json!([]));
            assert!(row.get("last").is_none());
            assert!(row.get("seenHead").is_none());
        } else {
            for field in ["last", "seenHead", "approvals"] {
                assert_eq!(row.get(field), Some(&Value::Null));
            }
        }
    }
}
