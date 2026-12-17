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
