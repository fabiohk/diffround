use diffround_core::{Filters, snapshot::normalize, workspace};
use serde_json::{Value, json};
use std::process::Command;
#[test]
fn compare_workspace() {
    let js = r#"
 import {demo} from '../../demo.mjs';
 import {demoSnapshot} from '../../sources.mjs';
 import {workspaceRows,activityMetrics,inboxSection,inboxGroup} from '../../workspace.mjs';
 const data=demoSnapshot(demo);
 const [a,b]=workspaceRows(data);
 console.log(JSON.stringify([{}, {[a.key]:{taken:true},[b.key]:{hidden:true}}].map(local=>{
 const rows=workspaceRows(data,{local}).map(row=>({...row,section:inboxSection(row),group:inboxGroup(row,inboxSection(row))}));
 return {rows,local,metrics:activityMetrics(data,rows)};
 })));
 "#;
    let out = Command::new("node")
        .args(["--input-type=module", "-e", js])
        .output()
        .unwrap();
    assert!(out.status.success());
    let cases: Vec<Value> = serde_json::from_slice(&out.stdout).unwrap();
    let data =
        normalize(&serde_json::from_str(include_str!("../../cli/demo.json")).unwrap()).unwrap();
    for case in cases {
        let rows = workspace::rows(&data, &Filters::default(), &case["local"]).unwrap();
        assert_eq!(rows.len(), case["rows"].as_array().unwrap().len());
        for (i, row) in rows.iter().enumerate() {
            assert_eq!(row, &case["rows"][i], "row {i}")
        }
        assert_eq!(json!(workspace::metrics(&data, &rows)), case["metrics"]);
    }
}
