use diffround_core::snapshot::normalize;
use serde_json::{Value, json};
use std::process::Command;
fn demo() -> Value {
    serde_json::from_str(include_str!("../../cli/demo.json")).unwrap()
}

#[test]
fn normalized_fields_match_node() {
    let script = r#"
 import {demo} from '../../demo.mjs';
 import {demoSnapshot,demoRaw} from '../../sources.mjs';
 const {source,...data}=demoSnapshot(demo);
 console.log(JSON.stringify([demoRaw(demo),data]));
 "#;
    let out = Command::new("node")
        .args(["--input-type=module", "-e", script])
        .output()
        .unwrap();
    assert!(out.status.success());
    let expected: Value = serde_json::from_slice(&out.stdout).unwrap();
    let raw = demo();
    assert_eq!(raw, expected[0]);
    let result = json!(normalize(&raw).unwrap());
    for (i, p) in result["prs"].as_array().unwrap().iter().enumerate() {
        assert_eq!(*p, expected[1]["prs"][i]);
    }
    assert_eq!(result, expected[1]);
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
    assert!(p.extra["webUrl"].is_null());
}
