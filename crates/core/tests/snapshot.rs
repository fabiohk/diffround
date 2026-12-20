use diffround_core::snapshot::normalize;
use serde_json::{Value, json};

fn demo() -> Value {
    serde_json::from_str(include_str!("../../cli/demo.json")).unwrap()
}

#[test]
fn normalized_demo_matches_contract() {
    let expected: Value = serde_json::from_str(include_str!("fixtures/normalized.json")).unwrap();
    let result = json!(normalize(&demo()).unwrap());
    for (i, p) in result["prs"].as_array().unwrap().iter().enumerate() {
        assert_eq!(*p, expected["prs"][i], "change {i}");
    }
    assert_eq!(result, expected);
}
#[test]
fn reject_ambiguous_data() {
    let mut raw = demo();
    raw["prs"][0]["identity"] = raw["prs"][1]["identity"].clone();
    assert!(normalize(&raw).is_err());
    for invalid in [json!(null), json!({}), json!({"schemaVersion":2})] {
        assert!(normalize(&invalid).is_err())
    }
}
#[test]
fn untrusted_metadata_is_discarded() {
    let mut raw = demo();
    let p = &mut raw["prs"][0];
    p["reviews"] = json!([{}]);
    p["linearCommits"] = json!(["a", "a"]);
    p["webUrl"] = json!("https://github.example.invalid@elsewhere.invalid/");
    let data = normalize(&raw).unwrap();
    let p = &data.prs[0];
    assert!(!p.reviews_complete && p.reviews.is_empty() && p.linear_commits.is_empty());
    assert!(p.web_url.is_none());
}

#[test]
fn unknown_provider_states_do_not_suggest_a_review_or_merge() {
    use diffround_core::{ChangeState, CiStatus, Lane, MergeStatus};

    let mut raw = demo();
    let change = &mut raw["prs"][0];
    change["state"] = json!("REOPENING");
    change["ci"] = json!("skipped");
    change["merge"] = json!("queued");
    let snapshot = normalize(&raw).unwrap();
    let change = &snapshot.prs[0];

    assert_eq!(change.state, ChangeState::Unknown);
    assert_eq!(change.ci, CiStatus::Unknown);
    assert_eq!(change.merge, MergeStatus::Unknown);
    assert_eq!(change.classify(&snapshot.viewer).lane, Lane::Other);
}
